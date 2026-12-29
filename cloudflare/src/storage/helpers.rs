use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};
use worker::{D1Database, D1PreparedStatement, Env, FormEntry, Headers, HttpMetadata};

use crate::compress::{compress_image_bytes, extension_for_mime};
use crate::domain::{
    build_storage_quota_dto, generate_id, map_storage_file_row, safe_json_parse, sanitize_filename,
    AppConfigRow, AuthUser, StorageFileDto, StorageFileRow, StorageQuotaDto, D1_CHUNK_BYTES,
    DEFAULT_TELEGRAM_THRESHOLD_BYTES, MAX_D1_FALLBACK_BYTES, MAX_R2_UPLOAD_BYTES,
    QUOTA_BLOCK_PERCENT, TELEGRAM_CHUNK_BYTES,
};
use crate::error::AppError;
use crate::http::{apply_cors, d1_i64, d1_opt_i64, d1_opt_str, d1_str, now_ms};

pub(super) const AUTO_COMPRESS_MAX_BYTES: usize = 2_500_000;
pub(super) const QUOTA_CACHE_TTL_MS: i64 = 300_000;
pub(super) const D1_IN_CHUNK: usize = 80;
pub(super) const MAX_TG_DELETE_PER_REQUEST: usize = 20;

pub(super) fn build_in_placeholders(len: usize) -> String {
    vec!["?"; len].join(",")
}

pub(super) fn dedup_trim_ids(ids: Vec<String>, max_len: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    ids.into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && seen.insert(s.clone()))
        .take(max_len)
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct CachedQuotaStats {
    pub(super) used_bytes: i64,
    pub(super) file_count: i64,
    pub(super) user_used_bytes: i64,
    pub(super) user_file_count: i64,
    pub(super) threshold_bytes: i64,
    pub(super) tg_configured: bool,
    pub(super) exp: i64,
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

pub(super) fn get_cached_quota_stats(uid: &str, current_ms: i64) -> Option<CachedQuotaStats> {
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

pub(super) fn put_cached_quota_stats(uid: &str, stats: CachedQuotaStats) {
    QUOTA_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        if map.len() > 256 {
            map.clear();
        }
        map.insert(uid.to_string(), stats);
    });
}

pub(super) fn decode_key_from_path(raw_path: &str) -> String {
    raw_path
        .split('/')
        .map(crate::http::decode_uri_component)
        .collect::<Vec<_>>()
        .join("/")
}

#[derive(Deserialize)]
struct BlobOwnerOnlyRow {
    user_id: String,
}

#[derive(Deserialize)]
struct FileOwnerOnlyRow {
    user_id: String,
}

pub async fn verify_file_key_ownership(
    db: &D1Database,
    uid: &str,
    is_admin: bool,
    file_key: &str,
) -> Result<(), AppError> {
    let trimmed = file_key.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest("Invalid file key".to_string()));
    }
    if is_admin {
        return Ok(());
    }
    if let Ok(Some(row)) = db
        .prepare("SELECT user_id FROM storage_files WHERE file_key = ? LIMIT 1")
        .bind(&[d1_str(trimmed)])?
        .first::<FileOwnerOnlyRow>(None)
        .await
    {
        if row.user_id == uid {
            return Ok(());
        }
        return Err(AppError::Forbidden("Forbidden".to_string()));
    }
    if let Ok(Some(row)) = db
        .prepare("SELECT uploaded_by AS user_id FROM file_blobs WHERE key = ? LIMIT 1")
        .bind(&[d1_str(trimmed)])?
        .first::<BlobOwnerOnlyRow>(None)
        .await
    {
        if row.user_id == uid {
            return Ok(());
        }
        return Err(AppError::Forbidden("Forbidden".to_string()));
    }
    Err(AppError::Forbidden("Forbidden".to_string()))
}

pub fn is_inline_mime(mime_type: &str) -> bool {
    let base = mime_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(
        base.as_str(),
        "image/png"
            | "image/jpeg"
            | "image/jpg"
            | "image/gif"
            | "image/webp"
            | "image/avif"
            | "image/bmp"
            | "application/pdf"
    )
}

pub fn sanitize_header_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| !c.is_control() && *c != '"' && *c != '\\' && *c != ';')
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "download".to_string()
    } else {
        trimmed.to_string()
    }
}

pub(super) fn apply_file_response_headers(
    headers: &Headers,
    mime_type: &str,
    filename: &str,
    inline: bool,
) -> Result<(), AppError> {
    let safe_name = sanitize_header_filename(filename);
    let disposition = if inline && is_inline_mime(mime_type) {
        "inline"
    } else {
        "attachment"
    };
    headers.set("Content-Type", mime_type)?;
    headers.set(
        "Content-Disposition",
        &format!(r#"{disposition}; filename="{safe_name}""#),
    )?;
    headers.set("X-Content-Type-Options", "nosniff")?;
    headers.set("Referrer-Policy", "no-referrer")?;
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox")?;
    let _ = apply_cors(headers);
    Ok(())
}

pub(super) fn replace_extension(filename: &str, new_ext: &str) -> String {
    if let Some((stem, _)) = filename.rsplit_once('.') {
        if !stem.is_empty() {
            return format!("{stem}.{new_ext}");
        }
    }
    format!("{filename}.{new_ext}")
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StorageCompressConfig {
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

pub(super) fn resolve_telegram_threshold_bytes(cfg: &StorageCompressConfig) -> i64 {
    let mb = cfg.telegram_threshold_mb.unwrap_or(5).clamp(1, 25) as i64;
    if mb == 5 {
        DEFAULT_TELEGRAM_THRESHOLD_BYTES
    } else {
        mb * 1024 * 1024
    }
}

pub(super) async fn load_storage_compress_config(db: &D1Database) -> StorageCompressConfig {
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

pub(super) struct CombinedQuotaRow {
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
pub(super) struct TgChunkDeleteRow {
    pub(super) telegram_message_id: i64,
}

pub(super) async fn delete_blob_objects_bulk(
    env: &Env,
    db: &D1Database,
    keys: &[&str],
) -> Result<(), AppError> {
    let mut seen = HashSet::new();
    let unique_keys: Vec<&str> = keys
        .iter()
        .map(|k| k.trim())
        .filter(|k| !k.is_empty() && seen.insert(*k))
        .collect();
    if unique_keys.is_empty() {
        return Ok(());
    }

    if crate::telegram::is_telegram_configured(env).await {
        let mut tg_msg_ids: Vec<i64> = Vec::new();
        for chunk in unique_keys.chunks(D1_IN_CHUNK) {
            if tg_msg_ids.len() >= MAX_TG_DELETE_PER_REQUEST {
                break;
            }
            let ph = build_in_placeholders(chunk.len());
            let binds: Vec<_> = chunk.iter().map(|k| d1_str(k)).collect();
            if let Ok(stmt) = db
                .prepare(format!(
                    "SELECT telegram_message_id FROM file_chunks WHERE file_key IN ({ph})"
                ))
                .bind(&binds)
            {
                if let Ok(tg_res) = stmt.all().await {
                    if let Ok(rows) = tg_res.results::<TgChunkDeleteRow>() {
                        for r in rows {
                            tg_msg_ids.push(r.telegram_message_id);
                            if tg_msg_ids.len() >= MAX_TG_DELETE_PER_REQUEST {
                                break;
                            }
                        }
                    }
                }
            }
        }
        for mid in tg_msg_ids {
            crate::telegram::delete_message_best_effort(env, mid).await;
        }
    }

    if let Ok(bucket) = env.bucket("FILES_BUCKET") {
        for key in &unique_keys {
            let _ = bucket.delete(*key).await;
        }
    }

    for chunk in unique_keys.chunks(D1_IN_CHUNK) {
        let ph = build_in_placeholders(chunk.len());
        let binds: Vec<_> = chunk.iter().map(|k| d1_str(k)).collect();
        if let Ok(stmt) = db
            .prepare(format!(
                "DELETE FROM file_chunks WHERE file_key IN ({ph})"
            ))
            .bind(&binds)
        {
            let _ = stmt.run().await;
        }
        db.batch(vec![
            db.prepare(format!(
                "DELETE FROM file_blob_chunks WHERE file_key IN ({ph})"
            ))
            .bind(&binds)?,
            db.prepare(format!("DELETE FROM file_blobs WHERE key IN ({ph})"))
                .bind(&binds)?,
        ])
        .await?;
    }

    Ok(())
}

pub(super) async fn delete_blob_object(env: &Env, db: &D1Database, key: &str) -> Result<(), AppError> {
    delete_blob_objects_bulk(env, db, &[key]).await
}


pub(super) async fn store_uploaded_file(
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
