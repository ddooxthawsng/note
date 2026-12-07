use serde::Deserialize;
use serde_json::Value;
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    build_storage_quota_dto, map_folder_row, map_note_row, map_task_row, normalize_email,
    resolve_access_role, safe_json_parse, AccessRole, FolderDto, FolderRow, NoteDto, NoteRow,
    QuotaStatsRow, TaskDto, TaskRow,
};
use crate::error::AppError;
use crate::http::{d1_str, json_response};
use crate::notes::NOTE_LIST_COLUMNS;

#[derive(Deserialize)]
struct ConfigDataJsonRow {
    #[serde(default)]
    data_json: Option<String>,
}

pub async fn handle_bootstrap_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    if pathname != "/api/bootstrap" || req.method() != Method::Get {
        return Ok(None);
    }

    let user = authenticate(req, env, false, true, false).await?;
    let email_like = format!("%{}%", normalize_email(Some(&user.email)));
    let db = env.d1("DB")?;

    let notes_sql = format!(
        "SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND (user_id = ? OR LOWER(shared_with_json) LIKE ?) ORDER BY updated_at DESC"
    );

    let results = db
        .batch(vec![
            db.prepare(notes_sql)
                .bind(&[d1_str(&user.uid), d1_str(&email_like)])?,
            db.prepare(
                "SELECT * FROM folders WHERE user_id = ? OR LOWER(shared_with_json) LIKE ? ORDER BY COALESCE(sort_order, created_at) ASC",
            )
            .bind(&[d1_str(&user.uid), d1_str(&email_like)])?,
            db.prepare("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
                .bind(&[d1_str(&user.uid)])?,
            db.prepare("SELECT data_json FROM app_config WHERE doc_id = 'gemini' LIMIT 1"),
            db.prepare(
                "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count FROM storage_files",
            ),
            db.prepare(
                "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count
                 FROM file_blobs fb
                 WHERE NOT EXISTS (SELECT 1 FROM storage_files sf WHERE sf.file_key = fb.key)",
            ),
            db.prepare(
                "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count
                 FROM storage_files WHERE user_id = ? AND is_deleted = 0",
            )
            .bind(&[d1_str(&user.uid)])?,
            db.prepare(
                "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count
                 FROM file_blobs fb
                 WHERE uploaded_by = ? AND NOT EXISTS (SELECT 1 FROM storage_files sf WHERE sf.file_key = fb.key)",
            )
            .bind(&[d1_str(&user.uid)])?,
        ])
        .await?;

    let can_notes = user.role == "admin" || user.permissions.notes;

    let notes: Vec<NoteDto> = if can_notes {
        results[0]
            .results::<NoteRow>()?
            .into_iter()
            .map(map_note_row)
            .filter(|n| {
                resolve_access_role(
                    &n.user_id,
                    &n.shared_with,
                    &n.shared_permissions,
                    Some(&user.uid),
                    Some(&user.email),
                ) != AccessRole::None
            })
            .collect()
    } else {
        Vec::new()
    };

    let folders: Vec<FolderDto> = if can_notes {
        results[1]
            .results::<FolderRow>()?
            .into_iter()
            .map(map_folder_row)
            .filter(|f| {
                resolve_access_role(
                    &f.user_id,
                    &f.shared_with,
                    &f.shared_permissions,
                    Some(&user.uid),
                    Some(&user.email),
                ) != AccessRole::None
            })
            .collect()
    } else {
        Vec::new()
    };

    let tasks: Vec<TaskDto> = if can_notes {
        results[2]
            .results::<TaskRow>()?
            .into_iter()
            .map(map_task_row)
            .collect()
    } else {
        Vec::new()
    };

    let config_row = results[3].results::<ConfigDataJsonRow>()?.into_iter().next();
    let config_data = safe_json_parse::<Value>(
        config_row.as_ref().and_then(|r| r.data_json.as_deref()),
        Value::Object(Default::default()),
    );
    let gemini_api_key = config_data
        .get("apiKey")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            config_data
                .get("geminiApiKey")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
        })
        .map(|s| s.to_string());

    let sf_stats = results[4].results::<QuotaStatsRow>()?.into_iter().next();
    let orphan_stats = results[5].results::<QuotaStatsRow>()?.into_iter().next();
    let user_sf_stats = results[6].results::<QuotaStatsRow>()?.into_iter().next();
    let user_orphan_stats = results[7].results::<QuotaStatsRow>()?.into_iter().next();
    let used_bytes = sf_stats.as_ref().and_then(|s| s.used_bytes).unwrap_or(0)
        + orphan_stats.as_ref().and_then(|s| s.used_bytes).unwrap_or(0);
    let file_count = sf_stats.as_ref().and_then(|s| s.file_count).unwrap_or(0)
        + orphan_stats.as_ref().and_then(|s| s.file_count).unwrap_or(0);
    let user_used_bytes = user_sf_stats.as_ref().and_then(|s| s.used_bytes).unwrap_or(0)
        + user_orphan_stats
            .as_ref()
            .and_then(|s| s.used_bytes)
            .unwrap_or(0);
    let user_file_count = user_sf_stats.as_ref().and_then(|s| s.file_count).unwrap_or(0)
        + user_orphan_stats
            .as_ref()
            .and_then(|s| s.file_count)
            .unwrap_or(0);

    let has_r2 = env.bucket("FILES_BUCKET").is_ok();
    let storage_quota = build_storage_quota_dto(
        used_bytes,
        file_count,
        user_used_bytes,
        user_file_count,
        has_r2,
        crate::domain::DEFAULT_TELEGRAM_THRESHOLD_BYTES,
        crate::telegram::is_telegram_configured(env).await,
        &user,
    );

    Ok(Some(json_response(
        &serde_json::json!({
            "user": user,
            "notes": notes,
            "folders": folders,
            "tasks": tasks,
            "geminiApiKey": gemini_api_key,
            "storageQuota": storage_quota,
        }),
        200,
    )?))
}
