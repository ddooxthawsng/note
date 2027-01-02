mod helpers;
pub use helpers::{
    compute_storage_quota, invalidate_quota_cache, invalidate_quota_cache_db, is_inline_mime,
    sanitize_header_filename, verify_file_key_ownership,
};
use helpers::{
    apply_file_response_headers, decode_key_from_path,
    delete_blob_object, delete_blob_objects_bulk, store_uploaded_file, TgChunkDeleteRow,
    D1_IN_CHUNK, MAX_TG_DELETE_PER_REQUEST,
};
#[cfg(test)]
use helpers::{get_cached_quota_stats, put_cached_quota_stats, CachedQuotaStats};

use std::collections::{HashMap, HashSet};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::Deserialize;
use serde_json::{Map, Value};
use worker::{
    D1Database, D1PreparedStatement, Env, FormEntry, Headers, Method, Request, Response,
};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, js_truthy, map_storage_file_row, map_storage_folder_row,
    require_feature_permission, sanitize_filename, AppConfigRow, AuthUser, FeaturePermission,
    StorageFileDto, StorageFileRow, StorageFolderDto, StorageFolderRow, StorageQuotaDto,
    QUOTA_BLOCK_PERCENT, TELEGRAM_CHUNK_BYTES,
};
use crate::error::AppError;
use crate::http::{
    build_in_placeholders, d1_bool, d1_i64, d1_opt_i64, d1_opt_str, d1_str, decode_uri_component,
    dedup_trim_ids, is_missing_column_error, json_response, now_ms, read_json_body,
};

fn check_windows_sync(req: &Request, user: &AuthUser) -> Result<(), AppError> {
    if let Ok(Some(val)) = req.headers().get("X-Sync-Client") {
        if val.trim().eq_ignore_ascii_case("windows") {
            require_feature_permission(user, FeaturePermission::WindowsSync)?;
        }
    }
    Ok(())
}

const MAX_STORAGE_TAGS: usize = 15;
const MAX_STORAGE_TAG_LEN: usize = 32;
const MAX_BATCH_RENAME_ITEMS: usize = 200;
const MAX_FILENAME_LEN: usize = 255;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BatchRenameEntry {
    pub id: String,
    pub file_name: String,
}

#[derive(Deserialize)]
struct StorageFileTagsRow {
    id: String,
    #[serde(default)]
    tags_json: Option<String>,
}

fn sanitize_single_storage_tag(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let truncated: String = trimmed.chars().take(MAX_STORAGE_TAG_LEN).collect();
    let final_tag = truncated.trim();
    if final_tag.is_empty() {
        None
    } else {
        Some(final_tag.to_string())
    }
}

pub(crate) fn sanitize_storage_tags(val: &Value) -> Vec<String> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<String> = Vec::new();
    for item in arr {
        let Some(raw) = item.as_str() else {
            continue;
        };
        let Some(tag) = sanitize_single_storage_tag(raw) else {
            continue;
        };
        let key = tag.to_lowercase();
        if seen.insert(key) {
            out.push(tag);
            if out.len() >= MAX_STORAGE_TAGS {
                break;
            }
        }
    }
    out
}

fn validate_single_file_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    if name.is_empty() || name == "." || name == ".." {
        return Err(AppError::BadRequest(
            "File name must not be empty, '.', or '..'".to_string(),
        ));
    }
    if name.chars().count() > MAX_FILENAME_LEN {
        return Err(AppError::BadRequest(format!(
            "File name exceeds maximum length of {MAX_FILENAME_LEN} characters"
        )));
    }
    if name
        .chars()
        .any(|c| c == '/' || c == '\\' || (c as u32) < 0x20 || c == '\x7f')
    {
        return Err(AppError::BadRequest(
            "File name contains forbidden characters (/, \\, or control characters)".to_string(),
        ));
    }
    Ok(name.to_string())
}

pub(crate) fn validate_batch_rename_entries(
    entries: &[BatchRenameEntry],
) -> Result<Vec<(String, String)>, AppError> {
    if entries.is_empty() {
        return Err(AppError::BadRequest(
            "renames array is required".to_string(),
        ));
    }
    if entries.len() > MAX_BATCH_RENAME_ITEMS {
        return Err(AppError::BadRequest(format!(
            "Too many rename entries; maximum is {MAX_BATCH_RENAME_ITEMS}"
        )));
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<(String, String)> = Vec::with_capacity(entries.len());
    for entry in entries {
        let id = entry.id.trim();
        if id.is_empty() {
            return Err(AppError::BadRequest(
                "Rename entry id must not be empty".to_string(),
            ));
        }
        let name = validate_single_file_name(&entry.file_name)?;
        if seen.insert(id.to_string()) {
            out.push((id.to_string(), name));
        }
    }
    Ok(out)
}


#[derive(Deserialize)]
struct BlobMetaRow {
    original_name: String,
    mime_type: String,
    #[serde(default)]
    size_bytes: Option<i64>,
}

#[derive(Deserialize)]
struct BlobChunkRow {
    data_base64: String,
}

#[derive(Deserialize)]
struct StorageFileKeyOwnerRow {
    id: String,
    user_id: String,
    file_key: String,
}

#[derive(Deserialize)]
struct TelegramChunkStreamRow {
    telegram_file_id: String,
    chunk_size: Option<i64>,
}

#[derive(Deserialize)]
struct TelegramUploadSessionRow {
    upload_id: String,
    user_id: String,
    file_key: String,
    file_name: String,
    mime_type: String,
    total_chunks: i64,
    folder_id: Option<String>,
    source_type: String,
    note_id: Option<String>,
    machine_id: Option<String>,
    machine_name: Option<String>,
    upload_scope: String,
}

#[derive(Deserialize)]
struct MachineSummaryRow {
    machine_id: Option<String>,
    machine_name: Option<String>,
    file_count: Option<i64>,
    total_bytes: Option<i64>,
    last_updated_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TelegramInitBody {
    file_name: String,
    #[serde(default)]
    mime_type: Option<String>,
    total_size: i64,
    total_chunks: i64,
    #[serde(default)]
    folder_id: Option<String>,
    #[serde(default)]
    source_type: Option<String>,
    #[serde(default)]
    note_id: Option<String>,
    #[serde(default)]
    machine_id: Option<String>,
    #[serde(default)]
    machine_name: Option<String>,
    #[serde(default)]
    upload_scope: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TelegramUploadRefBody {
    upload_id: String,
    #[serde(default)]
    compressed_from_bytes: Option<i64>,
}

#[derive(Deserialize)]
struct FolderParentRow {
    id: String,
    #[serde(default)]
    parent_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchDeleteFoldersBody {
    #[serde(default)]
    ids: Vec<String>,
    #[serde(default)]
    permanent: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchFilesBody {
    #[serde(default)]
    ids: Vec<String>,
    #[serde(default)]
    action: Option<String>,
    #[serde(default)]
    folder_id: Option<String>,
    #[serde(default)]
    renames: Vec<BatchRenameEntry>,
    #[serde(default)]
    tags: Option<Value>,
    #[serde(default)]
    tag: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeMachineBody {
    machine_id: String,
    #[serde(default)]
    target_folder_id: Option<String>,
}

async fn delete_storage_folders_recursive(
    env: &Env,
    db: &D1Database,
    has_r2: bool,
    owner_uid: &str,
    quota_user: &AuthUser,
    root_ids: &[String],
    permanent: bool,
) -> Result<(Vec<String>, usize, StorageQuotaDto), AppError> {
    let all_rows = db
        .prepare("SELECT id, parent_id FROM storage_folders WHERE user_id = ?")
        .bind(&[d1_str(owner_uid)])?
        .all()
        .await?
        .results::<FolderParentRow>()?;

    let pairs: Vec<(String, Option<String>)> = all_rows
        .into_iter()
        .map(|r| (r.id, r.parent_id))
        .collect();
    let target_folder_ids = crate::domain::collect_descendant_folder_ids(root_ids, &pairs);

    if target_folder_ids.is_empty() {
        let quota = compute_storage_quota(env, db, has_r2, quota_user).await?;
        return Ok((Vec::new(), 0, quota));
    }

    let now = now_ms();
    let mut affected_files: usize = 0;

    for chunk in target_folder_ids.chunks(D1_IN_CHUNK) {
        let ph = build_in_placeholders(chunk.len());
        let mut folder_binds = Vec::with_capacity(1 + chunk.len());
        folder_binds.push(d1_str(owner_uid));
        for fid in chunk {
            folder_binds.push(d1_str(fid));
        }

        if permanent {
            let file_rows = db
                .prepare(format!(
                    "SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND folder_id IN ({ph})"
                ))
                .bind(&folder_binds)?
                .all()
                .await?
                .results::<StorageFileKeyOwnerRow>()?;

            affected_files += file_rows.len();
            let file_keys: Vec<&str> = file_rows.iter().map(|r| r.file_key.as_str()).collect();
            delete_blob_objects_bulk(env, db, &file_keys).await?;
            let mut del_stmts: Vec<D1PreparedStatement> = Vec::new();
            for file_chunk in file_rows.chunks(D1_IN_CHUNK) {
                let fph = build_in_placeholders(file_chunk.len());
                let mut fbinds = Vec::with_capacity(1 + file_chunk.len());
                fbinds.push(d1_str(owner_uid));
                for r in file_chunk {
                    fbinds.push(d1_str(&r.id));
                }
                del_stmts.push(
                    db.prepare(format!(
                        "DELETE FROM storage_files WHERE user_id = ? AND id IN ({fph})"
                    ))
                    .bind(&fbinds)?,
                );
            }
            if !del_stmts.is_empty() {
                db.batch(del_stmts).await?;
            }
        } else {
            let active_rows = db
                .prepare(format!(
                    "SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND is_deleted = 0 AND folder_id IN ({ph})"
                ))
                .bind(&folder_binds)?
                .all()
                .await?
                .results::<StorageFileKeyOwnerRow>()?;
            affected_files += active_rows.len();

            let mut trash_binds = Vec::with_capacity(3 + chunk.len());
            trash_binds.push(d1_i64(now));
            trash_binds.push(d1_i64(now));
            trash_binds.push(d1_str(owner_uid));
            for fid in chunk {
                trash_binds.push(d1_str(fid));
            }
            let mut clear_binds = Vec::with_capacity(2 + chunk.len());
            clear_binds.push(d1_i64(now));
            clear_binds.push(d1_str(owner_uid));
            for fid in chunk {
                clear_binds.push(d1_str(fid));
            }

            db.batch(vec![
                db.prepare(format!(
                    "UPDATE storage_files SET is_deleted = 1, deleted_at = ?, folder_id = NULL, updated_at = ? WHERE user_id = ? AND is_deleted = 0 AND folder_id IN ({ph})"
                ))
                .bind(&trash_binds)?,
                db.prepare(format!(
                    "UPDATE storage_files SET folder_id = NULL, updated_at = ? WHERE user_id = ? AND is_deleted = 1 AND folder_id IN ({ph})"
                ))
                .bind(&clear_binds)?,
            ])
            .await?;
        }

        db.prepare(format!(
            "DELETE FROM storage_folders WHERE user_id = ? AND id IN ({ph})"
        ))
        .bind(&folder_binds)?
        .run()
        .await?;
    }

    invalidate_quota_cache_db(db, None).await;
    let quota = compute_storage_quota(env, db, has_r2, quota_user).await?;
    Ok((target_folder_ids, affected_files, quota))
}


pub async fn handle_storage_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();
    let db = env.d1("DB")?;
    let has_r2 = env.bucket("FILES_BUCKET").is_ok();

    if pathname == "/api/storage/overview" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Storage)?;
        check_windows_sync(req, &user)?;

        let batch_res = db
            .batch(vec![
                db.prepare("SELECT * FROM storage_files WHERE user_id = ? ORDER BY created_at DESC")
                    .bind(&[d1_str(&user.uid)])?,
                db.prepare("SELECT * FROM storage_folders WHERE user_id = ? ORDER BY name ASC")
                    .bind(&[d1_str(&user.uid)])?,
                db.prepare(
                    "SELECT doc_id, data_json, updated_by, updated_at FROM app_config WHERE doc_id = 'storage' LIMIT 1",
                ),
            ])
            .await?;

        let all_files: Vec<StorageFileDto> = batch_res[0]
            .results::<StorageFileRow>()?
            .into_iter()
            .map(map_storage_file_row)
            .collect();
        let folders: Vec<StorageFolderDto> = batch_res[1]
            .results::<StorageFolderRow>()?
            .into_iter()
            .map(map_storage_folder_row)
            .collect();
        let config_data: Value = batch_res[2]
            .results::<AppConfigRow>()?
            .into_iter()
            .next()
            .and_then(|r| r.data_json)
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .unwrap_or(Value::Null);

        let mut active_files: Vec<StorageFileDto> = Vec::with_capacity(all_files.len());
        let mut trash_files: Vec<StorageFileDto> = Vec::new();
        let mut machine_map: HashMap<String, (String, i64, i64, i64)> = HashMap::new();

        for folder in &folders {
            if folder.scope == "sync" {
                if let Some(mid) = folder.machine_id.as_deref().filter(|s| !s.is_empty()) {
                    let entry = machine_map.entry(mid.to_string()).or_insert_with(|| {
                        (
                            folder
                                .machine_name
                                .clone()
                                .unwrap_or_else(|| "Windows PC".to_string()),
                            0,
                            0,
                            0,
                        )
                    });
                    if folder.updated_at > entry.3 {
                        entry.3 = folder.updated_at;
                        if let Some(ref mn) = folder.machine_name {
                            if !mn.is_empty() {
                                entry.0 = mn.clone();
                            }
                        }
                    }
                }
            }
        }

        for file in all_files {
            if file.is_deleted {
                trash_files.push(file);
            } else {
                if file.upload_scope == "sync" {
                    if let Some(mid) = file.machine_id.as_deref().filter(|s| !s.is_empty()) {
                        let entry = machine_map.entry(mid.to_string()).or_insert_with(|| {
                            (
                                file.machine_name
                                    .clone()
                                    .unwrap_or_else(|| "Windows PC".to_string()),
                                0,
                                0,
                                0,
                            )
                        });
                        entry.1 += 1;
                        entry.2 += file.size_bytes;
                        if file.updated_at > entry.3 {
                            entry.3 = file.updated_at;
                            if let Some(ref mn) = file.machine_name {
                                if !mn.is_empty() {
                                    entry.0 = mn.clone();
                                }
                            }
                        }
                    }
                }
                active_files.push(file);
            }
        }

        let mut machines: Vec<Value> = machine_map
            .into_iter()
            .map(|(mid, (mname, count, bytes, updated))| {
                serde_json::json!({
                    "machineId": mid,
                    "machineName": mname,
                    "fileCount": count,
                    "totalBytes": bytes,
                    "lastUpdatedAt": updated,
                })
            })
            .collect();
        machines.sort_by(|a, b| {
            let ta = a.get("lastUpdatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
            let tb = b.get("lastUpdatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
            tb.cmp(&ta)
        });

        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        return Ok(Some(json_response(
            &serde_json::json!({
                "files": active_files,
                "trashFiles": trash_files,
                "folders": folders,
                "machines": machines,
                "config": config_data,
                "quota": quota,
            }),
            200,
        )?));
    }

    if pathname == "/api/storage/machines/merge" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        require_feature_permission(&user, FeaturePermission::WindowsSync)?;

        let body: MergeMachineBody = read_json_body(req).await?;
        let mid = body.machine_id.trim();
        if mid.is_empty() {
            return Err(AppError::BadRequest("machineId is required".to_string()));
        }
        let target_folder = body
            .target_folder_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "root" && *s != "null");
        if let Some(tf_id) = target_folder {
            let folder_exists = db
                .prepare("SELECT id FROM storage_folders WHERE id = ? AND user_id = ? LIMIT 1")
                .bind(&[d1_str(tf_id), d1_str(&user.uid)])?
                .first::<Value>(None)
                .await?
                .is_some();
            if !folder_exists {
                return Err(AppError::NotFound(
                    "Thư mục đích không tồn tại".to_string(),
                ));
            }
        }

        let now = now_ms();
        let mut stmts: Vec<D1PreparedStatement> = Vec::new();
        if let Some(tf_id) = target_folder {
            stmts.push(
                db.prepare(
                    "UPDATE storage_folders
                     SET parent_id = ?, scope = 'manual', machine_id = NULL, machine_name = NULL, updated_at = ?
                     WHERE user_id = ? AND machine_id = ? AND parent_id IS NULL AND id != ?",
                )
                .bind(&[
                    d1_str(tf_id),
                    d1_i64(now),
                    d1_str(&user.uid),
                    d1_str(mid),
                    d1_str(tf_id),
                ])?,
            );
            stmts.push(
                db.prepare(
                    "UPDATE storage_folders
                     SET scope = 'manual', machine_id = NULL, machine_name = NULL, updated_at = ?
                     WHERE user_id = ? AND machine_id = ?",
                )
                .bind(&[d1_i64(now), d1_str(&user.uid), d1_str(mid)])?,
            );
            stmts.push(
                db.prepare(
                    "UPDATE storage_files
                     SET folder_id = COALESCE(folder_id, ?), upload_scope = 'manual', machine_id = NULL, machine_name = NULL, updated_at = ?
                     WHERE user_id = ? AND machine_id = ?",
                )
                .bind(&[
                    d1_str(tf_id),
                    d1_i64(now),
                    d1_str(&user.uid),
                    d1_str(mid),
                ])?,
            );
        } else {
            stmts.push(
                db.prepare(
                    "UPDATE storage_folders
                     SET scope = 'manual', machine_id = NULL, machine_name = NULL, updated_at = ?
                     WHERE user_id = ? AND machine_id = ?",
                )
                .bind(&[d1_i64(now), d1_str(&user.uid), d1_str(mid)])?,
            );
            stmts.push(
                db.prepare(
                    "UPDATE storage_files
                     SET upload_scope = 'manual', machine_id = NULL, machine_name = NULL, updated_at = ?
                     WHERE user_id = ? AND machine_id = ?",
                )
                .bind(&[d1_i64(now), d1_str(&user.uid), d1_str(mid)])?,
            );
        }
        db.batch(stmts).await?;
        return Ok(Some(json_response(&serde_json::json!({ "ok": true }), 200)?));
    }

    if pathname == "/api/storage/quota" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Storage)?;
        check_windows_sync(req, &user)?;
        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        return Ok(Some(json_response(
            &serde_json::json!({ "quota": quota }),
            200,
        )?));
    }

    if pathname == "/api/storage/machines" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Storage)?;
        require_feature_permission(&user, FeaturePermission::WindowsSync)?;

        let file_machines = db
            .prepare(
                "SELECT machine_id, MAX(machine_name) AS machine_name, COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total_bytes, MAX(updated_at) AS last_updated_at
                 FROM storage_files
                 WHERE user_id = ? AND is_deleted = 0 AND COALESCE(upload_scope, 'manual') = 'sync' AND machine_id IS NOT NULL AND machine_id != ''
                 GROUP BY machine_id
                 ORDER BY last_updated_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?
            .results::<MachineSummaryRow>()?;

        let folder_machines = db
            .prepare(
                "SELECT machine_id, MAX(machine_name) AS machine_name, 0 AS file_count, 0 AS total_bytes, MAX(updated_at) AS last_updated_at
                 FROM storage_folders
                 WHERE user_id = ? AND COALESCE(scope, 'manual') = 'sync' AND machine_id IS NOT NULL AND machine_id != ''
                 GROUP BY machine_id",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?
            .results::<MachineSummaryRow>()?;

        let mut map: HashMap<String, Value> = HashMap::new();
        for row in folder_machines {
            if let Some(mid) = row.machine_id.filter(|s| !s.is_empty()) {
                map.insert(
                    mid.clone(),
                    serde_json::json!({
                        "machineId": mid,
                        "machineName": row.machine_name.unwrap_or_else(|| "Windows PC".to_string()),
                        "fileCount": 0,
                        "totalBytes": 0,
                        "lastUpdatedAt": row.last_updated_at.unwrap_or(0),
                    }),
                );
            }
        }
        for row in file_machines {
            if let Some(mid) = row.machine_id.filter(|s| !s.is_empty()) {
                map.insert(
                    mid.clone(),
                    serde_json::json!({
                        "machineId": mid,
                        "machineName": row.machine_name.unwrap_or_else(|| "Windows PC".to_string()),
                        "fileCount": row.file_count.unwrap_or(0),
                        "totalBytes": row.total_bytes.unwrap_or(0),
                        "lastUpdatedAt": row.last_updated_at.unwrap_or(0),
                    }),
                );
            }
        }
        let mut machines: Vec<Value> = map.into_values().collect();
        machines.sort_by(|a, b| {
            let ta = a.get("lastUpdatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
            let tb = b.get("lastUpdatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
            tb.cmp(&ta)
        });
        return Ok(Some(json_response(
            &serde_json::json!({ "machines": machines }),
            200,
        )?));
    }

    if pathname == "/api/storage/folders" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Storage)?;
        check_windows_sync(req, &user)?;

        let url = req.url()?;
        let scope_param = url
            .query_pairs()
            .find(|(k, _)| k == "scope")
            .map(|(_, v)| v.trim().to_lowercase());
        let machine_param = url
            .query_pairs()
            .find(|(k, _)| k == "machineId")
            .map(|(_, v)| v.trim().to_string())
            .filter(|s| !s.is_empty());

        let mut sql = String::from("SELECT * FROM storage_folders WHERE user_id = ?");
        let mut binds = vec![d1_str(&user.uid)];
        match scope_param.as_deref() {
            Some("manual") => sql.push_str(" AND COALESCE(scope, 'manual') != 'sync'"),
            Some("sync") => {
                require_feature_permission(&user, FeaturePermission::WindowsSync)?;
                sql.push_str(" AND COALESCE(scope, 'manual') = 'sync'");
                if let Some(ref mid) = machine_param {
                    sql.push_str(" AND machine_id = ?");
                    binds.push(d1_str(mid));
                }
            }
            _ => {}
        }
        sql.push_str(" ORDER BY name ASC");

        let res = db.prepare(&sql).bind(&binds)?.all().await?;
        let folders: Vec<StorageFolderDto> = res
            .results::<StorageFolderRow>()?
            .into_iter()
            .map(map_storage_folder_row)
            .collect();
        return Ok(Some(json_response(
            &serde_json::json!({ "folders": folders }),
            200,
        )?));
    }

    if pathname == "/api/storage/folders" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        check_windows_sync(req, &user)?;
        let body: Map<String, Value> = read_json_body(req).await.unwrap_or_default();
        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if name.is_empty() {
            return Err(AppError::BadRequest("Folder name is required".to_string()));
        }

        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);
        let parent_id = body
            .get("parentId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let machine_id = body
            .get("machineId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let machine_name = body
            .get("machineName")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let scope = body
            .get("scope")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_lowercase())
            .filter(|s| matches!(s.as_str(), "manual" | "sync"))
            .unwrap_or_else(|| if machine_id.is_some() { "sync".to_string() } else { "manual".to_string() });
        if scope == "sync" || machine_id.is_some() {
            require_feature_permission(&user, FeaturePermission::WindowsSync)?;
        }
        let now = now_ms();

        db.prepare(
            "INSERT INTO storage_folders (id, user_id, name, parent_id, machine_id, machine_name, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&user.uid),
            d1_str(name),
            d1_opt_str(parent_id.as_deref()),
            d1_opt_str(machine_id.as_deref()),
            d1_opt_str(machine_name.as_deref()),
            d1_str(&scope),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        return Ok(Some(json_response(
            &serde_json::json!({
                "folder": StorageFolderDto {
                    id,
                    user_id: user.uid,
                    name: name.to_string(),
                    parent_id,
                    machine_id,
                    machine_name,
                    scope,
                    created_at: now,
                    updated_at: now,
                }
            }),
            201,
        )?));
    }

    if pathname == "/api/storage/folders/batch-delete" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        check_windows_sync(req, &user)?;

        let body: BatchDeleteFoldersBody = read_json_body(req).await?;
        let ids = dedup_trim_ids(body.ids, 200);
        if ids.is_empty() {
            return Err(AppError::BadRequest("ids array is required".to_string()));
        }

        let (deleted_folder_ids, affected_files, quota) = delete_storage_folders_recursive(
            env,
            &db,
            has_r2,
            &user.uid,
            &user,
            &ids,
            body.permanent,
        )
        .await?;

        return Ok(Some(json_response(
            &serde_json::json!({
                "ok": true,
                "deletedFolderIds": deleted_folder_ids,
                "deletedFolderCount": deleted_folder_ids.len(),
                "affectedFiles": affected_files,
                "quota": quota,
            }),
            200,
        )?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/storage/folders/") {
        if !raw_id.is_empty() && !raw_id.contains('/') {
            let folder_id = decode_uri_component(raw_id);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::StorageUpload)?;
            check_windows_sync(req, &user)?;
            let existing = db
                .prepare("SELECT * FROM storage_folders WHERE id = ?")
                .bind(&[d1_str(&folder_id)])?
                .first::<StorageFolderRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Storage folder not found".to_string()))?;
            if existing.user_id != user.uid && !user.is_staff() {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let next_name = body
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&existing.name)
                    .to_string();
                let next_parent_id = if body.contains_key("parentId") {
                    body.get("parentId")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.parent_id.clone()
                };
                let now = now_ms();

                db.prepare("UPDATE storage_folders SET name = ?, parent_id = ?, updated_at = ? WHERE id = ?")
                    .bind(&[
                        d1_str(&next_name),
                        d1_opt_str(next_parent_id.as_deref()),
                        d1_i64(now),
                        d1_str(&folder_id),
                    ])?
                    .run()
                    .await?;

                let dto = map_storage_folder_row(StorageFolderRow {
                    id: existing.id,
                    user_id: existing.user_id,
                    name: next_name,
                    parent_id: next_parent_id,
                    machine_id: existing.machine_id,
                    machine_name: existing.machine_name,
                    scope: existing.scope,
                    created_at: existing.created_at,
                    updated_at: Some(now),
                });
                return Ok(Some(json_response(
                    &serde_json::json!({ "folder": dto }),
                    200,
                )?));
            }

            if method == Method::Delete {
                let permanent = req
                    .url()
                    .ok()
                    .and_then(|u| {
                        u.query_pairs()
                            .find(|(k, _)| k == "permanent")
                            .map(|(_, v)| v == "1" || v.eq_ignore_ascii_case("true"))
                    })
                    .unwrap_or(false);

                let (deleted_folder_ids, affected_files, quota) = delete_storage_folders_recursive(
                    env,
                    &db,
                    has_r2,
                    &existing.user_id,
                    &user,
                    std::slice::from_ref(&folder_id),
                    permanent,
                )
                .await?;

                return Ok(Some(json_response(
                    &serde_json::json!({
                        "ok": true,
                        "id": folder_id,
                        "deletedFolderIds": deleted_folder_ids,
                        "deletedFolderCount": deleted_folder_ids.len(),
                        "affectedFiles": affected_files,
                        "quota": quota,
                    }),
                    200,
                )?));
            }
        }
    }

    if pathname == "/api/storage/files" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Storage)?;
        check_windows_sync(req, &user)?;

        let url = req.url()?;
        let view = url
            .query_pairs()
            .find(|(k, _)| k == "view")
            .map(|(_, v)| v.trim().to_lowercase())
            .unwrap_or_else(|| "all".to_string());
        let folder_param: Option<String> = url
            .query_pairs()
            .find(|(k, _)| k == "folderId")
            .map(|(_, v)| v.into_owned());
        let search_q: Option<String> = url
            .query_pairs()
            .find(|(k, _)| k == "q")
            .map(|(_, v)| v.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let scope_param: Option<String> = url
            .query_pairs()
            .find(|(k, _)| k == "scope")
            .map(|(_, v)| v.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let machine_param: Option<String> = url
            .query_pairs()
            .find(|(k, _)| k == "machineId")
            .map(|(_, v)| v.trim().to_string())
            .filter(|s| !s.is_empty());

        let mut sql = String::from("SELECT * FROM storage_files WHERE user_id = ?");
        let mut binds = vec![d1_str(&user.uid)];

        match scope_param.as_deref() {
            Some("manual") => sql.push_str(" AND COALESCE(upload_scope, 'manual') != 'sync'"),
            Some("sync") => {
                require_feature_permission(&user, FeaturePermission::WindowsSync)?;
                sql.push_str(" AND COALESCE(upload_scope, 'manual') = 'sync'");
                if let Some(ref mid) = machine_param {
                    sql.push_str(" AND machine_id = ?");
                    binds.push(d1_str(mid));
                }
            }
            _ => {}
        }

        match view.as_str() {
            "trash" => {
                sql.push_str(" AND is_deleted = 1");
            }
            "starred" => {
                sql.push_str(" AND is_deleted = 0 AND is_starred = 1");
            }
            "recent" => {
                sql.push_str(" AND is_deleted = 0");
            }
            _ => {
                sql.push_str(" AND is_deleted = 0");
                if let Some(ref raw) = folder_param {
                    if raw.is_empty() || raw == "root" || raw == "null" {
                        sql.push_str(" AND folder_id IS NULL");
                    } else {
                        sql.push_str(" AND folder_id = ?");
                        binds.push(d1_str(raw));
                    }
                }
            }
        }

        if let Some(ref q) = search_q {
            sql.push_str(" AND LOWER(file_name) LIKE ?");
            binds.push(d1_str(&format!("%{q}%")));
        }

        match view.as_str() {
            "trash" => sql.push_str(" ORDER BY COALESCE(deleted_at, updated_at) DESC"),
            "starred" => sql.push_str(" ORDER BY updated_at DESC"),
            "recent" => sql.push_str(" ORDER BY updated_at DESC LIMIT 50"),
            _ => sql.push_str(" ORDER BY created_at DESC"),
        }

        let files_res = db.prepare(&sql).bind(&binds)?.all().await?;
        let files: Vec<StorageFileDto> = files_res
            .results::<StorageFileRow>()?
            .into_iter()
            .map(map_storage_file_row)
            .collect();
        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        return Ok(Some(json_response(
            &serde_json::json!({ "files": files, "quota": quota }),
            200,
        )?));
    }

    if pathname == "/api/storage/telegram/init" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        require_feature_permission(&user, FeaturePermission::TelegramStorage)?;
        check_windows_sync(req, &user)?;

        if !crate::telegram::is_telegram_configured(env).await {
            return Err(AppError::BadRequest(
                "Chức năng Telegram Fallback chưa được cấu hình (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID).".to_string(),
            ));
        }
        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        if quota.used_percent >= QUOTA_BLOCK_PERCENT {
            return Err(AppError::TooManyRequests(
                "Đã đạt >= 95% giới hạn Free Tier (D1/R2). Thao tác upload bị chặn.".to_string(),
            ));
        }

        let body: TelegramInitBody = read_json_body(req).await?;
        let clean_name = body.file_name.trim();
        if clean_name.is_empty() || body.total_size <= 0 || body.total_chunks <= 0 || body.total_chunks > 100 {
            return Err(AppError::BadRequest("Thông số khởi tạo Telegram upload không hợp lệ".to_string()));
        }
        let mime_type = body
            .mime_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("application/octet-stream")
            .to_string();
        let upload_id = generate_id();
        let safe_name = sanitize_filename(clean_name);
        let file_key = format!("{}/tg-{upload_id}-{safe_name}", user.uid);
        let source_type = body
            .source_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("storage")
            .to_string();
        let upload_scope = body
            .upload_scope
            .as_deref()
            .map(|s| s.trim().to_lowercase())
            .filter(|s| matches!(s.as_str(), "manual" | "sync" | "note" | "chat"))
            .unwrap_or_else(|| if source_type == "windows-sync" { "sync".to_string() } else { "manual".to_string() });
        if upload_scope == "sync" || source_type == "windows-sync" || body.machine_id.as_deref().map(str::trim).filter(|s| !s.is_empty()).is_some() {
            require_feature_permission(&user, FeaturePermission::WindowsSync)?;
        }
        let now = now_ms();

        db.prepare(
            "INSERT INTO telegram_upload_sessions (
                upload_id, user_id, file_key, file_name, mime_type, total_size, total_chunks,
                folder_id, source_type, note_id, machine_id, machine_name, upload_scope, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&upload_id),
            d1_str(&user.uid),
            d1_str(&file_key),
            d1_str(clean_name),
            d1_str(&mime_type),
            d1_i64(body.total_size),
            d1_i64(body.total_chunks),
            d1_opt_str(body.folder_id.as_deref()),
            d1_str(&source_type),
            d1_opt_str(body.note_id.as_deref()),
            d1_opt_str(body.machine_id.as_deref()),
            d1_opt_str(body.machine_name.as_deref()),
            d1_str(&upload_scope),
            d1_i64(now),
        ])?
        .run()
        .await?;

        return Ok(Some(json_response(
            &serde_json::json!({
                "uploadId": upload_id,
                "fileKey": file_key,
                "chunkSizeBytes": TELEGRAM_CHUNK_BYTES,
            }),
            201,
        )?));
    }

    if pathname == "/api/storage/telegram/chunk" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        require_feature_permission(&user, FeaturePermission::TelegramStorage)?;
        check_windows_sync(req, &user)?;

        let form_data = req
            .form_data()
            .await
            .map_err(|_| AppError::BadRequest("Expected multipart/form-data".to_string()))?;
        let upload_id = form_data
            .get_field("uploadId")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::BadRequest("uploadId is required".to_string()))?;
        let chunk_index = form_data
            .get_field("chunkIndex")
            .and_then(|s| s.trim().parse::<i64>().ok())
            .ok_or_else(|| AppError::BadRequest("chunkIndex is required".to_string()))?;
        let chunk_file = match form_data.get("chunk").or_else(|| form_data.get("file")) {
            Some(FormEntry::File(f)) => f,
            _ => return Err(AppError::BadRequest("chunk file is required".to_string())),
        };

        let session = db
            .prepare("SELECT * FROM telegram_upload_sessions WHERE upload_id = ? LIMIT 1")
            .bind(&[d1_str(&upload_id)])?
            .first::<TelegramUploadSessionRow>(None)
            .await?
            .ok_or_else(|| AppError::NotFound("Phiên upload Telegram không tồn tại hoặc đã hết hạn".to_string()))?;
        if session.user_id != user.uid && !user.is_staff() {
            return Err(AppError::Forbidden("Forbidden".to_string()));
        }
        if chunk_index < 0 || chunk_index >= session.total_chunks {
            return Err(AppError::BadRequest("chunkIndex out of range".to_string()));
        }

        let bytes = chunk_file.bytes().await?;
        if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
            return Err(AppError::BadRequest("Kích thước chunk Telegram phải từ 1 byte đến 20MB".to_string()));
        }

        let part_name = if session.total_chunks == 1 {
            session.file_name.clone()
        } else {
            format!("{}.part{:03}", session.file_name, chunk_index + 1)
        };
        let caption = format!(
            "{} [{}/{}]",
            session.file_name,
            chunk_index + 1,
            session.total_chunks
        );
        let (tg_file_id, tg_msg_id) = crate::telegram::send_document_chunk(
            env,
            &part_name,
            "application/octet-stream",
            &bytes,
            Some(&caption),
        )
        .await?;

        let now = now_ms();
        db.prepare(
            "INSERT INTO file_chunks (id, file_id, file_key, chunk_index, telegram_file_id, telegram_message_id, chunk_size, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&generate_id()),
            d1_str(&session.upload_id),
            d1_str(&session.file_key),
            d1_i64(chunk_index),
            d1_str(&tg_file_id),
            d1_i64(tg_msg_id),
            d1_i64(bytes.len() as i64),
            d1_i64(now),
        ])?
        .run()
        .await?;

        return Ok(Some(json_response(
            &serde_json::json!({
                "ok": true,
                "chunkIndex": chunk_index,
                "chunkSize": bytes.len(),
            }),
            200,
        )?));
    }

    if pathname == "/api/storage/telegram/complete" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        require_feature_permission(&user, FeaturePermission::TelegramStorage)?;
        check_windows_sync(req, &user)?;

        let body: TelegramUploadRefBody = read_json_body(req).await?;
        let session = db
            .prepare("SELECT * FROM telegram_upload_sessions WHERE upload_id = ? LIMIT 1")
            .bind(&[d1_str(body.upload_id.trim())])?
            .first::<TelegramUploadSessionRow>(None)
            .await?
            .ok_or_else(|| AppError::NotFound("Phiên upload Telegram không tồn tại".to_string()))?;
        if session.user_id != user.uid && !user.is_staff() {
            return Err(AppError::Forbidden("Forbidden".to_string()));
        }

        let chunks = db
            .prepare("SELECT telegram_file_id, chunk_size FROM file_chunks WHERE file_key = ? ORDER BY chunk_index ASC")
            .bind(&[d1_str(&session.file_key)])?
            .all()
            .await?
            .results::<TelegramChunkStreamRow>()?;
        if (chunks.len() as i64) < session.total_chunks {
            return Err(AppError::BadRequest(format!(
                "Thiếu chunk: đã nhận {}/{}",
                chunks.len(),
                session.total_chunks
            )));
        }

        let actual_size: i64 = chunks.iter().map(|c| c.chunk_size.unwrap_or(0)).sum();
        let file_id = generate_id();
        let now = now_ms();

        db.batch(vec![
            db.prepare("UPDATE file_chunks SET file_id = ? WHERE file_key = ?")
                .bind(&[d1_str(&file_id), d1_str(&session.file_key)])?,
            db.prepare(
                "INSERT INTO storage_files (
                    id, user_id, folder_id, file_key, file_name, mime_type, size_bytes, source_type,
                    storage_provider, machine_id, machine_name, upload_scope, note_id,
                    is_starred, is_deleted, deleted_at, compressed_from_bytes, created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'telegram', ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?)",
            )
            .bind(&[
                d1_str(&file_id),
                d1_str(&session.user_id),
                d1_opt_str(session.folder_id.as_deref()),
                d1_str(&session.file_key),
                d1_str(&session.file_name),
                d1_str(&session.mime_type),
                d1_i64(actual_size),
                d1_str(&session.source_type),
                d1_opt_str(session.machine_id.as_deref()),
                d1_opt_str(session.machine_name.as_deref()),
                d1_str(&session.upload_scope),
                d1_opt_str(session.note_id.as_deref()),
                d1_opt_i64(body.compressed_from_bytes),
                d1_i64(now),
                d1_i64(now),
            ])?,
            db.prepare("DELETE FROM telegram_upload_sessions WHERE upload_id = ?")
                .bind(&[d1_str(&session.upload_id)])?,
        ])
        .await?;

        let file_dto = map_storage_file_row(StorageFileRow {
            id: file_id,
            user_id: session.user_id,
            folder_id: session.folder_id,
            file_key: session.file_key,
            file_name: session.file_name,
            mime_type: session.mime_type,
            size_bytes: Some(actual_size),
            source_type: Some(session.source_type),
            storage_provider: Some("telegram".to_string()),
            machine_id: session.machine_id,
            machine_name: session.machine_name,
            upload_scope: Some(session.upload_scope),
            note_id: session.note_id,
            is_starred: Some(0),
            is_deleted: Some(0),
            deleted_at: None,
            compressed_from_bytes: body.compressed_from_bytes,
            tags_json: None,
            created_at: Some(now),
            updated_at: Some(now),
        });
        invalidate_quota_cache_db(&db, None).await;
        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        return Ok(Some(json_response(
            &serde_json::json!({ "file": file_dto, "quota": quota }),
            201,
        )?));
    }

    if pathname == "/api/storage/telegram/abort" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        let body: TelegramUploadRefBody = read_json_body(req).await?;
        if let Some(session) = db
            .prepare("SELECT * FROM telegram_upload_sessions WHERE upload_id = ? LIMIT 1")
            .bind(&[d1_str(body.upload_id.trim())])?
            .first::<TelegramUploadSessionRow>(None)
            .await?
        {
            if session.user_id != user.uid && !user.is_staff() {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }
            delete_blob_object(env, &db, &session.file_key).await?;
            let _ = db
                .prepare("DELETE FROM telegram_upload_sessions WHERE upload_id = ?")
                .bind(&[d1_str(&session.upload_id)])?
                .run()
                .await;
        }
        return Ok(Some(json_response(&serde_json::json!({ "ok": true }), 200)?));
    }

    if pathname == "/api/storage/upload" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        check_windows_sync(req, &user)?;

        let form_data = req
            .form_data()
            .await
            .map_err(|_| AppError::BadRequest("Expected multipart/form-data".to_string()))?;

        let (file, quota) = store_uploaded_file(env, &db, &user, &form_data, "storage").await?;
        return Ok(Some(json_response(
            &serde_json::json!({ "file": file, "quota": quota }),
            201,
        )?));
    }

    if pathname == "/api/storage/trash/empty" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        check_windows_sync(req, &user)?;

        #[derive(Deserialize)]
        struct CountRow {
            count: i64,
        }

        let deleted_count = if has_r2 {
            let trashed = db
                .prepare("SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND is_deleted = 1")
                .bind(&[d1_str(&user.uid)])?
                .all()
                .await?
                .results::<StorageFileKeyOwnerRow>()?;
            if !trashed.is_empty() {
                if let Ok(bucket) = env.bucket("FILES_BUCKET") {
                    for item in &trashed {
                        let _ = bucket.delete(&item.file_key).await;
                    }
                }
            }
            trashed.len()
        } else {
            db.prepare("SELECT COUNT(*) AS count FROM storage_files WHERE user_id = ? AND is_deleted = 1")
                .bind(&[d1_str(&user.uid)])?
                .first::<CountRow>(None)
                .await?
                .map(|r| r.count.max(0) as usize)
                .unwrap_or(0)
        };

        if deleted_count > 0 {
            if crate::telegram::is_telegram_configured(env).await {
                if let Ok(stmt) = db
                    .prepare(format!(
                        "SELECT fc.telegram_message_id
                         FROM file_chunks fc
                         INNER JOIN storage_files sf ON sf.file_key = fc.file_key
                         WHERE sf.user_id = ? AND sf.is_deleted = 1
                         LIMIT {MAX_TG_DELETE_PER_REQUEST}"
                    ))
                    .bind(&[d1_str(&user.uid)])
                {
                    if let Ok(tg_res) = stmt.all().await {
                        if let Ok(rows) = tg_res.results::<TgChunkDeleteRow>() {
                            for r in rows {
                                crate::telegram::delete_message_best_effort(
                                    env,
                                    r.telegram_message_id,
                                )
                                .await;
                            }
                        }
                    }
                }
            }

            if let Ok(stmt) = db
                .prepare(
                    "DELETE FROM file_chunks
                     WHERE file_key IN (SELECT file_key FROM storage_files WHERE user_id = ? AND is_deleted = 1)",
                )
                .bind(&[d1_str(&user.uid)])
            {
                let _ = stmt.run().await;
            }

            db.batch(vec![
                db.prepare(
                    "DELETE FROM file_blob_chunks
                     WHERE file_key IN (SELECT file_key FROM storage_files WHERE user_id = ? AND is_deleted = 1)",
                )
                .bind(&[d1_str(&user.uid)])?,
                db.prepare(
                    "DELETE FROM file_blobs
                     WHERE key IN (SELECT file_key FROM storage_files WHERE user_id = ? AND is_deleted = 1)",
                )
                .bind(&[d1_str(&user.uid)])?,
                db.prepare("DELETE FROM storage_files WHERE user_id = ? AND is_deleted = 1")
                    .bind(&[d1_str(&user.uid)])?,
            ])
            .await?;
        }

        invalidate_quota_cache_db(&db, None).await;
        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        return Ok(Some(json_response(
            &serde_json::json!({
                "ok": true,
                "deletedCount": deleted_count,
                "quota": quota,
            }),
            200,
        )?));
    }

    if pathname == "/api/storage/files/batch" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        check_windows_sync(req, &user)?;

        let body: BatchFilesBody = read_json_body(req).await?;
        let action = body
            .action
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .to_lowercase();
        if !matches!(
            action.as_str(),
            "move"
                | "star"
                | "unstar"
                | "trash"
                | "restore"
                | "delete"
                | "batch_rename"
                | "set_tags"
                | "add_tag"
                | "remove_tag"
        ) {
            return Err(AppError::BadRequest(
                "Invalid batch action; expected move, star, unstar, trash, restore, delete, batch_rename, set_tags, add_tag, or remove_tag"
                    .to_string(),
            ));
        }

        if action == "batch_rename" {
            let entries = validate_batch_rename_entries(&body.renames)?;
            let ids: Vec<String> = entries.iter().map(|(id, _)| id.clone()).collect();
            let mut owned_set: HashSet<String> = HashSet::new();
            for chunk in ids.chunks(D1_IN_CHUNK) {
                let ph = build_in_placeholders(chunk.len());
                let mut select_binds = Vec::with_capacity(1 + chunk.len());
                select_binds.push(d1_str(&user.uid));
                for id in chunk {
                    select_binds.push(d1_str(id));
                }
                let chunk_rows = db
                    .prepare(format!(
                        "SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND id IN ({ph})"
                    ))
                    .bind(&select_binds)?
                    .all()
                    .await?
                    .results::<StorageFileKeyOwnerRow>()?;
                for r in chunk_rows {
                    owned_set.insert(r.id);
                }
            }
            let now = now_ms();
            let mut updated: Vec<Value> = Vec::new();
            let mut stmts: Vec<D1PreparedStatement> = Vec::new();
            for (id, file_name) in entries {
                if !owned_set.contains(&id) {
                    continue;
                }
                stmts.push(
                    db.prepare(
                        "UPDATE storage_files SET file_name = ?, updated_at = ? WHERE user_id = ? AND id = ?",
                    )
                    .bind(&[
                        d1_str(&file_name),
                        d1_i64(now),
                        d1_str(&user.uid),
                        d1_str(&id),
                    ])?,
                );
                updated.push(serde_json::json!({ "id": id, "fileName": file_name }));
                if stmts.len() >= D1_IN_CHUNK {
                    let batch = std::mem::take(&mut stmts);
                    db.batch(batch).await?;
                }
            }
            if !stmts.is_empty() {
                db.batch(stmts).await?;
            }
            let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
            return Ok(Some(json_response(
                &serde_json::json!({
                    "ok": true,
                    "affected": updated.len(),
                    "updated": updated,
                    "quota": quota,
                }),
                200,
            )?));
        }

        const MAX_BATCH_FILE_IDS: usize = 500;
        let ids = dedup_trim_ids(body.ids, MAX_BATCH_FILE_IDS);
        if ids.is_empty() {
            return Err(AppError::BadRequest("ids array is required".to_string()));
        }

        if matches!(action.as_str(), "set_tags" | "add_tag" | "remove_tag") {
            let now = now_ms();
            if action == "set_tags" {
                let tags = body
                    .tags
                    .as_ref()
                    .map(sanitize_storage_tags)
                    .unwrap_or_default();
                let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
                let mut owned_ids: Vec<String> = Vec::new();
                for chunk in ids.chunks(D1_IN_CHUNK) {
                    let ph = build_in_placeholders(chunk.len());
                    let mut select_binds = Vec::with_capacity(1 + chunk.len());
                    select_binds.push(d1_str(&user.uid));
                    for id in chunk {
                        select_binds.push(d1_str(id));
                    }
                    let chunk_rows = db
                        .prepare(format!(
                            "SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND id IN ({ph})"
                        ))
                        .bind(&select_binds)?
                        .all()
                        .await?
                        .results::<StorageFileKeyOwnerRow>()?;
                    owned_ids.extend(chunk_rows.into_iter().map(|r| r.id));
                }
                let mut stmts: Vec<D1PreparedStatement> = Vec::new();
                for chunk in owned_ids.chunks(D1_IN_CHUNK) {
                    let ph = build_in_placeholders(chunk.len());
                    let mut binds = Vec::with_capacity(3 + chunk.len());
                    binds.push(d1_str(&tags_json));
                    binds.push(d1_i64(now));
                    binds.push(d1_str(&user.uid));
                    for id in chunk {
                        binds.push(d1_str(id));
                    }
                    stmts.push(
                        db.prepare(format!(
                            "UPDATE storage_files SET tags_json = ?, updated_at = ? WHERE user_id = ? AND id IN ({ph})"
                        ))
                        .bind(&binds)?,
                    );
                }
                if !stmts.is_empty() {
                    if let Err(err) = db.batch(stmts).await {
                        if is_missing_column_error(&err.to_string(), Some("tags_json")) {
                            return Err(AppError::BadRequest(
                                "Database migration required: please apply 0021_storage_tags_and_folders.sql before updating tags.".to_string(),
                            ));
                        }
                        return Err(err.into());
                    }
                }
                let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
                return Ok(Some(json_response(
                    &serde_json::json!({
                        "ok": true,
                        "affected": owned_ids.len(),
                        "quota": quota,
                    }),
                    200,
                )?));
            } else {
                let target_tag = body
                    .tag
                    .as_deref()
                    .and_then(sanitize_single_storage_tag)
                    .ok_or_else(|| AppError::BadRequest("tag is required".to_string()))?;
                let target_lower = target_tag.to_lowercase();
                let mut tag_rows: Vec<StorageFileTagsRow> = Vec::new();
                for chunk in ids.chunks(D1_IN_CHUNK) {
                    let ph = build_in_placeholders(chunk.len());
                    let mut select_binds = Vec::with_capacity(1 + chunk.len());
                    select_binds.push(d1_str(&user.uid));
                    for id in chunk {
                        select_binds.push(d1_str(id));
                    }
                    let res = db
                        .prepare(format!(
                            "SELECT id, tags_json FROM storage_files WHERE user_id = ? AND id IN ({ph})"
                        ))
                        .bind(&select_binds)?
                        .all()
                        .await;
                    match res {
                        Ok(qr) => {
                            tag_rows.extend(qr.results::<StorageFileTagsRow>()?);
                        }
                        Err(err) => {
                            if is_missing_column_error(&err.to_string(), Some("tags_json")) {
                                return Err(AppError::BadRequest(
                                    "Database migration required: please apply 0021_storage_tags_and_folders.sql before updating tags.".to_string(),
                                ));
                            }
                            return Err(err.into());
                        }
                    }
                }
                let mut stmts: Vec<D1PreparedStatement> = Vec::new();
                let mut affected = 0usize;
                for row in tag_rows {
                    let mut current: Vec<String> =
                        crate::domain::safe_json_parse(row.tags_json.as_deref(), Vec::new());
                    let changed = if action == "add_tag" {
                        if current.iter().any(|t| t.to_lowercase() == target_lower)
                            || current.len() >= MAX_STORAGE_TAGS
                        {
                            false
                        } else {
                            current.push(target_tag.clone());
                            true
                        }
                    } else {
                        let prev_len = current.len();
                        current.retain(|t| t.to_lowercase() != target_lower);
                        current.len() != prev_len
                    };
                    if changed {
                        let next_json =
                            serde_json::to_string(&current).unwrap_or_else(|_| "[]".to_string());
                        stmts.push(
                            db.prepare(
                                "UPDATE storage_files SET tags_json = ?, updated_at = ? WHERE user_id = ? AND id = ?",
                            )
                            .bind(&[
                                d1_str(&next_json),
                                d1_i64(now),
                                d1_str(&user.uid),
                                d1_str(&row.id),
                            ])?,
                        );
                        affected += 1;
                        if stmts.len() >= D1_IN_CHUNK {
                            let batch = std::mem::take(&mut stmts);
                            db.batch(batch).await?;
                        }
                    }
                }
                if !stmts.is_empty() {
                    db.batch(stmts).await?;
                }
                let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
                return Ok(Some(json_response(
                    &serde_json::json!({
                        "ok": true,
                        "affected": affected,
                        "quota": quota,
                    }),
                    200,
                )?));
            }
        }

        let mut owned_rows: Vec<StorageFileKeyOwnerRow> = Vec::new();
        for chunk in ids.chunks(D1_IN_CHUNK) {
            let ph = build_in_placeholders(chunk.len());
            let mut select_binds = Vec::with_capacity(1 + chunk.len());
            select_binds.push(d1_str(&user.uid));
            for id in chunk {
                select_binds.push(d1_str(id));
            }
            let chunk_rows = db
                .prepare(format!(
                    "SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND id IN ({ph})"
                ))
                .bind(&select_binds)?
                .all()
                .await?
                .results::<StorageFileKeyOwnerRow>()?;
            owned_rows.extend(chunk_rows);
        }

        if owned_rows.is_empty() {
            let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "affected": 0, "quota": quota }),
                200,
            )?));
        }

        let owned_ids: Vec<String> = owned_rows.iter().map(|r| r.id.clone()).collect();
        let now = now_ms();

        if action == "delete" {
            let file_keys: Vec<&str> = owned_rows.iter().map(|r| r.file_key.as_str()).collect();
            delete_blob_objects_bulk(env, &db, &file_keys).await?;
            let mut del_stmts: Vec<D1PreparedStatement> = Vec::new();
            for chunk in owned_ids.chunks(D1_IN_CHUNK) {
                let ph = build_in_placeholders(chunk.len());
                let mut del_binds = Vec::with_capacity(1 + chunk.len());
                del_binds.push(d1_str(&user.uid));
                for id in chunk {
                    del_binds.push(d1_str(id));
                }
                del_stmts.push(
                    db.prepare(format!(
                        "DELETE FROM storage_files WHERE user_id = ? AND id IN ({ph})"
                    ))
                    .bind(&del_binds)?,
                );
            }
            if !del_stmts.is_empty() {
                db.batch(del_stmts).await?;
            }
        } else {
            let target_folder = body
                .folder_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != "root" && *s != "null");
            let mut update_stmts: Vec<D1PreparedStatement> = Vec::new();
            for chunk in owned_ids.chunks(D1_IN_CHUNK) {
                let ph = build_in_placeholders(chunk.len());
                let mut binds: Vec<wasm_bindgen::JsValue> = Vec::with_capacity(3 + chunk.len());
                let sql = match action.as_str() {
                    "move" => {
                        binds.push(d1_opt_str(target_folder));
                        binds.push(d1_i64(now));
                        binds.push(d1_str(&user.uid));
                        for id in chunk {
                            binds.push(d1_str(id));
                        }
                        format!(
                            "UPDATE storage_files SET folder_id = ?, updated_at = ? WHERE user_id = ? AND id IN ({ph})"
                        )
                    }
                    "star" | "unstar" => {
                        binds.push(d1_bool(action == "star"));
                        binds.push(d1_i64(now));
                        binds.push(d1_str(&user.uid));
                        for id in chunk {
                            binds.push(d1_str(id));
                        }
                        format!(
                            "UPDATE storage_files SET is_starred = ?, updated_at = ? WHERE user_id = ? AND id IN ({ph})"
                        )
                    }
                    "trash" => {
                        binds.push(d1_i64(now));
                        binds.push(d1_i64(now));
                        binds.push(d1_str(&user.uid));
                        for id in chunk {
                            binds.push(d1_str(id));
                        }
                        format!(
                            "UPDATE storage_files SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE user_id = ? AND id IN ({ph})"
                        )
                    }
                    _ => {
                        binds.push(d1_i64(now));
                        binds.push(d1_str(&user.uid));
                        for id in chunk {
                            binds.push(d1_str(id));
                        }
                        format!(
                            "UPDATE storage_files SET is_deleted = 0, deleted_at = NULL, updated_at = ? WHERE user_id = ? AND id IN ({ph})"
                        )
                    }
                };
                update_stmts.push(db.prepare(sql).bind(&binds)?);
            }
            if !update_stmts.is_empty() {
                db.batch(update_stmts).await?;
            }
        }

        if matches!(action.as_str(), "delete" | "trash" | "restore") {
            invalidate_quota_cache_db(&db, None).await;
        }
        let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
        return Ok(Some(json_response(
            &serde_json::json!({
                "ok": true,
                "affected": owned_ids.len(),
                "quota": quota,
            }),
            200,
        )?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/storage/files/") {
        if !raw_id.is_empty() && !raw_id.contains('/') {
            let file_id = decode_uri_component(raw_id);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::StorageUpload)?;
            check_windows_sync(req, &user)?;

            let existing = db
                .prepare("SELECT * FROM storage_files WHERE id = ?")
                .bind(&[d1_str(&file_id)])?
                .first::<StorageFileRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("File not found".to_string()))?;
            if existing.user_id != user.uid && !user.is_staff() {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let next_folder_id = if body.contains_key("folderId") {
                    body.get("folderId")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && *s != "root" && *s != "null")
                        .map(|s| s.to_string())
                } else {
                    existing.folder_id.clone()
                };
                let next_file_name = if let Some(val) = body.get("fileName") {
                    match val.as_str() {
                        Some(raw) => validate_single_file_name(raw)?,
                        None => existing.file_name.clone(),
                    }
                } else {
                    existing.file_name.clone()
                };
                let next_is_starred = body
                    .get("isStarred")
                    .map(js_truthy)
                    .unwrap_or_else(|| existing.is_starred.unwrap_or(0) != 0);
                let next_is_deleted = body
                    .get("isDeleted")
                    .map(js_truthy)
                    .unwrap_or_else(|| existing.is_deleted.unwrap_or(0) != 0);
                let now = now_ms();
                let next_deleted_at = if body.contains_key("isDeleted") {
                    if next_is_deleted {
                        Some(now)
                    } else {
                        None
                    }
                } else {
                    existing.deleted_at
                };
                let has_tags = body.contains_key("tags");
                let mut next_tags_json = if has_tags {
                    let tags = body
                        .get("tags")
                        .map(sanitize_storage_tags)
                        .unwrap_or_default();
                    Some(serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string()))
                } else {
                    existing.tags_json.clone()
                };

                if has_tags {
                    let update_res = db
                        .prepare(
                            "UPDATE storage_files
                             SET folder_id = ?, file_name = ?, is_starred = ?, is_deleted = ?, deleted_at = ?, tags_json = ?, updated_at = ?
                             WHERE id = ?",
                        )
                        .bind(&[
                            d1_opt_str(next_folder_id.as_deref()),
                            d1_str(&next_file_name),
                            d1_bool(next_is_starred),
                            d1_bool(next_is_deleted),
                            d1_opt_i64(next_deleted_at),
                            d1_opt_str(next_tags_json.as_deref()),
                            d1_i64(now),
                            d1_str(&file_id),
                        ])?
                        .run()
                        .await;
                    if let Err(err) = update_res {
                        if is_missing_column_error(&err.to_string(), Some("tags_json")) {
                            next_tags_json = existing.tags_json.clone();
                            db.prepare(
                                "UPDATE storage_files
                                 SET folder_id = ?, file_name = ?, is_starred = ?, is_deleted = ?, deleted_at = ?, updated_at = ?
                                 WHERE id = ?",
                            )
                            .bind(&[
                                d1_opt_str(next_folder_id.as_deref()),
                                d1_str(&next_file_name),
                                d1_bool(next_is_starred),
                                d1_bool(next_is_deleted),
                                d1_opt_i64(next_deleted_at),
                                d1_i64(now),
                                d1_str(&file_id),
                            ])?
                            .run()
                            .await?;
                        } else {
                            return Err(err.into());
                        }
                    }
                } else {
                    db.prepare(
                        "UPDATE storage_files
                         SET folder_id = ?, file_name = ?, is_starred = ?, is_deleted = ?, deleted_at = ?, updated_at = ?
                         WHERE id = ?",
                    )
                    .bind(&[
                        d1_opt_str(next_folder_id.as_deref()),
                        d1_str(&next_file_name),
                        d1_bool(next_is_starred),
                        d1_bool(next_is_deleted),
                        d1_opt_i64(next_deleted_at),
                        d1_i64(now),
                        d1_str(&file_id),
                    ])?
                    .run()
                    .await?;
                }

                let dto = map_storage_file_row(StorageFileRow {
                    id: existing.id,
                    user_id: existing.user_id,
                    folder_id: next_folder_id,
                    file_key: existing.file_key,
                    file_name: next_file_name,
                    mime_type: existing.mime_type,
                    size_bytes: existing.size_bytes,
                    source_type: existing.source_type,
                    storage_provider: existing.storage_provider,
                    machine_id: existing.machine_id,
                    machine_name: existing.machine_name,
                    upload_scope: existing.upload_scope,
                    note_id: existing.note_id,
                    is_starred: Some(if next_is_starred { 1 } else { 0 }),
                    is_deleted: Some(if next_is_deleted { 1 } else { 0 }),
                    deleted_at: next_deleted_at,
                    compressed_from_bytes: existing.compressed_from_bytes,
                    tags_json: next_tags_json,
                    created_at: existing.created_at,
                    updated_at: Some(now),
                });
                return Ok(Some(json_response(
                    &serde_json::json!({ "file": dto }),
                    200,
                )?));
            }

            if method == Method::Delete {
                let url = req.url()?;
                let permanent_param = url
                    .query_pairs()
                    .any(|(k, v)| k == "permanent" && (v == "1" || v.eq_ignore_ascii_case("true")));
                let is_permanent = permanent_param || existing.is_deleted.unwrap_or(0) != 0;

                if is_permanent {
                    delete_blob_object(env, &db, &existing.file_key).await?;
                    db.prepare("DELETE FROM storage_files WHERE id = ?")
                        .bind(&[d1_str(&file_id)])?
                        .run()
                        .await?;
                } else {
                    let now = now_ms();
                    db.prepare(
                        "UPDATE storage_files SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ?",
                    )
                    .bind(&[d1_i64(now), d1_i64(now), d1_str(&file_id)])?
                    .run()
                    .await?;
                }

                invalidate_quota_cache_db(&db, None).await;
                let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
                return Ok(Some(json_response(
                    &serde_json::json!({
                        "ok": true,
                        "id": file_id,
                        "permanent": is_permanent,
                        "quota": quota,
                    }),
                    200,
                )?));
            }
        }
    }

    if pathname == "/api/files/upload" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::StorageUpload)?;
        check_windows_sync(req, &user)?;

        let form_data = req
            .form_data()
            .await
            .map_err(|_| AppError::BadRequest("Expected multipart/form-data".to_string()))?;

        let (file, _) = store_uploaded_file(env, &db, &user, &form_data, "chat").await?;
        return Ok(Some(json_response(
            &serde_json::json!({
                "id": file.id,
                "key": file.file_key,
                "fileName": file.file_name,
                "mimeType": file.mime_type,
                "sizeBytes": file.size_bytes,
                "compressedFromBytes": file.compressed_from_bytes,
                "url": file.url,
            }),
            201,
        )?));
    }

    if let Some(raw_key) = pathname.strip_prefix("/api/files/") {
        if raw_key.is_empty() {
            return Err(AppError::BadRequest("File key is required".to_string()));
        }
        let key = decode_key_from_path(raw_key);

        if method == Method::Get {
            let user = authenticate(req, env, false, true, false).await?;
            check_windows_sync(req, &user)?;

            let file_row = db
                .prepare("SELECT * FROM storage_files WHERE file_key = ? LIMIT 1")
                .bind(&[d1_str(&key)])?
                .first::<StorageFileRow>(None)
                .await?;

            if !user.is_staff() {
                let mut allowed = match file_row {
                    Some(ref r) => r.user_id == user.uid && user.permissions.storage,
                    None => {
                        key.starts_with(&format!("{}/", user.uid)) && user.permissions.storage
                    }
                };

                if !allowed && user.permissions.chat {
                    let has_chat_access = db
                        .prepare(
                            "SELECT 1 AS ok
                             FROM chat_attachments ca
                             LEFT JOIN chat_members cm ON cm.room_id = ca.room_id AND cm.user_id = ?
                             WHERE ca.r2_key = ? AND (ca.room_id = 'global' OR cm.room_id IS NOT NULL)
                             LIMIT 1",
                        )
                        .bind(&[d1_str(&user.uid), d1_str(&key)])?
                        .first::<Value>(None)
                        .await?
                        .is_some();
                    if has_chat_access {
                        allowed = true;
                    }
                }

                if !allowed {
                    return Err(AppError::Forbidden(
                        "Forbidden: you do not have access to this file".to_string(),
                    ));
                }
            }

            let is_telegram_provider = file_row
                .as_ref()
                .and_then(|r| r.storage_provider.as_deref())
                == Some("telegram");
            let should_check_tg_chunks = is_telegram_provider || file_row.is_none();
            let tg_chunks = if should_check_tg_chunks {
                db.prepare(
                    "SELECT telegram_file_id, chunk_size FROM file_chunks WHERE file_key = ? ORDER BY chunk_index ASC",
                )
                .bind(&[d1_str(&key)])?
                .all()
                .await?
                .results::<TelegramChunkStreamRow>()?
            } else {
                Vec::new()
            };

            if !tg_chunks.is_empty() || is_telegram_provider {
                if tg_chunks.is_empty() {
                    return Err(AppError::NotFound(
                        "Không tìm thấy dữ liệu chunk Telegram cho tệp này".to_string(),
                    ));
                }
                let meta_mime = file_row
                    .as_ref()
                    .map(|r| r.mime_type.clone())
                    .unwrap_or_else(|| "application/octet-stream".to_string());
                let meta_name = file_row
                    .as_ref()
                    .map(|r| r.file_name.clone())
                    .unwrap_or_else(|| {
                        key.rsplit('/')
                            .next()
                            .unwrap_or("file")
                            .to_string()
                    });
                let total_size: i64 = file_row
                    .as_ref()
                    .and_then(|r| r.size_bytes)
                    .filter(|&s| s > 0)
                    .unwrap_or_else(|| tg_chunks.iter().map(|c| c.chunk_size.unwrap_or(0)).sum());

                let headers = Headers::new();
                apply_file_response_headers(&headers, &meta_mime, &meta_name, true)?;
                if total_size > 0 {
                    headers.set("Content-Length", &total_size.to_string())?;
                }
                headers.set("Cache-Control", "private, max-age=86400, immutable")?;

                let file_ids: Vec<String> = tg_chunks
                    .into_iter()
                    .map(|c| c.telegram_file_id)
                    .collect();
                let env_cloned = env.clone();
                let stream = futures_util::stream::try_unfold(
                    (env_cloned, file_ids, 0usize),
                    |(env_ref, ids, idx)| async move {
                        if idx >= ids.len() {
                            return Ok::<Option<(Vec<u8>, (Env, Vec<String>, usize))>, worker::Error>(
                                None,
                            );
                        }
                        let chunk_bytes =
                            crate::telegram::fetch_telegram_file_bytes(&env_ref, &ids[idx])
                                .await
                                .map_err(|e| worker::Error::RustError(e.to_string()))?;
                        Ok(Some((chunk_bytes, (env_ref, ids, idx + 1))))
                    },
                );

                return Ok(Some(
                    Response::builder()
                        .with_status(200)
                        .with_headers(headers)
                        .from_stream(stream)?,
                ));
            }

            if let Ok(bucket) = env.bucket("FILES_BUCKET") {
                let obj = bucket
                    .get(&key)
                    .execute()
                    .await?
                    .ok_or_else(|| AppError::NotFound("File not found".to_string()))?;

                let meta = obj.http_metadata();
                let custom = obj.custom_metadata().unwrap_or_default();
                let mime_type = meta
                    .content_type
                    .unwrap_or_else(|| "application/octet-stream".to_string());
                let file_name = custom
                    .get("originalName")
                    .cloned()
                    .or_else(|| key.rsplit('/').next().map(|s| s.to_string()))
                    .unwrap_or_else(|| "file".to_string());
                let size = obj.size();
                let body = obj
                    .body()
                    .ok_or_else(|| AppError::NotFound("File body missing".to_string()))?
                    .response_body()?;

                let headers = Headers::new();
                apply_file_response_headers(&headers, &mime_type, &file_name, true)?;
                headers.set("Content-Length", &size.to_string())?;
                headers.set("Cache-Control", "private, max-age=86400, immutable")?;

                return Ok(Some(
                    Response::builder()
                        .with_status(200)
                        .with_headers(headers)
                        .body(body),
                ));
            }

            let meta = db
                .prepare("SELECT original_name, mime_type, size_bytes FROM file_blobs WHERE key = ?")
                .bind(&[d1_str(&key)])?
                .first::<BlobMetaRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("File not found".to_string()))?;

            let chunk_rows = db
                .prepare(
                    "SELECT data_base64 FROM file_blob_chunks WHERE file_key = ? ORDER BY chunk_index ASC",
                )
                .bind(&[d1_str(&key)])?
                .all()
                .await?;

            let mut combined = Vec::with_capacity(meta.size_bytes.unwrap_or(0).max(0) as usize);
            for row in chunk_rows.results::<BlobChunkRow>()? {
                let decoded = BASE64
                    .decode(row.data_base64.trim())
                    .map_err(|_| AppError::Internal("Corrupt stored file chunk".to_string()))?;
                combined.extend_from_slice(&decoded);
            }

            let headers = Headers::new();
            apply_file_response_headers(&headers, &meta.mime_type, &meta.original_name, true)?;
            headers.set("Content-Length", &combined.len().to_string())?;
            headers.set("Cache-Control", "private, max-age=86400, immutable")?;

            return Ok(Some(
                Response::builder()
                    .with_status(200)
                    .with_headers(headers)
                    .fixed(combined),
            ));
        }

        if method == Method::Delete {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::StorageUpload)?;
            check_windows_sync(req, &user)?;

            let storage_row = db
                .prepare("SELECT id, user_id, file_key FROM storage_files WHERE file_key = ?")
                .bind(&[d1_str(&key)])?
                .first::<StorageFileKeyOwnerRow>(None)
                .await?;

            let is_owner = match storage_row {
                Some(ref r) => r.user_id == user.uid,
                None => key.starts_with(&format!("{}/", user.uid)),
            };
            if !is_owner && !user.is_staff() {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }

            delete_blob_object(env, &db, &key).await?;
            if let Some(r) = storage_row {
                db.prepare("DELETE FROM storage_files WHERE id = ?")
                    .bind(&[d1_str(&r.id)])?
                    .run()
                    .await?;
            }
            invalidate_quota_cache_db(&db, None).await;
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "key": key }),
                200,
            )?));
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quota_cache_respects_ttl_and_invalidation() {
        invalidate_quota_cache(None);
        put_cached_quota_stats(
            "u_test",
            CachedQuotaStats {
                used_bytes: 1024,
                file_count: 2,
                user_used_bytes: 512,
                user_file_count: 1,
                threshold_bytes: 5 * 1024 * 1024,
                tg_configured: true,
                exp: 20_000,
            },
        );
        assert!(get_cached_quota_stats("u_test", 10_000).is_some());
        assert!(get_cached_quota_stats("u_test", 25_000).is_none());

        put_cached_quota_stats(
            "u_test",
            CachedQuotaStats {
                used_bytes: 1024,
                file_count: 2,
                user_used_bytes: 512,
                user_file_count: 1,
                threshold_bytes: 5 * 1024 * 1024,
                tg_configured: true,
                exp: 30_000,
            },
        );
        invalidate_quota_cache(None);
        assert!(get_cached_quota_stats("u_test", 10_000).is_none());
    }

    #[test]
    fn is_inline_mime_blocks_svg_and_html() {
        assert!(is_inline_mime("image/png"));
        assert!(is_inline_mime("image/webp; charset=utf-8"));
        assert!(is_inline_mime("application/pdf"));
        assert!(!is_inline_mime("image/svg+xml"));
        assert!(!is_inline_mime("text/html"));
        assert!(!is_inline_mime("application/xhtml+xml"));
    }

    #[test]
    fn sanitize_header_filename_strips_crlf_and_quotes() {
        assert_eq!(
            sanitize_header_filename("bad\r\n\"name;\\x.pdf"),
            "badnamex.pdf"
        );
        assert_eq!(sanitize_header_filename("  \r\n  "), "download");
    }

    #[test]
    fn dedup_trim_ids_trims_dedups_and_caps() {
        let input = vec![
            " a ".to_string(),
            "".to_string(),
            "b".to_string(),
            "a".to_string(),
            "  ".to_string(),
            "c".to_string(),
            "d".to_string(),
        ];
        assert_eq!(
            dedup_trim_ids(input, 3),
            vec!["a".to_string(), "b".to_string(), "c".to_string()]
        );
    }

    #[test]
    fn d1_in_chunk_respects_100_param_limit_for_all_storage_batch_queries() {
        assert!(D1_IN_CHUNK + 3 <= 100);
        assert_eq!(build_in_placeholders(0), "");
        assert_eq!(build_in_placeholders(3), "?,?,?");
        assert_eq!((0..1249).collect::<Vec<usize>>().chunks(D1_IN_CHUNK).count(), 16);
        assert_eq!((0..500).collect::<Vec<usize>>().chunks(D1_IN_CHUNK).count(), 7);
    }

    #[test]
    fn sanitize_storage_tags_trims_dedups_and_caps() {
        let raw = serde_json::json!([
            "  Work ",
            "work",
            "",
            "   ",
            123,
            "a".repeat(50),
            "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10", "t11", "t12", "t13", "t14"
        ]);
        let cleaned = sanitize_storage_tags(&raw);
        assert_eq!(cleaned.len(), MAX_STORAGE_TAGS);
        assert_eq!(cleaned[0], "Work");
        assert_eq!(cleaned[1].len(), MAX_STORAGE_TAG_LEN);
    }

    #[test]
    fn validate_batch_rename_entries_enforces_safety_rules() {
        let ok = validate_batch_rename_entries(&[
            BatchRenameEntry {
                id: " f1 ".to_string(),
                file_name: " report_v2.pdf ".to_string(),
            },
            BatchRenameEntry {
                id: "f1".to_string(),
                file_name: "dup.pdf".to_string(),
            },
        ]);
        assert_eq!(
            ok.ok(),
            Some(vec![("f1".to_string(), "report_v2.pdf".to_string())])
        );

        assert!(validate_batch_rename_entries(&[]).is_err());
        assert!(validate_batch_rename_entries(&[BatchRenameEntry {
            id: "f1".to_string(),
            file_name: "../evil.pdf".to_string(),
        }])
        .is_err());
        assert!(validate_batch_rename_entries(&[BatchRenameEntry {
            id: "f1".to_string(),
            file_name: "a\\b.pdf".to_string(),
        }])
        .is_err());
        assert!(validate_batch_rename_entries(&[BatchRenameEntry {
            id: "f1".to_string(),
            file_name: ".".to_string(),
        }])
        .is_err());
        assert!(validate_batch_rename_entries(&[BatchRenameEntry {
            id: "f1".to_string(),
            file_name: "bad\nname.txt".to_string(),
        }])
        .is_err());
    }
}

