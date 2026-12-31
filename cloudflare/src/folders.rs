use std::collections::{BTreeSet, HashSet};

use serde::Deserialize;
use serde_json::{Map, Value};
use worker::{D1PreparedStatement, Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, map_folder_row, normalize_email, normalize_share_payload,
    require_feature_permission, resolve_access_role, safe_json_parse, AccessRole,
    FeaturePermission, FolderDto, FolderRow,
};
use crate::error::AppError;
use crate::events::{diff_collaborator_emails, notify_users_by_emails};
use crate::http::{
    d1_i64, d1_opt_f64, d1_opt_str, d1_str, decode_uri_component, etag_json_response,
    json_response, now_ms, read_json_body,
};

pub fn build_folders_etag_seed(folders: &[FolderDto]) -> String {
    let mut out = String::with_capacity(folders.len() * 64);
    for f in folders {
        if !out.is_empty() {
            out.push('\n');
        }
        use std::fmt::Write;
        let _ = write!(
            out,
            "{}|{}|{}|{}|{}|",
            f.id,
            f.owner_email.as_deref().unwrap_or(""),
            f.name,
            f.parent_id.as_deref().unwrap_or(""),
            f.order.map(|o| o.to_string()).unwrap_or_default(),
        );
        for (i, email) in f.shared_with.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(email);
        }
        out.push('|');
        for (i, (k, v)) in f.shared_permissions.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            let _ = write!(out, "{k}={v}");
        }
    }
    out
}

#[derive(Deserialize)]
struct FolderParentRow {
    id: String,
    #[serde(default)]
    parent_id: Option<String>,
    #[serde(default)]
    shared_with_json: Option<String>,
}

pub const FOLDERS_ACCESSIBLE_SQL: &str = "SELECT * FROM (
    SELECT * FROM folders WHERE user_id = ?
    UNION ALL
    SELECT * FROM folders WHERE user_id != ? AND id IN (SELECT folder_id FROM folder_shares WHERE email = ?)
) ORDER BY COALESCE(sort_order, created_at) ASC";

pub const FOLDERS_ACCESSIBLE_LEGACY_SQL: &str = "SELECT * FROM (
    SELECT * FROM folders WHERE user_id = ?
    UNION ALL
    SELECT * FROM folders WHERE user_id != ? AND shared_with_json IS NOT NULL AND shared_with_json != '[]' AND LOWER(shared_with_json) LIKE ? ESCAPE '\\'
) ORDER BY COALESCE(sort_order, created_at) ASC";

async fn sync_folder_shares(
    db: &worker::D1Database,
    folder_id: &str,
    shared_with: &[String],
    shared_permissions: &std::collections::BTreeMap<String, String>,
    now: i64,
) {
    let mut stmts = Vec::with_capacity(1 + shared_with.len());
    if let Ok(del) = db
        .prepare("DELETE FROM folder_shares WHERE folder_id = ?")
        .bind(&[d1_str(folder_id)])
    {
        stmts.push(del);
    }
    for raw_email in shared_with {
        let email = normalize_email(Some(raw_email));
        if email.is_empty() {
            continue;
        }
        let perm = shared_permissions
            .get(&email)
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "view".to_string());
        if let Ok(ins) = db
            .prepare(
                "INSERT OR REPLACE INTO folder_shares (folder_id, email, permission, created_at) VALUES (?, ?, ?, ?)",
            )
            .bind(&[d1_str(folder_id), d1_str(&email), d1_str(&perm), d1_i64(now)])
        {
            stmts.push(ins);
        }
    }
    // Ignore pre-migration "no such table" errors during rolling deploys
    let _ = db.batch(stmts).await;
}

async fn sync_folder_notes_shares(
    db: &worker::D1Database,
    folder_id: &str,
    owner_uid: &str,
    shared_with: &[String],
    shared_permissions: &std::collections::BTreeMap<String, String>,
    now: i64,
) {
    #[derive(Deserialize)]
    struct NoteIdRow {
        id: String,
    }
    let Ok(res) = db
        .prepare("SELECT id FROM notes WHERE folder_id = ? AND user_id = ?")
        .bind(&[d1_str(folder_id), d1_str(owner_uid)])
    else {
        return;
    };
    let Ok(all) = res.all().await else {
        return;
    };
    let Ok(rows) = all.results::<NoteIdRow>() else {
        return;
    };
    for row in rows {
        crate::notes::sync_note_shares(db, &row.id, shared_with, shared_permissions, now).await;
    }
}

async fn delete_folder_shares_batch(db: &worker::D1Database, folder_ids: &[String]) {
    if folder_ids.is_empty() {
        return;
    }
    let mut stmts = Vec::with_capacity(folder_ids.len());
    for fid in folder_ids {
        if let Ok(stmt) = db
            .prepare("DELETE FROM folder_shares WHERE folder_id = ?")
            .bind(&[d1_str(fid)])
        {
            stmts.push(stmt);
        }
    }
    let _ = db.batch(stmts).await;
}

pub async fn handle_folders_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/folders" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let normalized_email = normalize_email(Some(&user.email));
        let db = env.d1("DB")?;
        let res = match db
            .prepare(FOLDERS_ACCESSIBLE_SQL)
            .bind(&[d1_str(&user.uid), d1_str(&user.uid), d1_str(&normalized_email)])?
            .all()
            .await
        {
            Ok(r) => r,
            Err(e) if crate::notes::is_missing_table_error(&e.to_string()) => {
                let email_like = format!(
                    "%{}%",
                    crate::domain::escape_sql_like(&normalized_email)
                );
                db.prepare(FOLDERS_ACCESSIBLE_LEGACY_SQL)
                    .bind(&[d1_str(&user.uid), d1_str(&user.uid), d1_str(&email_like)])?
                    .all()
                    .await?
            }
            Err(e) => return Err(e.into()),
        };

        let folders: Vec<FolderDto> = res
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

        let seed = build_folders_etag_seed(&folders);
        return Ok(Some(etag_json_response(
            req,
            &serde_json::json!({ "folders": folders }),
            &seed,
            200,
        )?));
    }

    if pathname == "/api/folders" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .unwrap_or("");
        if name.is_empty() {
            return Err(AppError::BadRequest("Folder name is required".to_string()));
        }

        let now = now_ms();
        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);
        let parent_id = body
            .get("parentId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let order = body
            .get("order")
            .and_then(|v| v.as_f64())
            .unwrap_or(now as f64);
        let owner_email = user.email.clone();

        let (shared_with, shared_permissions) = normalize_share_payload(
            body.get("sharedWith"),
            body.get("sharedPermissions"),
            Some(&owner_email),
        );

        let db = env.d1("DB")?;
        let sw_json = serde_json::to_string(&shared_with)?;
        let sp_json = serde_json::to_string(&shared_permissions)?;
        db.prepare(
            "INSERT INTO folders (id, user_id, owner_email, name, parent_id, sort_order, shared_with_json, shared_permissions_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&user.uid),
            d1_str(&owner_email),
            d1_str(name),
            d1_opt_str(parent_id.as_deref()),
            d1_opt_f64(Some(order)),
            d1_str(&sw_json),
            d1_str(&sp_json),
            d1_i64(now),
        ])?
        .run()
        .await?;

        if !shared_with.is_empty() {
            sync_folder_shares(&db, &id, &shared_with, &shared_permissions, now).await;
            notify_users_by_emails(
                env,
                &db,
                &shared_with,
                &[],
                Some(&user.uid),
                &serde_json::json!({
                    "type": "folders_changed",
                    "reason": "shared",
                    "folderId": &id,
                    "folderName": name,
                    "actorEmail": &user.email,
                    "includesNotes": true,
                }),
            )
            .await;
        }

        let created = FolderDto {
            id,
            user_id: user.uid,
            owner_email: Some(owner_email),
            name: name.to_string(),
            parent_id,
            order: Some(order),
            shared_with,
            shared_permissions,
            created_at: Some(now),
        };
        return Ok(Some(json_response(
            &serde_json::json!({ "folder": created }),
            201,
        )?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/folders/") {
        if raw_id.is_empty() || raw_id.contains('/') {
            return Ok(None);
        }
        let folder_id = decode_uri_component(raw_id);
        let db = env.d1("DB")?;

        if method == Method::Patch {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let body: Map<String, Value> = read_json_body(req).await?;

            let row = db
                .prepare("SELECT * FROM folders WHERE id = ?")
                .bind(&[d1_str(&folder_id)])?
                .first::<FolderRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Folder not found".to_string()))?;
            let existing = map_folder_row(row);

            let role = resolve_access_role(
                &existing.user_id,
                &existing.shared_with,
                &existing.shared_permissions,
                Some(&user.uid),
                Some(&user.email),
            );
            if role != AccessRole::Owner && role != AccessRole::Edit {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }
            if let Some(uid_val) = body.get("userId") {
                if uid_val.as_str() != Some(existing.user_id.as_str()) {
                    return Err(AppError::Forbidden(
                        "Cannot change folder owner userId".to_string(),
                    ));
                }
            }

            if role == AccessRole::Edit {
                if let Some(v) = body.get("parentId") {
                    let matches = match (v, existing.parent_id.as_deref()) {
                        (Value::Null, None) => true,
                        (Value::String(s), Some(ex)) => s == ex,
                        _ => false,
                    };
                    if !matches {
                        return Err(AppError::Forbidden(
                            "Collaborator cannot change parentId".to_string(),
                        ));
                    }
                }
                if let Some(v) = body.get("ownerEmail") {
                    let matches = match (v, existing.owner_email.as_deref()) {
                        (Value::Null, None) => true,
                        (Value::String(s), Some(ex)) => s == ex,
                        _ => false,
                    };
                    if !matches {
                        return Err(AppError::Forbidden(
                            "Collaborator cannot change ownerEmail".to_string(),
                        ));
                    }
                }
                if let Some(v) = body.get("sharedWith") {
                    let ex_sp = serde_json::to_value(&existing.shared_permissions)?;
                    let (next_sw, _) = normalize_share_payload(
                        Some(v),
                        Some(&ex_sp),
                        existing.owner_email.as_deref(),
                    );
                    if next_sw != existing.shared_with {
                        return Err(AppError::Forbidden(
                            "Collaborator cannot change sharedWith".to_string(),
                        ));
                    }
                }
                if let Some(v) = body.get("sharedPermissions") {
                    let ex_sw = serde_json::to_value(&existing.shared_with)?;
                    let (_, next_sp) = normalize_share_payload(
                        Some(&ex_sw),
                        Some(v),
                        existing.owner_email.as_deref(),
                    );
                    if next_sp != existing.shared_permissions {
                        return Err(AppError::Forbidden(
                            "Collaborator cannot change sharedPermissions".to_string(),
                        ));
                    }
                }
            }

            let next_name = body
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(&existing.name)
                .to_string();
            let next_parent_id = if let Some(v) = body.get("parentId") {
                v.as_str().map(|s| s.to_string())
            } else {
                existing.parent_id.clone()
            };
            let next_order = if let Some(v) = body.get("order") {
                v.as_f64()
            } else {
                existing.order
            };
            let next_owner_email = if role == AccessRole::Owner {
                if let Some(v) = body.get("ownerEmail") {
                    v.as_str()
                        .map(|s| normalize_email(Some(s)))
                        .filter(|s| !s.is_empty())
                } else {
                    existing.owner_email.clone()
                }
            } else {
                existing.owner_email.clone()
            };

            let share_updated = role == AccessRole::Owner
                && (body.contains_key("sharedWith") || body.contains_key("sharedPermissions"));
            let (next_shared_with, next_shared_permissions) = if share_updated {
                let fallback_sw = serde_json::to_value(&existing.shared_with)?;
                let fallback_sp = serde_json::to_value(&existing.shared_permissions)?;
                normalize_share_payload(
                    Some(body.get("sharedWith").unwrap_or(&fallback_sw)),
                    Some(body.get("sharedPermissions").unwrap_or(&fallback_sp)),
                    Some(next_owner_email.as_deref().unwrap_or(&user.email)),
                )
            } else {
                (
                    existing.shared_with.clone(),
                    existing.shared_permissions.clone(),
                )
            };

            let sw_json = serde_json::to_string(&next_shared_with)?;
            let sp_json = serde_json::to_string(&next_shared_permissions)?;

            let mut stmts: Vec<D1PreparedStatement> = vec![db
                .prepare(
                    "UPDATE folders SET name = ?, parent_id = ?, sort_order = ?, owner_email = ?, shared_with_json = ?, shared_permissions_json = ? WHERE id = ?",
                )
                .bind(&[
                    d1_str(&next_name),
                    d1_opt_str(next_parent_id.as_deref()),
                    d1_opt_f64(next_order),
                    d1_opt_str(next_owner_email.as_deref()),
                    d1_str(&sw_json),
                    d1_str(&sp_json),
                    d1_str(&folder_id),
                ])?];

            if share_updated {
                stmts.push(
                    db.prepare(
                        "UPDATE notes SET shared_with_json = ?, shared_permissions_json = ?, updated_at = ? WHERE folder_id = ? AND user_id = ?",
                    )
                    .bind(&[
                        d1_str(&sw_json),
                        d1_str(&sp_json),
                        d1_i64(now_ms()),
                        d1_str(&folder_id),
                        d1_str(&existing.user_id),
                    ])?,
                );
            }

            db.batch(stmts).await?;

            if share_updated {
                let share_now = now_ms();
                sync_folder_shares(&db, &folder_id, &next_shared_with, &next_shared_permissions, share_now).await;
                sync_folder_notes_shares(
                    &db,
                    &folder_id,
                    &existing.user_id,
                    &next_shared_with,
                    &next_shared_permissions,
                    share_now,
                )
                .await;
            }

            let diff = diff_collaborator_emails(
                &existing.shared_with,
                &next_shared_with,
                Some(&user.email),
            );
            if !diff.added.is_empty() {
                notify_users_by_emails(
                    env,
                    &db,
                    &diff.added,
                    &[],
                    Some(&user.uid),
                    &serde_json::json!({
                        "type": "folders_changed",
                        "reason": "shared",
                        "folderId": &existing.id,
                        "folderName": &next_name,
                        "actorEmail": &user.email,
                        "includesNotes": share_updated,
                    }),
                )
                .await;
            }
            if !diff.removed.is_empty() {
                notify_users_by_emails(
                    env,
                    &db,
                    &diff.removed,
                    &[],
                    Some(&user.uid),
                    &serde_json::json!({
                        "type": "folders_changed",
                        "reason": "unshared",
                        "folderId": &existing.id,
                        "folderName": &next_name,
                        "actorEmail": &user.email,
                        "includesNotes": share_updated,
                    }),
                )
                .await;
            }
            if !diff.kept.is_empty() || existing.user_id != user.uid {
                notify_users_by_emails(
                    env,
                    &db,
                    &diff.kept,
                    std::slice::from_ref(&existing.user_id),
                    Some(&user.uid),
                    &serde_json::json!({
                        "type": "folders_changed",
                        "reason": "updated",
                        "folderId": &existing.id,
                        "folderName": &next_name,
                        "actorEmail": &user.email,
                        "includesNotes": share_updated,
                    }),
                )
                .await;
            }

            let updated = FolderDto {
                id: existing.id,
                user_id: existing.user_id,
                owner_email: next_owner_email,
                name: next_name,
                parent_id: next_parent_id,
                order: next_order,
                shared_with: next_shared_with,
                shared_permissions: next_shared_permissions,
                created_at: existing.created_at,
            };
            return Ok(Some(json_response(
                &serde_json::json!({ "folder": updated }),
                200,
            )?));
        }

        if method == Method::Delete {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let row = db
                .prepare("SELECT * FROM folders WHERE id = ?")
                .bind(&[d1_str(&folder_id)])?
                .first::<FolderRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Folder not found".to_string()))?;
            if row.user_id != user.uid {
                return Err(AppError::Forbidden(
                    "Only the folder owner can delete it".to_string(),
                ));
            }

            let all_rows = db
                .prepare("SELECT id, parent_id, shared_with_json FROM folders WHERE user_id = ?")
                .bind(&[d1_str(&user.uid)])?
                .all()
                .await?
                .results::<FolderParentRow>()?;
            let pairs: Vec<(String, Option<String>)> = all_rows
                .iter()
                .map(|r| (r.id.clone(), r.parent_id.clone()))
                .collect();
            let target_folder_ids = crate::domain::collect_descendant_folder_ids(
                std::slice::from_ref(&folder_id),
                &pairs,
            );
            let target_set: HashSet<&str> =
                target_folder_ids.iter().map(|s| s.as_str()).collect();
            let mut affected_emails: BTreeSet<String> =
                safe_json_parse::<Vec<String>>(row.shared_with_json.as_deref(), Vec::new())
                    .into_iter()
                    .map(|e| normalize_email(Some(&e)))
                    .filter(|e| !e.is_empty())
                    .collect();
            for folder_row in &all_rows {
                if target_set.contains(folder_row.id.as_str()) {
                    for email in safe_json_parse::<Vec<String>>(
                        folder_row.shared_with_json.as_deref(),
                        Vec::new(),
                    ) {
                        let norm = normalize_email(Some(&email));
                        if !norm.is_empty() {
                            affected_emails.insert(norm);
                        }
                    }
                }
            }
            let affected_emails: Vec<String> = affected_emails.into_iter().collect();

            let now = now_ms();
            for chunk in target_folder_ids.chunks(80) {
                let ph = vec!["?"; chunk.len()].join(",");
                let mut trash_binds = Vec::with_capacity(3 + chunk.len());
                trash_binds.push(d1_i64(now));
                trash_binds.push(d1_i64(now));
                trash_binds.push(d1_str(&user.uid));
                for fid in chunk {
                    trash_binds.push(d1_str(fid));
                }

                let mut clear_binds = Vec::with_capacity(2 + chunk.len());
                clear_binds.push(d1_i64(now));
                clear_binds.push(d1_str(&user.uid));
                for fid in chunk {
                    clear_binds.push(d1_str(fid));
                }

                let mut del_binds = Vec::with_capacity(1 + chunk.len());
                del_binds.push(d1_str(&user.uid));
                for fid in chunk {
                    del_binds.push(d1_str(fid));
                }

                db.batch(vec![
                    db.prepare(format!(
                        "UPDATE notes SET is_deleted = 1, deleted_at = ?, folder_id = NULL, updated_at = ? WHERE user_id = ? AND is_deleted = 0 AND folder_id IN ({ph})"
                    ))
                    .bind(&trash_binds)?,
                    db.prepare(format!(
                        "UPDATE notes SET folder_id = NULL, updated_at = ? WHERE user_id = ? AND is_deleted = 1 AND folder_id IN ({ph})"
                    ))
                    .bind(&clear_binds)?,
                    db.prepare(format!(
                        "DELETE FROM folders WHERE user_id = ? AND id IN ({ph})"
                    ))
                    .bind(&del_binds)?,
                ])
                .await?;
                delete_folder_shares_batch(&db, chunk).await;
            }

            let folder_name = row.name.as_deref().unwrap_or("");

            if !affected_emails.is_empty() {
                notify_users_by_emails(
                    env,
                    &db,
                    &affected_emails,
                    &[],
                    Some(&user.uid),
                    &serde_json::json!({
                        "type": "folders_changed",
                        "reason": "deleted",
                        "folderId": &folder_id,
                        "folderName": folder_name,
                        "actorEmail": &user.email,
                        "includesNotes": true,
                    }),
                )
                .await;
            }

            return Ok(Some(json_response(
                &serde_json::json!({
                    "ok": true,
                    "id": folder_id,
                    "deletedFolderIds": target_folder_ids,
                }),
                200,
            )?));
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn folders_etag_seed_changes_on_metadata_updates() {
        let base = vec![FolderDto {
            id: "f-1".to_string(),
            user_id: "u-1".to_string(),
            owner_email: Some("a@example.com".to_string()),
            name: "Work".to_string(),
            parent_id: None,
            order: Some(1.0),
            shared_with: vec![],
            shared_permissions: BTreeMap::new(),
            created_at: Some(100),
        }];
        let seed_base = build_folders_etag_seed(&base);

        let mut renamed = base.clone();
        renamed[0].name = "Personal".to_string();
        assert_ne!(seed_base, build_folders_etag_seed(&renamed));

        let mut nested = base.clone();
        nested[0].parent_id = Some("f-0".to_string());
        assert_ne!(seed_base, build_folders_etag_seed(&nested));

        let mut reordered = base.clone();
        reordered[0].order = Some(2.0);
        assert_ne!(seed_base, build_folders_etag_seed(&reordered));

        let mut shared = base.clone();
        shared[0].shared_with = vec!["b@example.com".to_string()];
        shared[0]
            .shared_permissions
            .insert("b@example.com".to_string(), "view".to_string());
        let seed_shared_view = build_folders_etag_seed(&shared);
        assert_ne!(seed_base, seed_shared_view);

        let mut shared_edit = shared.clone();
        shared_edit[0]
            .shared_permissions
            .insert("b@example.com".to_string(), "edit".to_string());
        assert_ne!(seed_shared_view, build_folders_etag_seed(&shared_edit));

        let mut swapped_email = shared.clone();
        swapped_email[0].shared_with = vec!["c@example.com".to_string()];
        swapped_email[0].shared_permissions.clear();
        swapped_email[0]
            .shared_permissions
            .insert("c@example.com".to_string(), "view".to_string());
        assert_ne!(seed_shared_view, build_folders_etag_seed(&swapped_email));

        let mut owner_changed = base.clone();
        owner_changed[0].owner_email = Some("z@example.com".to_string());
        assert_ne!(seed_base, build_folders_etag_seed(&owner_changed));
    }
}
