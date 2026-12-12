use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use worker::{
    D1Database, D1PreparedStatement, Env, FormEntry, Headers, HttpMetadata, Method, Request,
    Response,
};

use crate::auth::authenticate;
use crate::compress::{compress_image_bytes, extension_for_mime};
use crate::domain::{
    build_storage_quota_dto, generate_id, js_truthy, map_storage_file_row, map_storage_folder_row,
    require_feature_permission, safe_json_parse, sanitize_filename, AppConfigRow, AuthUser,
    FeaturePermission, StorageFileDto, StorageFileRow, StorageFolderDto,
    StorageFolderRow, StorageQuotaDto, D1_CHUNK_BYTES, DEFAULT_TELEGRAM_THRESHOLD_BYTES,
    MAX_D1_FALLBACK_BYTES, MAX_R2_UPLOAD_BYTES, QUOTA_BLOCK_PERCENT, TELEGRAM_CHUNK_BYTES,
};
use crate::error::AppError;
use crate::http::{
    apply_cors, d1_bool, d1_i64, d1_opt_i64, d1_opt_str, d1_str, decode_uri_component,
    json_response, now_ms, read_json_body,
};

const AUTO_COMPRESS_MAX_BYTES: usize = 2_500_000;
const QUOTA_CACHE_TTL_MS: i64 = 300_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedQuotaStats {
    used_bytes: i64,
    file_count: i64,
    user_used_bytes: i64,
    user_file_count: i64,
    threshold_bytes: i64,
    tg_configured: bool,
    exp: i64,
}

thread_local! {
    static QUOTA_CACHE: RefCell<HashMap<String, CachedQuotaStats>> = RefCell::new(HashMap::new());
}

pub fn invalidate_quota_cache(uid: Option<&str>) {
    QUOTA_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        match uid {
            Some(id) => {
                map.remove(id);
            }
            None => map.clear(),
        }
    });
}

fn get_cached_quota_stats(uid: &str, current_ms: i64) -> Option<CachedQuotaStats> {
    QUOTA_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        if let Some(entry) = map.get(uid) {
            if entry.exp > current_ms {
                return Some(entry.clone());
            }
            map.remove(uid);
        }
        None
    })
}

fn put_cached_quota_stats(uid: &str, stats: CachedQuotaStats) {
    QUOTA_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        if map.len() > 256 {
            map.clear();
        }
        map.insert(uid.to_string(), stats);
    });
}

fn decode_key_from_path(raw_path: &str) -> String {
    raw_path
        .split('/')
        .map(decode_uri_component)
        .collect::<Vec<_>>()
        .join("/")
}

fn is_inline_mime(mime_type: &str) -> bool {
    let lower = mime_type.to_lowercase();
    lower.starts_with("image/") || lower == "application/pdf"
}

fn check_windows_sync(req: &Request, user: &AuthUser) -> Result<(), AppError> {
    if let Ok(Some(val)) = req.headers().get("X-Sync-Client") {
        if val.trim().eq_ignore_ascii_case("windows") {
            require_feature_permission(user, FeaturePermission::WindowsSync)?;
        }
    }
    Ok(())
}

fn replace_extension(filename: &str, new_ext: &str) -> String {
    if let Some((stem, _)) = filename.rsplit_once('.') {
        if !stem.is_empty() {
            return format!("{stem}.{new_ext}");
        }
    }
    format!("{filename}.{new_ext}")
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StorageCompressConfig {
    #[serde(default)]
    auto_compress: Option<bool>,
    #[serde(default)]
    quality: Option<u8>,
    #[serde(default)]
    max_dimension: Option<u32>,
    #[serde(default)]
    format: Option<String>,
    #[serde(default)]
    telegram_threshold_mb: Option<u32>,
}

fn resolve_telegram_threshold_bytes(cfg: &StorageCompressConfig) -> i64 {
    let mb = cfg.telegram_threshold_mb.unwrap_or(5).clamp(1, 25) as i64;
    if mb == 5 {
        DEFAULT_TELEGRAM_THRESHOLD_BYTES
    } else {
        mb * 1024 * 1024
    }
}

async fn load_storage_compress_config(db: &D1Database) -> StorageCompressConfig {
    let row = db
        .prepare("SELECT * FROM app_config WHERE doc_id = 'storage' LIMIT 1")
        .first::<AppConfigRow>(None)
        .await
        .ok()
        .flatten();
    row.and_then(|r| r.data_json)
        .map(|raw| safe_json_parse::<StorageCompressConfig>(Some(&raw), StorageCompressConfig::default()))
        .unwrap_or_default()
}

pub async fn invalidate_quota_cache_db(db: &D1Database, uid: Option<&str>) {
    invalidate_quota_cache(uid);
    if let Some(id) = uid {
        let key = format!("quota_cache_{id}");
        if let Ok(stmt) = db
            .prepare("DELETE FROM app_config WHERE doc_id = ?")
            .bind(&[d1_str(&key)])
        {
            let _ = stmt.run().await;
        }
    } else {
        let _ = db
            .prepare("DELETE FROM app_config WHERE doc_id LIKE 'quota_cache_%'")
            .run()
            .await;
    }
}

#[derive(Deserialize)]
struct CombinedQuotaRow {
    #[serde(default)]
    used_bytes: Option<i64>,
    #[serde(default)]
    file_count: Option<i64>,
    #[serde(default)]
    user_used_bytes: Option<i64>,
    #[serde(default)]
    user_file_count: Option<i64>,
}

pub async fn compute_storage_quota(
    env: &Env,
    db: &D1Database,
    has_r2: bool,
    user: &AuthUser,
) -> Result<StorageQuotaDto, AppError> {
    let now = now_ms();
    if let Some(cached) = get_cached_quota_stats(&user.uid, now) {
        return Ok(build_storage_quota_dto(
            cached.used_bytes,
            cached.file_count,
            cached.user_used_bytes,
            cached.user_file_count,
            has_r2,
            cached.threshold_bytes,
            cached.tg_configured,
            user,
        ));
    }

    let d1_cache_key = format!("quota_cache_{}", user.uid);
    if let Ok(Some(row)) = db
        .prepare("SELECT doc_id, data_json, updated_by, updated_at FROM app_config WHERE doc_id = ? LIMIT 1")
        .bind(&[d1_str(&d1_cache_key)])?
        .first::<AppConfigRow>(None)
        .await
    {
        if row.updated_at.unwrap_or(0) + QUOTA_CACHE_TTL_MS > now {
            if let Some(raw) = row.data_json.as_deref() {
                if let Ok(mut cached) = serde_json::from_str::<CachedQuotaStats>(raw) {
                    cached.exp = now + QUOTA_CACHE_TTL_MS;
                    put_cached_quota_stats(&user.uid, cached.clone());
                    return Ok(build_storage_quota_dto(
                        cached.used_bytes,
                        cached.file_count,
                        cached.user_used_bytes,
                        cached.user_file_count,
                        has_r2,
                        cached.threshold_bytes,
                        cached.tg_configured,
                        user,
                    ));
                }
            }
        }
    }

    let tg_configured = crate::telegram::is_telegram_configured(env).await;

    let mut stmts = vec![
        db.prepare(
            "SELECT
                COALESCE(SUM(CASE WHEN storage_provider IS NULL OR storage_provider != 'telegram' THEN size_bytes ELSE 0 END), 0) AS used_bytes,
                COALESCE(SUM(CASE WHEN storage_provider IS NULL OR storage_provider != 'telegram' THEN 1 ELSE 0 END), 0) AS file_count,
                COALESCE(SUM(CASE WHEN user_id = ? AND is_deleted = 0 AND (storage_provider IS NULL OR storage_provider != 'telegram') THEN size_bytes ELSE 0 END), 0) AS user_used_bytes,
                COALESCE(SUM(CASE WHEN user_id = ? AND is_deleted = 0 AND (storage_provider IS NULL OR storage_provider != 'telegram') THEN 1 ELSE 0 END), 0) AS user_file_count
             FROM storage_files",
        )
        .bind(&[d1_str(&user.uid), d1_str(&user.uid)])?,
        db.prepare("SELECT doc_id, data_json, updated_by, updated_at FROM app_config WHERE doc_id = 'storage' LIMIT 1"),
    ];
    if !has_r2 {
        stmts.push(
            db.prepare(
                "SELECT
                    COALESCE(SUM(size_bytes), 0) AS used_bytes,
                    COUNT(*) AS file_count,
                    COALESCE(SUM(CASE WHEN uploaded_by = ? THEN size_bytes ELSE 0 END), 0) AS user_used_bytes,
                    COALESCE(SUM(CASE WHEN uploaded_by = ? THEN 1 ELSE 0 END), 0) AS user_file_count
                 FROM file_blobs fb
                 WHERE NOT EXISTS (SELECT 1 FROM storage_files sf WHERE sf.file_key = fb.key)",
            )
            .bind(&[d1_str(&user.uid), d1_str(&user.uid)])?,
        );
    }

    let res = db.batch(stmts).await?;
    let sf = res[0].results::<CombinedQuotaRow>()?.into_iter().next();
    let cfg = res
        .get(1)
        .and_then(|r| r.results::<AppConfigRow>().ok())
        .and_then(|mut v| v.pop())
        .and_then(|r| r.data_json)
        .map(|raw| safe_json_parse::<StorageCompressConfig>(Some(&raw), StorageCompressConfig::default()))
        .unwrap_or_default();
    let orphan = if !has_r2 {
        res.get(2)
            .and_then(|r| r.results::<CombinedQuotaRow>().ok())
            .and_then(|mut v| v.pop())
    } else {
        None
    };
    let threshold_bytes = resolve_telegram_threshold_bytes(&cfg);

    let used_bytes = sf.as_ref().and_then(|s| s.used_bytes).unwrap_or(0)
        + orphan.as_ref().and_then(|s| s.used_bytes).unwrap_or(0);
    let file_count = sf.as_ref().and_then(|s| s.file_count).unwrap_or(0)
        + orphan.as_ref().and_then(|s| s.file_count).unwrap_or(0);
    let user_used_bytes = sf.as_ref().and_then(|s| s.user_used_bytes).unwrap_or(0)
        + orphan.as_ref().and_then(|s| s.user_used_bytes).unwrap_or(0);
    let user_file_count = sf.as_ref().and_then(|s| s.user_file_count).unwrap_or(0)
        + orphan.as_ref().and_then(|s| s.user_file_count).unwrap_or(0);

    let cached_stats = CachedQuotaStats {
        used_bytes,
        file_count,
        user_used_bytes,
        user_file_count,
        threshold_bytes,
        tg_configured,
        exp: now + QUOTA_CACHE_TTL_MS,
    };
    put_cached_quota_stats(&user.uid, cached_stats.clone());

    if let Ok(payload) = serde_json::to_string(&cached_stats) {
        let _ = db
            .prepare(
                "INSERT OR REPLACE INTO app_config (doc_id, data_json, updated_by, updated_at) VALUES (?, ?, ?, ?)",
            )
            .bind(&[
                d1_str(&d1_cache_key),
                d1_str(&payload),
                d1_str(&user.uid),
                d1_i64(now),
            ])?
            .run()
            .await;
    }

    Ok(build_storage_quota_dto(
        used_bytes,
        file_count,
        user_used_bytes,
        user_file_count,
        has_r2,
        threshold_bytes,
        tg_configured,
        user,
    ))
}

#[derive(Deserialize)]
struct TgChunkDeleteRow {
    telegram_message_id: i64,
}

async fn delete_blob_object(env: &Env, db: &D1Database, key: &str) -> Result<(), AppError> {
    if let Ok(tg_res) = db
        .prepare("SELECT telegram_message_id FROM file_chunks WHERE file_key = ?")
        .bind(&[d1_str(key)])?
        .all()
        .await
    {
        if let Ok(rows) = tg_res.results::<TgChunkDeleteRow>() {
            for r in rows {
                crate::telegram::delete_message_best_effort(env, r.telegram_message_id).await;
            }
        }
    }
    let _ = db
        .prepare("DELETE FROM file_chunks WHERE file_key = ?")
        .bind(&[d1_str(key)])?
        .run()
        .await;

    if let Ok(bucket) = env.bucket("FILES_BUCKET") {
        let _ = bucket.delete(key).await;
    }
    db.batch(vec![
        db.prepare("DELETE FROM file_blob_chunks WHERE file_key = ?")
            .bind(&[d1_str(key)])?,
        db.prepare("DELETE FROM file_blobs WHERE key = ?")
            .bind(&[d1_str(key)])?,
    ])
    .await?;
    Ok(())
}

async fn store_uploaded_file(
    env: &Env,
    db: &D1Database,
    user: &AuthUser,
    form_data: &worker::FormData,
    default_source_type: &str,
) -> Result<(StorageFileDto, StorageQuotaDto), AppError> {
    let file = match form_data.get("file") {
        Some(FormEntry::File(f)) => f,
        _ => {
            return Err(AppError::BadRequest(
                "Missing file field in multipart/form-data".to_string(),
            ))
        }
    };

    let raw_size = file.size() as i64;
    if raw_size <= 0 {
        return Err(AppError::BadRequest(
            "Empty file is not allowed".to_string(),
        ));
    }

    let bucket = env.bucket("FILES_BUCKET").ok();
    let has_r2 = bucket.is_some();
    let max_allowed = if has_r2 {
        MAX_R2_UPLOAD_BYTES
    } else {
        MAX_D1_FALLBACK_BYTES
    };
    if raw_size > max_allowed {
        let label = if has_r2 { "25 MB" } else { "10 MB D1 fallback" };
        return Err(AppError::PayloadTooLarge(format!(
            "File exceeds max size of {max_allowed} bytes ({label})"
        )));
    }

    let folder_id = form_data
        .get_field("folderId")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let source_type = form_data
        .get_field("sourceType")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_source_type.to_string());
    let note_id = form_data
        .get_field("noteId")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let machine_id = form_data
        .get_field("machineId")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let machine_name = form_data
        .get_field("machineName")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let upload_scope = form_data
        .get_field("uploadScope")
        .map(|s| s.trim().to_lowercase())
        .filter(|s| matches!(s.as_str(), "manual" | "sync" | "note" | "chat"))
        .unwrap_or_else(|| {
            if source_type == "windows-sync" {
                "sync".to_string()
            } else {
                "manual".to_string()
            }
        });
    let replace_file_id = form_data
        .get_field("replaceFileId")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let client_original_bytes = form_data
        .get_field("originalBytes")
        .and_then(|s| s.trim().parse::<i64>().ok())
        .filter(|&n| n > 0);
    let compress_flag = form_data
        .get_field("compress")
        .map(|s| s.trim().to_lowercase());
    let field_quality = form_data
        .get_field("quality")
        .and_then(|s| s.trim().parse::<u8>().ok());
    let field_max_dim = form_data
        .get_field("maxDimension")
        .and_then(|s| s.trim().parse::<u32>().ok());
    let field_format = form_data
        .get_field("format")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let id = generate_id();
    let raw_name = file.name();
    let initial_safe = sanitize_filename(if raw_name.is_empty() {
        "file"
    } else {
        raw_name.as_str()
    });
    let mut final_name = if raw_name.is_empty() {
        initial_safe
    } else {
        raw_name
    };
    let raw_mime = file.type_();
    let mut mime_type = if raw_mime.trim().is_empty() {
        "application/octet-stream".to_string()
    } else {
        raw_mime
    };

    let mut bytes = file.bytes().await?;
    let mut compressed_from_bytes: Option<i64> = None;

    if let Some(orig) = client_original_bytes {
        if orig > bytes.len() as i64 {
            compressed_from_bytes = Some(orig);
        }
    } else if compress_flag.as_deref() != Some("false")
        && upload_scope != "sync"
        && source_type != "windows-sync"
        && matches!(
            mime_type.to_lowercase().as_str(),
            "image/jpeg" | "image/jpg" | "image/png" | "image/webp"
        )
        && bytes.len() <= AUTO_COMPRESS_MAX_BYTES
    {
        let cfg = load_storage_compress_config(db).await;
        let auto_compress = cfg.auto_compress.unwrap_or(true);
        if auto_compress || compress_flag.as_deref() == Some("true") {
            let quality = field_quality.or(cfg.quality).unwrap_or(80).clamp(1, 100);
            let max_dim = field_max_dim.or(cfg.max_dimension).unwrap_or(1920);
            let fmt = field_format
                .or(cfg.format)
                .unwrap_or_else(|| "auto".to_string());

            if let Ok(res) = compress_image_bytes(&bytes, &mime_type, quality, max_dim, &fmt) {
                if res.compressed {
                    compressed_from_bytes = Some(res.original_bytes as i64);
                    if res.mime_type != mime_type {
                        if let Some(ext) = extension_for_mime(&res.mime_type) {
                            final_name = replace_extension(&final_name, ext);
                        }
                        mime_type = res.mime_type;
                    }
                    bytes = res.bytes;
                }
            }
        }
    }

    let file_size = bytes.len() as i64;
    let mut replaced_existing: Option<StorageFileRow> = None;
    if let Some(ref target_id) = replace_file_id {
        if let Some(row) = db
            .prepare("SELECT * FROM storage_files WHERE id = ? LIMIT 1")
            .bind(&[d1_str(target_id)])?
            .first::<StorageFileRow>(None)
            .await?
        {
            if row.user_id == user.uid || user.role == "admin" {
                replaced_existing = Some(row);
            }
        }
    }
    let old_size = replaced_existing
        .as_ref()
        .and_then(|r| r.size_bytes)
        .unwrap_or(0);
    let delta_bytes = file_size - old_size;
    let delta_count: i64 = if replaced_existing.is_some() { 0 } else { 1 };

    let quota_before = compute_storage_quota(env, db, has_r2, user).await?;
    if delta_bytes > 0 {
        if quota_before.used_percent >= QUOTA_BLOCK_PERCENT {
            return Err(AppError::TooManyRequests(
                "Đã đạt >= 95% giới hạn Free Tier (D1/R2). Upload bị chặn để tránh phát sinh chi phí.".to_string(),
            ));
        }
        let projected_pct = if quota_before.limit_bytes > 0 {
            ((quota_before.used_bytes + delta_bytes) as f64 / quota_before.limit_bytes as f64) * 100.0
        } else {
            0.0
        };
        if projected_pct >= QUOTA_BLOCK_PERCENT
            || quota_before.used_bytes + delta_bytes > quota_before.limit_bytes
        {
            return Err(AppError::TooManyRequests(
                "File này sẽ vượt ngưỡng an toàn 95% Free Tier (D1/R2). Vui lòng dùng Telegram fallback hoặc dọn rác.".to_string(),
            ));
        }
    }

    let safe_name = sanitize_filename(&final_name);
    let key = format!("{}/{id}-{safe_name}", user.uid);
    let now = now_ms();
    let provider_str = if has_r2 { "r2" } else { "d1" };
    let final_record_id = replaced_existing
        .as_ref()
        .map(|r| r.id.clone())
        .unwrap_or_else(|| id.clone());
    let final_created_at = replaced_existing
        .as_ref()
        .and_then(|r| r.created_at)
        .unwrap_or(now);

    let write_file_stmt = if replaced_existing.is_some() {
        db.prepare(
            "UPDATE storage_files
             SET file_key = ?, file_name = ?, mime_type = ?, size_bytes = ?, storage_provider = ?,
                 compressed_from_bytes = ?, is_deleted = 0, deleted_at = NULL, updated_at = ?
             WHERE id = ?",
        )
        .bind(&[
            d1_str(&key),
            d1_str(&final_name),
            d1_str(&mime_type),
            d1_i64(file_size),
            d1_str(provider_str),
            d1_opt_i64(compressed_from_bytes),
            d1_i64(now),
            d1_str(&final_record_id),
        ])?
    } else {
        db.prepare(
            "INSERT INTO storage_files (
                id, user_id, folder_id, file_key, file_name, mime_type, size_bytes, source_type,
                storage_provider, machine_id, machine_name, upload_scope, note_id,
                is_starred, is_deleted, deleted_at, compressed_from_bytes, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&final_record_id),
            d1_str(&user.uid),
            d1_opt_str(folder_id.as_deref()),
            d1_str(&key),
            d1_str(&final_name),
            d1_str(&mime_type),
            d1_i64(file_size),
            d1_str(&source_type),
            d1_str(provider_str),
            d1_opt_str(machine_id.as_deref()),
            d1_opt_str(machine_name.as_deref()),
            d1_str(&upload_scope),
            d1_opt_str(note_id.as_deref()),
            d1_opt_i64(compressed_from_bytes),
            d1_i64(now),
            d1_i64(now),
        ])?
    };

    if let Some(ref r2) = bucket {
        let mut custom = HashMap::new();
        custom.insert("uploadedBy".to_string(), user.uid.clone());
        custom.insert("originalName".to_string(), final_name.clone());
        r2.put(&key, bytes)
            .http_metadata(HttpMetadata {
                content_type: Some(mime_type.clone()),
                ..Default::default()
            })
            .custom_metadata(custom)
            .execute()
            .await?;

        if let Err(err) = write_file_stmt.run().await {
            let _ = r2.delete(&key).await;
            return Err(err.into());
        }
    } else {
        let chunk_count = bytes.len().div_ceil(D1_CHUNK_BYTES).max(1);
        let mut stmts: Vec<D1PreparedStatement> = Vec::with_capacity(chunk_count + 2);
        stmts.push(
            db.prepare(
                "INSERT INTO file_blobs (key, uploaded_by, original_name, mime_type, size_bytes, chunk_count, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&[
                d1_str(&key),
                d1_str(&user.uid),
                d1_str(&final_name),
                d1_str(&mime_type),
                d1_i64(bytes.len() as i64),
                d1_i64(chunk_count as i64),
                d1_i64(now),
            ])?,
        );
        for (idx, chunk) in bytes.chunks(D1_CHUNK_BYTES).enumerate() {
            let b64 = BASE64.encode(chunk);
            stmts.push(
                db.prepare(
                    "INSERT INTO file_blob_chunks (file_key, chunk_index, data_base64) VALUES (?, ?, ?)",
                )
                .bind(&[d1_str(&key), d1_i64(idx as i64), d1_str(&b64)])?,
            );
        }
        stmts.push(write_file_stmt);
        db.batch(stmts).await?;
    }

    if let Some(ref old_row) = replaced_existing {
        let _ = delete_blob_object(env, db, &old_row.file_key).await;
    }

    let file_dto = map_storage_file_row(StorageFileRow {
        id: final_record_id,
        user_id: user.uid.clone(),
        folder_id: replaced_existing
            .as_ref()
            .map(|r| r.folder_id.clone())
            .unwrap_or(folder_id),
        file_key: key,
        file_name: final_name,
        mime_type,
        size_bytes: Some(file_size),
        source_type: Some(source_type),
        storage_provider: Some(provider_str.to_string()),
        machine_id: replaced_existing
            .as_ref()
            .map(|r| r.machine_id.clone())
            .unwrap_or(machine_id),
        machine_name: replaced_existing
            .as_ref()
            .map(|r| r.machine_name.clone())
            .unwrap_or(machine_name),
        upload_scope: replaced_existing
            .as_ref()
            .and_then(|r| r.upload_scope.clone())
            .or(Some(upload_scope)),
        note_id,
        is_starred: replaced_existing.as_ref().and_then(|r| r.is_starred).or(Some(0)),
        is_deleted: Some(0),
        deleted_at: None,
        compressed_from_bytes,
        created_at: Some(final_created_at),
        updated_at: Some(now),
    });

    let next_used = (quota_before.used_bytes + delta_bytes).max(0);
    let next_count = (quota_before.file_count + delta_count).max(0);
    let next_user_used = (quota_before.user_used_bytes + delta_bytes).max(0);
    let next_user_count = (quota_before.user_file_count + delta_count).max(0);

    put_cached_quota_stats(
        &user.uid,
        CachedQuotaStats {
            used_bytes: next_used,
            file_count: next_count,
            user_used_bytes: next_user_used,
            user_file_count: next_user_count,
            threshold_bytes: quota_before.telegram_threshold_bytes,
            tg_configured: quota_before.telegram_configured,
            exp: now + QUOTA_CACHE_TTL_MS,
        },
    );

    let next_quota = build_storage_quota_dto(
        next_used,
        next_count,
        next_user_used,
        next_user_count,
        has_r2,
        quota_before.telegram_threshold_bytes,
        quota_before.telegram_configured,
        user,
    );

    Ok((file_dto, next_quota))
}

#[derive(Deserialize)]
struct BlobMetaRow {
    original_name: String,
    mime_type: String,
    #[allow(dead_code)]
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
    #[allow(dead_code)]
    total_size: i64,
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
struct ChatAttachmentRoomRow {
    room_id: String,
}

#[derive(Deserialize)]
struct RoomMemberCheckRow {
    #[allow(dead_code)]
    room_id: String,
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

    for chunk in target_folder_ids.chunks(80) {
        let ph = vec!["?"; chunk.len()].join(",");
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
            for row in &file_rows {
                delete_blob_object(env, db, &row.file_key).await?;
            }
            for file_chunk in file_rows.chunks(80) {
                let fph = vec!["?"; file_chunk.len()].join(",");
                let mut fbinds = Vec::with_capacity(1 + file_chunk.len());
                fbinds.push(d1_str(owner_uid));
                for r in file_chunk {
                    fbinds.push(d1_str(&r.id));
                }
                db.prepare(format!(
                    "DELETE FROM storage_files WHERE user_id = ? AND id IN ({fph})"
                ))
                .bind(&fbinds)?
                .run()
                .await?;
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
        check_windows_sync(req, &user)?;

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
        check_windows_sync(req, &user)?;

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
        let mut seen = HashSet::new();
        let ids: Vec<String> = body
            .ids
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && seen.insert(s.clone()))
            .take(200)
            .collect();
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
            if existing.user_id != user.uid && user.role != "admin" {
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
        if session.user_id != user.uid && user.role != "admin" {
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
        if session.user_id != user.uid && user.role != "admin" {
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
            if session.user_id != user.uid && user.role != "admin" {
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

        let trashed = db
            .prepare("SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND is_deleted = 1")
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?
            .results::<StorageFileKeyOwnerRow>()?;

        let deleted_count = trashed.len();
        for item in &trashed {
            delete_blob_object(env, &db, &item.file_key).await?;
        }
        if deleted_count > 0 {
            db.prepare("DELETE FROM storage_files WHERE user_id = ? AND is_deleted = 1")
                .bind(&[d1_str(&user.uid)])?
                .run()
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
            "move" | "star" | "unstar" | "trash" | "restore" | "delete"
        ) {
            return Err(AppError::BadRequest(
                "Invalid batch action; expected move, star, unstar, trash, restore, or delete"
                    .to_string(),
            ));
        }

        let mut seen = HashSet::new();
        let ids: Vec<String> = body
            .ids
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && seen.insert(s.clone()))
            .take(200)
            .collect();
        if ids.is_empty() {
            return Err(AppError::BadRequest("ids array is required".to_string()));
        }

        let placeholders = vec!["?"; ids.len()].join(",");
        let mut select_binds = Vec::with_capacity(1 + ids.len());
        select_binds.push(d1_str(&user.uid));
        for id in &ids {
            select_binds.push(d1_str(id));
        }

        let owned_rows = db
            .prepare(format!(
                "SELECT id, user_id, file_key FROM storage_files WHERE user_id = ? AND id IN ({placeholders})"
            ))
            .bind(&select_binds)?
            .all()
            .await?
            .results::<StorageFileKeyOwnerRow>()?;

        if owned_rows.is_empty() {
            let quota = compute_storage_quota(env, &db, has_r2, &user).await?;
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "affected": 0, "quota": quota }),
                200,
            )?));
        }

        let owned_ids: Vec<String> = owned_rows.iter().map(|r| r.id.clone()).collect();
        let owned_ph = vec!["?"; owned_ids.len()].join(",");
        let now = now_ms();

        if action == "delete" {
            for row in &owned_rows {
                delete_blob_object(env, &db, &row.file_key).await?;
            }
            let mut del_binds = Vec::with_capacity(1 + owned_ids.len());
            del_binds.push(d1_str(&user.uid));
            for id in &owned_ids {
                del_binds.push(d1_str(id));
            }
            db.prepare(format!(
                "DELETE FROM storage_files WHERE user_id = ? AND id IN ({owned_ph})"
            ))
            .bind(&del_binds)?
            .run()
            .await?;
        } else {
            let mut binds: Vec<wasm_bindgen::JsValue> = Vec::new();
            let sql = match action.as_str() {
                "move" => {
                    let target_folder = body
                        .folder_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && *s != "root" && *s != "null");
                    binds.push(d1_opt_str(target_folder));
                    binds.push(d1_i64(now));
                    binds.push(d1_str(&user.uid));
                    for id in &owned_ids {
                        binds.push(d1_str(id));
                    }
                    format!(
                        "UPDATE storage_files SET folder_id = ?, updated_at = ? WHERE user_id = ? AND id IN ({owned_ph})"
                    )
                }
                "star" | "unstar" => {
                    binds.push(d1_bool(action == "star"));
                    binds.push(d1_i64(now));
                    binds.push(d1_str(&user.uid));
                    for id in &owned_ids {
                        binds.push(d1_str(id));
                    }
                    format!(
                        "UPDATE storage_files SET is_starred = ?, updated_at = ? WHERE user_id = ? AND id IN ({owned_ph})"
                    )
                }
                "trash" => {
                    binds.push(d1_i64(now));
                    binds.push(d1_i64(now));
                    binds.push(d1_str(&user.uid));
                    for id in &owned_ids {
                        binds.push(d1_str(id));
                    }
                    format!(
                        "UPDATE storage_files SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE user_id = ? AND id IN ({owned_ph})"
                    )
                }
                _ => {
                    binds.push(d1_i64(now));
                    binds.push(d1_str(&user.uid));
                    for id in &owned_ids {
                        binds.push(d1_str(id));
                    }
                    format!(
                        "UPDATE storage_files SET is_deleted = 0, deleted_at = NULL, updated_at = ? WHERE user_id = ? AND id IN ({owned_ph})"
                    )
                }
            };
            db.prepare(sql).bind(&binds)?.run().await?;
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
            if existing.user_id != user.uid && user.role != "admin" {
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
                let next_file_name = body
                    .get("fileName")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&existing.file_name)
                    .to_string();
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
            let user = authenticate(req, env, true, true, false).await?;
            check_windows_sync(req, &user)?;

            let file_row = db
                .prepare("SELECT * FROM storage_files WHERE file_key = ? LIMIT 1")
                .bind(&[d1_str(&key)])?
                .first::<StorageFileRow>(None)
                .await?;

            if user.role != "admin" {
                let mut allowed = match file_row {
                    Some(ref r) => r.user_id == user.uid && user.permissions.storage,
                    None => {
                        key.starts_with(&format!("{}/", user.uid)) && user.permissions.storage
                    }
                };

                if !allowed && user.permissions.chat {
                    let chat_atts = db
                        .prepare("SELECT room_id FROM chat_attachments WHERE r2_key = ?")
                        .bind(&[d1_str(&key)])?
                        .all()
                        .await?
                        .results::<ChatAttachmentRoomRow>()?;

                    for att in chat_atts {
                        if att.room_id == "global" {
                            allowed = true;
                            break;
                        }
                        let is_member = db
                            .prepare(
                                "SELECT room_id FROM chat_members WHERE room_id = ? AND user_id = ? LIMIT 1",
                            )
                            .bind(&[d1_str(&att.room_id), d1_str(&user.uid)])?
                            .first::<RoomMemberCheckRow>(None)
                            .await?
                            .is_some();
                        if is_member {
                            allowed = true;
                            break;
                        }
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

                let disposition = if is_inline_mime(&meta_mime) {
                    "inline"
                } else {
                    "attachment"
                };
                let headers = Headers::new();
                apply_cors(&headers)?;
                headers.set("Content-Type", &meta_mime)?;
                if total_size > 0 {
                    headers.set("Content-Length", &total_size.to_string())?;
                }
                headers.set(
                    "Content-Disposition",
                    &format!(r#"{disposition}; filename="{}""#, meta_name.replace('"', "")),
                )?;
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
                let disposition = if is_inline_mime(&mime_type) {
                    "inline"
                } else {
                    "attachment"
                };
                let size = obj.size();
                let body = obj
                    .body()
                    .ok_or_else(|| AppError::NotFound("File body missing".to_string()))?
                    .response_body()?;

                let headers = Headers::new();
                apply_cors(&headers)?;
                headers.set("Content-Type", &mime_type)?;
                headers.set("Content-Length", &size.to_string())?;
                headers.set(
                    "Content-Disposition",
                    &format!(r#"{disposition}; filename="{}""#, file_name.replace('"', "")),
                )?;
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

            let disposition = if is_inline_mime(&meta.mime_type) {
                "inline"
            } else {
                "attachment"
            };
            let headers = Headers::new();
            apply_cors(&headers)?;
            headers.set("Content-Type", &meta.mime_type)?;
            headers.set("Content-Length", &combined.len().to_string())?;
            headers.set(
                "Content-Disposition",
                &format!(
                    r#"{disposition}; filename="{}""#,
                    meta.original_name.replace('"', "")
                ),
            )?;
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
            if !is_owner && user.role != "admin" {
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
}
