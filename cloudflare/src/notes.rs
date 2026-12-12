use std::collections::HashSet;

use serde::Deserialize;
use serde_json::{Map, Value};
use worker::{D1PreparedStatement, Env, Headers, Method, Request, RequestInit, Response};

use crate::auth::{authenticate, try_authenticate};
use crate::domain::{
    count_words, generate_id, js_truthy, map_note_row, normalize_email, normalize_share_payload,
    require_feature_permission, resolve_access_role, safe_json_parse,
    should_skip_stale_collab_snapshot, validate_note_update_acl, AccessRole, FeaturePermission,
    NoteDto, NoteHistoryEntry, NoteRow,
};
use crate::error::AppError;
use crate::http::{
    d1_bool, d1_i64, d1_opt_f64, d1_opt_i64, d1_opt_str, d1_str, decode_uri_component,
    etag_json_response, json_response, now_ms, read_json_body,
};

const MAX_HISTORY: usize = 30;

pub const NOTE_LIST_COLUMNS: &str = "
  id, user_id, title, content, folder_id, tags_json, is_pinned, is_favorite,
  type, word_count, color, is_deleted, is_shared, shared_with_json,
  shared_permissions_json, last_edited_by, sort_order, '[]' AS history_json,
  attachments_json, COALESCE(collab_seq, 0) AS collab_seq, created_at, updated_at, deleted_at
";

async fn notify_note_room(env: &Env, note_id: &str, path: &str, payload: &Value) {
    let Ok(ns) = env.durable_object("NOTE_ROOM") else {
        return;
    };
    let Ok(stub) = ns.get_by_name(note_id) else {
        return;
    };
    let headers = Headers::new();
    let _ = headers.set("Content-Type", "application/json");
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_headers(headers);
    init.with_body(Some(payload.to_string().into()));
    let url = format!("https://do{path}");
    if let Ok(req) = Request::new_with_init(&url, &init) {
        let _ = stub.fetch_with_request(req).await;
    }
}

pub fn notes_accessible_sql(limit: Option<usize>) -> String {
    let limit_clause = limit.map(|n| format!(" LIMIT {n}")).unwrap_or_default();
    format!(
        "SELECT * FROM (
            SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND user_id = ?
            UNION
            SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND shared_with_json IS NOT NULL AND shared_with_json != '[]' AND LOWER(shared_with_json) LIKE ?
        ) ORDER BY updated_at DESC{limit_clause}"
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReorderBody {
    #[serde(default)]
    positions: Vec<ReorderPos>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReorderPos {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    order: Option<f64>,
    #[serde(default)]
    is_pinned: Option<bool>,
}

#[derive(Deserialize)]
struct FileKeyOnlyRow {
    #[serde(default)]
    file_key: Option<String>,
}

pub async fn handle_notes_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/notes" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let url = req.url()?;
        let deleted_param = url
            .query_pairs()
            .any(|(k, v)| k == "deleted" && v == "true");
        let db = env.d1("DB")?;

        if deleted_param {
            let sql = format!(
                "SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE user_id = ? AND is_deleted = 1 ORDER BY COALESCE(deleted_at, updated_at) DESC"
            );
            let res = db.prepare(sql).bind(&[d1_str(&user.uid)])?.all().await?;
            let notes: Vec<NoteDto> = res
                .results::<NoteRow>()?
                .into_iter()
                .map(map_note_row)
                .collect();
            let seed = serde_json::to_string(&notes)?;
            return Ok(Some(etag_json_response(
                req,
                &serde_json::json!({ "notes": notes }),
                &seed,
                200,
            )?));
        }

        let email_like = format!("%{}%", normalize_email(Some(&user.email)));
        let sql = notes_accessible_sql(None);
        let res = db
            .prepare(sql)
            .bind(&[d1_str(&user.uid), d1_str(&email_like)])?
            .all()
            .await?;

        let notes: Vec<NoteDto> = res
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
        let seed = serde_json::to_string(&notes)?;
        return Ok(Some(etag_json_response(
            req,
            &serde_json::json!({ "notes": notes }),
            &seed,
            200,
        )?));
    }

    if pathname == "/api/notes" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let now = now_ms();
        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);

        let title = body
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled Note")
            .to_string();
        let content = body
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let folder_id = body
            .get("folderId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let tags: Vec<String> = body
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let is_pinned = body.get("isPinned").map(js_truthy).unwrap_or(false);
        let is_favorite = body.get("isFavorite").map(js_truthy).unwrap_or(false);
        let note_type = body
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("note")
            .to_string();
        let word_count = body
            .get("wordCount")
            .and_then(|v| v.as_i64())
            .unwrap_or_else(|| count_words(&content));
        let color = body
            .get("color")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let is_shared = body.get("isShared").map(js_truthy).unwrap_or(false);
        let (shared_with, shared_permissions) = normalize_share_payload(
            body.get("sharedWith"),
            body.get("sharedPermissions"),
            Some(&user.email),
        );
        let order = body
            .get("order")
            .and_then(|v| v.as_f64())
            .unwrap_or(now as f64);
        let attachments: Vec<Value> = body
            .get("attachments")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let history: Vec<NoteHistoryEntry> = body
            .get("history")
            .and_then(|v| serde_json::from_value::<Vec<NoteHistoryEntry>>(v.clone()).ok())
            .map(|mut h| {
                h.truncate(MAX_HISTORY);
                h
            })
            .unwrap_or_default();

        let tags_json = serde_json::to_string(&tags)?;
        let shared_with_json = serde_json::to_string(&shared_with)?;
        let shared_permissions_json = serde_json::to_string(&shared_permissions)?;
        let history_json = serde_json::to_string(&history)?;
        let attachments_json = serde_json::to_string(&attachments)?;

        let db = env.d1("DB")?;
        db.prepare(
            "INSERT INTO notes (
                id, user_id, title, content, folder_id, tags_json, is_pinned, is_favorite,
                type, word_count, color, is_deleted, is_shared, shared_with_json,
                shared_permissions_json, last_edited_by, sort_order, history_json, attachments_json,
                created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&user.uid),
            d1_str(&title),
            d1_str(&content),
            d1_opt_str(folder_id.as_deref()),
            d1_str(&tags_json),
            d1_bool(is_pinned),
            d1_bool(is_favorite),
            d1_str(&note_type),
            d1_i64(word_count),
            d1_opt_str(color.as_deref()),
            d1_bool(is_shared),
            d1_str(&shared_with_json),
            d1_str(&shared_permissions_json),
            d1_opt_f64(Some(order)),
            d1_str(&history_json),
            d1_str(&attachments_json),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let created_note = NoteDto {
            id,
            user_id: user.uid,
            title,
            content,
            folder_id,
            tags,
            is_pinned,
            is_favorite,
            note_type,
            word_count,
            color,
            is_deleted: false,
            is_shared,
            shared_with,
            shared_permissions,
            last_edited_by: None,
            created_at: Some(now),
            updated_at: Some(now),
            deleted_at: None,
            order: Some(order),
            history,
            attachments,
            collab_seq: 0,
        };
        return Ok(Some(json_response(
            &serde_json::json!({ "note": created_note }),
            201,
        )?));
    }

    if pathname == "/api/notes/reorder" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let body: ReorderBody = read_json_body(req)
            .await
            .unwrap_or(ReorderBody { positions: vec![] });
        if body.positions.is_empty() {
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "updated": 0 }),
                200,
            )?));
        }

        let ids: Vec<String> = body
            .positions
            .iter()
            .filter_map(|p| p.id.as_ref().filter(|s| !s.is_empty()).cloned())
            .collect();
        if ids.is_empty() {
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "updated": 0 }),
                200,
            )?));
        }

        let db = env.d1("DB")?;
        let placeholders = vec!["?"; ids.len()].join(",");
        let bind_vals: Vec<_> = ids.iter().map(|s| d1_str(s)).collect();
        let res = db
            .prepare(format!("SELECT * FROM notes WHERE id IN ({placeholders})"))
            .bind(&bind_vals)?
            .all()
            .await?;

        let mut by_id = std::collections::HashMap::new();
        for row in res.results::<NoteRow>()? {
            let note = map_note_row(row);
            by_id.insert(note.id.clone(), note);
        }

        let mut stmts: Vec<D1PreparedStatement> = Vec::new();
        for pos in &body.positions {
            let Some(ref id) = pos.id else { continue };
            let Some(note) = by_id.get(id) else { continue };
            let role = resolve_access_role(
                &note.user_id,
                &note.shared_with,
                &note.shared_permissions,
                Some(&user.uid),
                Some(&user.email),
            );
            if role != AccessRole::Owner && role != AccessRole::Edit {
                continue;
            }
            let next_order = pos.order.or(note.order);
            let next_pinned = pos.is_pinned.unwrap_or(note.is_pinned);
            stmts.push(
                db.prepare("UPDATE notes SET sort_order = ?, is_pinned = ? WHERE id = ?")
                    .bind(&[d1_opt_f64(next_order), d1_bool(next_pinned), d1_str(id)])?,
            );
        }

        let updated = stmts.len();
        if !stmts.is_empty() {
            db.batch(stmts).await?;
        }
        return Ok(Some(json_response(
            &serde_json::json!({ "ok": true, "updated": updated }),
            200,
        )?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/notes/shared/") {
        if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Get {
            let note_id = decode_uri_component(raw_id);
            let db = env.d1("DB")?;
            let sql = format!(
                "SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE id = ? AND is_shared = 1 AND is_deleted = 0"
            );
            let row = db
                .prepare(sql)
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Shared note not found".to_string()))?;
            return Ok(Some(json_response(
                &serde_json::json!({ "note": map_note_row(row) }),
                200,
            )?));
        }
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/notes/") {
        if let Some(raw_note_id) = raw_id.strip_suffix("/ws") {
            if !raw_note_id.is_empty() && !raw_note_id.contains('/') && method == Method::Get {
                let note_id = decode_uri_component(raw_note_id);
                let user = authenticate(req, env, true, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Notes)?;

                let db = env.d1("DB")?;
                let row = db
                    .prepare("SELECT * FROM notes WHERE id = ?")
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;
                let note = map_note_row(row);
                if note.is_deleted {
                    return Err(AppError::NotFound("Note has been deleted".to_string()));
                }

                let role = resolve_access_role(
                    &note.user_id,
                    &note.shared_with,
                    &note.shared_permissions,
                    Some(&user.uid),
                    Some(&user.email),
                );
                let role_str = match role {
                    AccessRole::Owner => "owner",
                    AccessRole::Edit => "edit",
                    AccessRole::View => "view",
                    AccessRole::None => {
                        if user.role == "admin" {
                            "view"
                        } else {
                            return Err(AppError::Forbidden(
                                "Forbidden: insufficient permissions for this note".to_string(),
                            ));
                        }
                    }
                };

                let is_ws = req
                    .headers()
                    .get("Upgrade")?
                    .map(|v| v.eq_ignore_ascii_case("websocket"))
                    .unwrap_or(false);
                if !is_ws {
                    return Err(AppError::UpgradeRequired(
                        "Expected WebSocket Upgrade header".to_string(),
                    ));
                }

                let ns = env.durable_object("NOTE_ROOM")?;
                let stub = ns.get_by_name(&note_id)?;
                let headers: Headers = req.headers().clone();
                headers.set("X-User-Id", &user.uid)?;
                let user_name = user
                    .display_name
                    .clone()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| {
                        user.email
                            .split('@')
                            .next()
                            .filter(|s| !s.is_empty())
                            .unwrap_or("User")
                            .to_string()
                    });
                headers.set("X-User-Name", &user_name)?;
                headers.set("X-User-Email", &user.email)?;
                headers.set("X-Note-Role", role_str)?;

                let mut init = RequestInit::new();
                init.with_method(Method::Get);
                init.with_headers(headers);
                let do_req = Request::new_with_init("https://do/ws", &init)?;
                let resp = stub.fetch_with_request(do_req).await?;
                return Ok(Some(resp));
            }
        }

        if raw_id.is_empty() || raw_id.contains('/') {
            return Ok(None);
        }
        let note_id = decode_uri_component(raw_id);
        let db = env.d1("DB")?;

        if method == Method::Get {
            let row = db
                .prepare("SELECT * FROM notes WHERE id = ?")
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;
            let note = map_note_row(row);

            let auth_user = try_authenticate(req, env, false).await;
            if note.is_shared && !note.is_deleted {
                return Ok(Some(json_response(
                    &serde_json::json!({ "note": note }),
                    200,
                )?));
            }
            let user = auth_user
                .ok_or_else(|| AppError::Unauthorized("Authentication required".to_string()))?;
            if user.status != "approved" && user.role != "admin" {
                return Err(AppError::Forbidden("Account is not approved".to_string()));
            }
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let role = resolve_access_role(
                &note.user_id,
                &note.shared_with,
                &note.shared_permissions,
                Some(&user.uid),
                Some(&user.email),
            );
            if role == AccessRole::None && user.role != "admin" {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }
            return Ok(Some(json_response(
                &serde_json::json!({ "note": note }),
                200,
            )?));
        }

        if method == Method::Patch {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let body: Map<String, Value> = read_json_body(req).await?;

            let row = db
                .prepare("SELECT * FROM notes WHERE id = ?")
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;
            let existing = map_note_row(row);

            let role = validate_note_update_acl(&existing, &body, &user.uid, &user.email)
                .map_err(AppError::Forbidden)?;

            let incoming_collab_seq = body.get("collabSeq").and_then(|v| v.as_i64());
            let skip_stale_content =
                should_skip_stale_collab_snapshot(existing.collab_seq, incoming_collab_seq);
            let next_collab_seq = if skip_stale_content {
                existing.collab_seq
            } else {
                existing
                    .collab_seq
                    .max(incoming_collab_seq.unwrap_or(existing.collab_seq))
            };

            let next_title = if skip_stale_content {
                existing.title.clone()
            } else {
                body.get("title")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| existing.title.clone())
            };
            let body_content_str = if skip_stale_content {
                None
            } else {
                body.get("content").and_then(|v| v.as_str())
            };
            let next_content = body_content_str
                .map(|s| s.to_string())
                .unwrap_or_else(|| existing.content.clone());
            let next_type = if skip_stale_content {
                existing.note_type.clone()
            } else {
                body.get("type")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| existing.note_type.clone())
            };
            let next_folder_id = if let Some(v) = body.get("folderId") {
                v.as_str().map(|s| s.to_string())
            } else {
                existing.folder_id.clone()
            };
            let next_tags = body
                .get("tags")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|t| t.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_else(|| existing.tags.clone());
            let next_pinned = body
                .get("isPinned")
                .map(js_truthy)
                .unwrap_or(existing.is_pinned);
            let next_favorite = body
                .get("isFavorite")
                .map(js_truthy)
                .unwrap_or(existing.is_favorite);
            let next_word_count = if skip_stale_content {
                existing.word_count
            } else if let Some(c) = body_content_str {
                count_words(c)
            } else if let Some(wc) = body.get("wordCount").and_then(|v| v.as_i64()) {
                wc
            } else {
                existing.word_count
            };
            let next_color = if let Some(v) = body.get("color") {
                v.as_str().map(|s| s.to_string())
            } else {
                existing.color.clone()
            };
            let next_is_deleted = body
                .get("isDeleted")
                .map(js_truthy)
                .unwrap_or(existing.is_deleted);
            let next_is_shared = body
                .get("isShared")
                .map(js_truthy)
                .unwrap_or(existing.is_shared);
            let next_order = if let Some(v) = body.get("order") {
                v.as_f64()
            } else {
                existing.order
            };
            let next_attachments = body
                .get("attachments")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_else(|| existing.attachments.clone());

            let next_deleted_at = if let Some(v) = body.get("deletedAt") {
                v.as_i64()
            } else if body.contains_key("isDeleted") {
                if next_is_deleted {
                    Some(now_ms())
                } else {
                    None
                }
            } else {
                existing.deleted_at
            };

            let (next_shared_with, next_shared_permissions) = if role == AccessRole::Owner
                && (body.contains_key("sharedWith") || body.contains_key("sharedPermissions"))
            {
                let fallback_sw = serde_json::to_value(&existing.shared_with)?;
                let fallback_sp = serde_json::to_value(&existing.shared_permissions)?;
                normalize_share_payload(
                    Some(body.get("sharedWith").unwrap_or(&fallback_sw)),
                    Some(body.get("sharedPermissions").unwrap_or(&fallback_sp)),
                    Some(&user.email),
                )
            } else {
                (
                    existing.shared_with.clone(),
                    existing.shared_permissions.clone(),
                )
            };

            let history_changed = !skip_stale_content
                && ((body.contains_key("title") && next_title != existing.title)
                    || (body.contains_key("content") && next_content != existing.content)
                    || (body.contains_key("type") && next_type != existing.note_type));

            let mut next_history = existing.history.clone();
            if history_changed {
                let entry = NoteHistoryEntry {
                    title: existing.title.clone(),
                    content: existing.content.clone(),
                    folder_id: existing.folder_id.clone(),
                    tags: existing.tags.clone(),
                    note_type: existing.note_type.clone(),
                    word_count: existing.word_count,
                    color: existing.color.clone(),
                    is_shared: Some(existing.is_shared),
                    updated_at: existing.updated_at,
                    saved_at: now_ms(),
                };
                next_history.insert(0, entry);
                next_history.truncate(MAX_HISTORY);
            }

            let now = now_ms();
            let next_last_edited_by = body
                .get("lastEditedBy")
                .and_then(|v| v.as_str())
                .unwrap_or(&user.email)
                .to_string();

            let tags_json = serde_json::to_string(&next_tags)?;
            let sw_json = serde_json::to_string(&next_shared_with)?;
            let sp_json = serde_json::to_string(&next_shared_permissions)?;
            let hist_json = serde_json::to_string(&next_history)?;
            let att_json = serde_json::to_string(&next_attachments)?;

            db.prepare(
                "UPDATE notes SET
                    title = ?, content = ?, folder_id = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
                    type = ?, word_count = ?, color = ?, is_deleted = ?, is_shared = ?,
                    shared_with_json = ?, shared_permissions_json = ?, last_edited_by = ?,
                    sort_order = ?, history_json = ?, attachments_json = ?, collab_seq = ?,
                    updated_at = ?, deleted_at = ?
                 WHERE id = ?",
            )
            .bind(&[
                d1_str(&next_title),
                d1_str(&next_content),
                d1_opt_str(next_folder_id.as_deref()),
                d1_str(&tags_json),
                d1_bool(next_pinned),
                d1_bool(next_favorite),
                d1_str(&next_type),
                d1_i64(next_word_count),
                d1_opt_str(next_color.as_deref()),
                d1_bool(next_is_deleted),
                d1_bool(next_is_shared),
                d1_str(&sw_json),
                d1_str(&sp_json),
                d1_str(&next_last_edited_by),
                d1_opt_f64(next_order),
                d1_str(&hist_json),
                d1_str(&att_json),
                d1_i64(next_collab_seq),
                d1_i64(now),
                d1_opt_i64(next_deleted_at),
                d1_str(&note_id),
            ])?
            .run()
            .await?;

            if next_is_deleted && !existing.is_deleted {
                notify_note_room(
                    env,
                    &note_id,
                    "/broadcast-control",
                    &serde_json::json!({ "type": "note_deleted" }),
                )
                .await;
            } else {
                let acl_changed = next_shared_with != existing.shared_with
                    || next_shared_permissions != existing.shared_permissions;
                if acl_changed {
                    notify_note_room(
                        env,
                        &note_id,
                        "/sync-acl",
                        &serde_json::json!({
                            "ownerId": existing.user_id,
                            "sharedWith": next_shared_with,
                            "sharedPermissions": next_shared_permissions,
                        }),
                    )
                    .await;
                }
                let meta_changed = next_folder_id != existing.folder_id
                    || next_is_shared != existing.is_shared
                    || next_attachments != existing.attachments;
                if meta_changed {
                    notify_note_room(
                        env,
                        &note_id,
                        "/broadcast-control",
                        &serde_json::json!({
                            "type": "meta_updated",
                            "patch": {
                                "folderId": next_folder_id,
                                "isShared": next_is_shared,
                                "attachments": next_attachments,
                            }
                        }),
                    )
                    .await;
                }
            }

            let updated = db
                .prepare("SELECT * FROM notes WHERE id = ?")
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .map(map_note_row);
            return Ok(Some(json_response(
                &serde_json::json!({ "note": updated }),
                200,
            )?));
        }

        if method == Method::Delete {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let row = db
                .prepare("SELECT * FROM notes WHERE id = ?")
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;
            if row.user_id != user.uid {
                return Err(AppError::Forbidden(
                    "Only the note owner can permanently delete this note".to_string(),
                ));
            }

            let attachments: Vec<Value> =
                safe_json_parse(row.attachments_json.as_deref(), Vec::new());
            let mut att_ids: Vec<String> = Vec::new();
            let mut candidate_keys: HashSet<String> = HashSet::new();

            for att in &attachments {
                let Some(obj) = att.as_object() else {
                    continue;
                };
                if let Some(id) = obj.get("id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                    att_ids.push(id.to_string());
                }
                for key_field in ["fileKey", "key"] {
                    if let Some(k) = obj.get(key_field).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                        candidate_keys.insert(k.to_string());
                    }
                }
                if let Some(m) = obj.get("manifest").and_then(|v| v.as_object()) {
                    for key_field in ["fileKey", "key"] {
                        if let Some(k) = m.get(key_field).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                            candidate_keys.insert(k.to_string());
                        }
                    }
                }
            }

            if !att_ids.is_empty() {
                let placeholders = vec!["?"; att_ids.len()].join(",");
                let mut binds = Vec::with_capacity(1 + att_ids.len() * 2);
                binds.push(d1_str(&row.user_id));
                for id in &att_ids {
                    binds.push(d1_str(id));
                }
                for id in &att_ids {
                    binds.push(d1_str(id));
                }
                let linked = db
                    .prepare(format!(
                        "SELECT file_key FROM storage_files WHERE user_id = ? AND (id IN ({placeholders}) OR file_key IN ({placeholders}))"
                    ))
                    .bind(&binds)?
                    .all()
                    .await?;
                for r in linked.results::<FileKeyOnlyRow>()? {
                    if let Some(k) = r.file_key.filter(|s| !s.is_empty()) {
                        candidate_keys.insert(k);
                    }
                }
            }

            let mut stmts: Vec<D1PreparedStatement> = vec![db
                .prepare("DELETE FROM notes WHERE id = ?")
                .bind(&[d1_str(&note_id)])?];

            for id in &att_ids {
                stmts.push(
                    db.prepare("DELETE FROM storage_files WHERE id = ? AND user_id = ?")
                        .bind(&[d1_str(id), d1_str(&row.user_id)])?,
                );
            }

            let bucket = env.bucket("FILES_BUCKET").ok();
            for key in &candidate_keys {
                stmts.push(
                    db.prepare("DELETE FROM storage_files WHERE file_key = ? AND user_id = ?")
                        .bind(&[d1_str(key), d1_str(&row.user_id)])?,
                );
                if let Some(ref b) = bucket {
                    let _ = b.delete(key).await;
                } else {
                    stmts.push(
                        db.prepare("DELETE FROM file_blob_chunks WHERE file_key = ?")
                            .bind(&[d1_str(key)])?,
                    );
                    stmts.push(
                        db.prepare("DELETE FROM file_blobs WHERE key = ? AND uploaded_by = ?")
                            .bind(&[d1_str(key), d1_str(&row.user_id)])?,
                    );
                }
            }

            db.batch(stmts).await?;
            notify_note_room(
                env,
                &note_id,
                "/broadcast-control",
                &serde_json::json!({ "type": "note_deleted", "purge": true }),
            )
            .await;
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "id": note_id }),
                200,
            )?));
        }
    }

    Ok(None)
}
