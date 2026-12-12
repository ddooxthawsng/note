use serde::Deserialize;
use serde_json::{Map, Value};
use worker::{D1PreparedStatement, Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, map_folder_row, normalize_email, normalize_share_payload,
    require_feature_permission, resolve_access_role, AccessRole, FeaturePermission, FolderDto,
    FolderRow,
};
use crate::error::AppError;
use crate::http::{
    d1_i64, d1_opt_f64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms,
    read_json_body,
};

#[derive(Deserialize)]
struct FolderParentRow {
    id: String,
    #[serde(default)]
    parent_id: Option<String>,
}

pub const FOLDERS_ACCESSIBLE_SQL: &str = "SELECT * FROM (
    SELECT * FROM folders WHERE user_id = ?
    UNION
    SELECT * FROM folders WHERE shared_with_json IS NOT NULL AND shared_with_json != '[]' AND LOWER(shared_with_json) LIKE ?
) ORDER BY COALESCE(sort_order, created_at) ASC";

pub async fn handle_folders_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/folders" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let email_like = format!("%{}%", normalize_email(Some(&user.email)));
        let db = env.d1("DB")?;
        let res = db
            .prepare(FOLDERS_ACCESSIBLE_SQL)
            .bind(&[d1_str(&user.uid), d1_str(&email_like)])?
            .all()
            .await?;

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

        return Ok(Some(json_response(
            &serde_json::json!({ "folders": folders }),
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
        let owner_email = body
            .get("ownerEmail")
            .and_then(|v| v.as_str())
            .map(|s| normalize_email(Some(s)))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| user.email.clone());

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

        let created = db
            .prepare("SELECT * FROM folders WHERE id = ?")
            .bind(&[d1_str(&id)])?
            .first::<FolderRow>(None)
            .await?
            .map(map_folder_row);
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
            let updated = db
                .prepare("SELECT * FROM folders WHERE id = ?")
                .bind(&[d1_str(&folder_id)])?
                .first::<FolderRow>(None)
                .await?
                .map(map_folder_row);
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
                .prepare("SELECT id, parent_id FROM folders WHERE user_id = ?")
                .bind(&[d1_str(&user.uid)])?
                .all()
                .await?
                .results::<FolderParentRow>()?;
            let pairs: Vec<(String, Option<String>)> = all_rows
                .into_iter()
                .map(|r| (r.id, r.parent_id))
                .collect();
            let target_folder_ids = crate::domain::collect_descendant_folder_ids(
                std::slice::from_ref(&folder_id),
                &pairs,
            );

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
