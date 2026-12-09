use serde::Deserialize;
use serde_json::Value;
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    map_folder_row, map_note_row, map_task_row, normalize_email, resolve_access_role,
    safe_json_parse, AccessRole, FolderDto, FolderRow, NoteDto, NoteRow, TaskDto, TaskRow,
};
use crate::error::AppError;
use crate::folders::FOLDERS_ACCESSIBLE_SQL;
use crate::http::{d1_str, json_response};
use crate::notes::notes_accessible_sql;
use crate::storage::compute_storage_quota;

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

    let notes_sql = notes_accessible_sql(None);

    let results = db
        .batch(vec![
            db.prepare(notes_sql)
                .bind(&[d1_str(&user.uid), d1_str(&email_like)])?,
            db.prepare(FOLDERS_ACCESSIBLE_SQL)
                .bind(&[d1_str(&user.uid), d1_str(&email_like)])?,
            db.prepare("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
                .bind(&[d1_str(&user.uid)])?,
            db.prepare("SELECT data_json FROM app_config WHERE doc_id = 'gemini' LIMIT 1"),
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

    let has_r2 = env.bucket("FILES_BUCKET").is_ok();
    let storage_quota = compute_storage_quota(env, &db, has_r2, &user).await?;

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
