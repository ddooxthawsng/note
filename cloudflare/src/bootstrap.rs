use serde_json::Value;
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    escape_sql_like, map_folder_row, map_note_row, map_task_row, normalize_email,
    resolve_access_role, AccessRole, FolderDto, FolderRow, NoteDto, NoteRow, TaskDto, TaskRow,
};
use crate::error::AppError;
use crate::folders::{build_folders_etag_seed, FOLDERS_ACCESSIBLE_LEGACY_SQL, FOLDERS_ACCESSIBLE_SQL};
use crate::http::{d1_str, etag_json_response};
use crate::notes::{
    build_notes_etag_seed, is_missing_table_error, notes_accessible_legacy_sql,
    notes_accessible_sql,
};

pub async fn handle_bootstrap_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    if pathname != "/api/bootstrap" || req.method() != Method::Get {
        return Ok(None);
    }

    let user = authenticate(req, env, false, true, false).await?;
    let can_notes = user.role == "admin" || user.permissions.notes;

    let (notes, folders, tasks): (Vec<NoteDto>, Vec<FolderDto>, Vec<TaskDto>) = if can_notes {
        let normalized_email = normalize_email(Some(&user.email));
        let db = env.d1("DB")?;
        let notes_sql = notes_accessible_sql(None);

        let results = match db
            .batch(vec![
                db.prepare(notes_sql).bind(&[
                    d1_str(&user.uid),
                    d1_str(&user.uid),
                    d1_str(&normalized_email),
                ])?,
                db.prepare(FOLDERS_ACCESSIBLE_SQL).bind(&[
                    d1_str(&user.uid),
                    d1_str(&user.uid),
                    d1_str(&normalized_email),
                ])?,
                db.prepare("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
                    .bind(&[d1_str(&user.uid)])?,
            ])
            .await
        {
            Ok(r) => r,
            Err(e) if is_missing_table_error(&e.to_string()) => {
                let email_like = format!("%{}%", escape_sql_like(&normalized_email));
                let legacy_notes_sql = notes_accessible_legacy_sql(None);
                db.batch(vec![
                    db.prepare(legacy_notes_sql).bind(&[
                        d1_str(&user.uid),
                        d1_str(&user.uid),
                        d1_str(&email_like),
                    ])?,
                    db.prepare(FOLDERS_ACCESSIBLE_LEGACY_SQL).bind(&[
                        d1_str(&user.uid),
                        d1_str(&user.uid),
                        d1_str(&email_like),
                    ])?,
                    db.prepare("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
                        .bind(&[d1_str(&user.uid)])?,
                ])
                .await?
            }
            Err(e) => return Err(e.into()),
        };

        let notes = results[0]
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
            .collect();

        let folders = results[1]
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
            .collect();

        let tasks = results[2]
            .results::<TaskRow>()?
            .into_iter()
            .map(map_task_row)
            .collect();

        (notes, folders, tasks)
    } else {
        (Vec::new(), Vec::new(), Vec::new())
    };

    let tasks_seed: String = tasks
        .iter()
        .map(|t| format!("{}:{}", t.id, t.updated_at.unwrap_or(0)))
        .collect::<Vec<_>>()
        .join(",");
    let etag_seed = format!(
        "u:{}|{}|{}|{}|{}|{}|n:{}|f:{}|t:{}",
        user.uid,
        user.updated_at,
        user.preferences_updated_at,
        user.token_version,
        user.role,
        user.status,
        build_notes_etag_seed(&notes),
        build_folders_etag_seed(&folders),
        tasks_seed
    );

    Ok(Some(etag_json_response(
        req,
        &serde_json::json!({
            "user": user,
            "notes": notes,
            "folders": folders,
            "tasks": tasks,
            "geminiApiKey": Value::Null,
            "storageQuota": Value::Null,
        }),
        &etag_seed,
        200,
    )?))
}
