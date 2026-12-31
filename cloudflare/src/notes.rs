use std::collections::HashSet;

use serde::Deserialize;
use serde_json::{Map, Value};
use worker::{D1PreparedStatement, Env, Method, Request, RequestInit, Response};

use crate::auth::{authenticate, try_authenticate};
use crate::domain::{
    count_words, generate_id, has_note_version_conflict, is_noop_content_patch,
    is_untouched_owned_note, js_truthy, map_note_row, normalize_email, normalize_share_payload,
    require_feature_permission, resolve_access_role, safe_json_parse,
    should_push_note_history_from_latest, validate_note_update_acl, AccessRole,
    FeaturePermission, NoteDto, NoteHistoryEntry, NoteRow,
};
use crate::error::AppError;
use crate::events::{diff_collaborator_emails, notify_users_by_emails, notify_users_by_uids};
use crate::http::{
    d1_bool, d1_i64, d1_opt_f64, d1_opt_i64, d1_opt_str, d1_str, decode_uri_component,
    etag_json_response, json_response, now_ms, read_json_body,
};

const MAX_HISTORY: usize = 30;
const NOTE_LIVE_BROADCAST_MAX_CONTENT_BYTES: usize = 200_000;
const MAX_TEMPLATE_VARS_BROADCAST_BYTES: usize = 32_768;
pub const DEFAULT_BUILD_NOTE_ID: &str = "4c65d753-b7ea-42e8-b12f-d3fa75eb5476";
pub const NOTE_LIST_CONTENT_PREVIEW_CHARS: usize = 800;

pub const NOTE_LIST_COLUMNS: &str = "
  id, user_id, title,
  CASE WHEN LENGTH(content) > 800 THEN SUBSTR(content, 1, 800) ELSE content END AS content,
  CASE WHEN LENGTH(content) > 800 THEN 1 ELSE 0 END AS content_truncated,
  folder_id, tags_json, is_pinned, is_favorite,
  type, word_count, color, is_deleted, is_shared, shared_with_json,
  shared_permissions_json, last_edited_by, sort_order, '[]' AS history_json,
  attachments_json, created_at, updated_at, deleted_at
";

pub const NOTE_FULL_NO_HISTORY_COLUMNS: &str = "
  id, user_id, title, content, 0 AS content_truncated, folder_id, tags_json,
  is_pinned, is_favorite, type, word_count, color, is_deleted, is_shared,
  shared_with_json, shared_permissions_json, last_edited_by, sort_order,
  '[]' AS history_json, attachments_json, created_at, updated_at, deleted_at
";

pub const NOTE_SHARED_PUBLIC_COLUMNS: &str = "
  id, user_id, title, content, 0 AS content_truncated, folder_id, tags_json, is_pinned, is_favorite,
  type, word_count, color, is_deleted, is_shared, shared_with_json,
  shared_permissions_json, last_edited_by, sort_order, '[]' AS history_json,
  attachments_json, created_at, updated_at, deleted_at
";

pub fn is_missing_table_error(err_msg: &str) -> bool {
    err_msg.to_ascii_lowercase().contains("no such table")
}

pub fn notes_accessible_sql(limit: Option<usize>) -> String {
    let limit_clause = limit.map(|n| format!(" LIMIT {n}")).unwrap_or_default();
    format!(
        "SELECT * FROM (
            SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND user_id = ?
            UNION ALL
            SELECT {NOTE_LIST_COLUMNS} FROM notes
            WHERE is_deleted = 0 AND user_id != ?
              AND id IN (SELECT note_id FROM note_shares WHERE email = ?)
        ) ORDER BY updated_at DESC{limit_clause}"
    )
}

pub fn notes_accessible_legacy_sql(limit: Option<usize>) -> String {
    let limit_clause = limit.map(|n| format!(" LIMIT {n}")).unwrap_or_default();
    format!(
        "SELECT * FROM (
            SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND user_id = ?
            UNION ALL
            SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND user_id != ? AND shared_with_json IS NOT NULL AND shared_with_json != '[]' AND LOWER(shared_with_json) LIKE ? ESCAPE '\\'
        ) ORDER BY updated_at DESC{limit_clause}"
    )
}

pub async fn sync_note_shares(
    db: &worker::D1Database,
    note_id: &str,
    shared_with: &[String],
    shared_permissions: &std::collections::BTreeMap<String, String>,
    now: i64,
) {
    let mut stmts = Vec::with_capacity(1 + shared_with.len());
    if let Ok(del) = db
        .prepare("DELETE FROM note_shares WHERE note_id = ?")
        .bind(&[d1_str(note_id)])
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
                "INSERT OR REPLACE INTO note_shares (note_id, email, permission, created_at) VALUES (?, ?, ?, ?)",
            )
            .bind(&[d1_str(note_id), d1_str(&email), d1_str(&perm), d1_i64(now)])
        {
            stmts.push(ins);
        }
    }
    // Ignore pre-migration "no such table" errors during rolling deploys
    let _ = db.batch(stmts).await;
}

pub async fn delete_note_shares(db: &worker::D1Database, note_id: &str) {
    if let Ok(stmt) = db
        .prepare("DELETE FROM note_shares WHERE note_id = ?")
        .bind(&[d1_str(note_id)])
    {
        let _ = stmt.run().await;
    }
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

#[derive(Deserialize)]
struct NoteHistoryOnlyRow {
    #[serde(default)]
    history_json: Option<String>,
}

#[derive(Deserialize)]
struct ReturningIdRow {
    #[allow(dead_code)]
    id: String,
}

#[derive(Deserialize)]
struct NoteWsAclRow {
    user_id: String,
    #[serde(default)]
    shared_with_json: Option<String>,
    #[serde(default)]
    shared_permissions_json: Option<String>,
    #[serde(default)]
    is_deleted: Option<i64>,
}

async fn broadcast_note_room(env: &Env, note_id: &str, event: &Value) {
    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return;
    };
    let room_key = format!("note-live:{note_id}");
    let Ok(stub) = ns.get_by_name(&room_key) else {
        return;
    };
    let payload = event.to_string();
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
    if let Ok(do_req) = Request::new_with_init("https://do/broadcast", &init) {
        let _ = stub.fetch_with_request(do_req).await;
    }
}

pub async fn broadcast_build_template_event(env: &Env, note_id: &str, event: &Value) {
    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return;
    };
    let room_key = format!("build-template:{note_id}");
    let Ok(stub) = ns.get_by_name(&room_key) else {
        return;
    };
    let payload = event.to_string();
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
    if let Ok(do_req) = Request::new_with_init("https://do/broadcast", &init) {
        let _ = stub.fetch_with_request(do_req).await;
    }
}

pub fn should_broadcast_build_template_event(
    note_id: &str,
    existing_type: &str,
    next_type: &str,
    notify_build_template: bool,
    has_build_reason: bool,
) -> bool {
    existing_type == "build"
        || next_type == "build"
        || notify_build_template
        || has_build_reason
        || note_id == DEFAULT_BUILD_NOTE_ID
}

pub fn extract_template_variables_for_broadcast(content: &str) -> Option<Map<String, Value>> {
    let parsed: Value = serde_json::from_str(content).ok()?;
    let arr = parsed.get("variables")?.as_array()?;
    let mut map = Map::new();
    for item in arr {
        if let (Some(k), Some(v)) = (
            item.get("key").and_then(|x| x.as_str()).map(str::trim),
            item.get("value").and_then(|x| x.as_str()),
        ) {
            if !k.is_empty() {
                map.insert(k.to_string(), Value::String(v.to_string()));
            }
        }
    }
    if map.is_empty() {
        return None;
    }
    let byte_len = serde_json::to_string(&map).map(|s| s.len()).unwrap_or(usize::MAX);
    if byte_len > MAX_TEMPLATE_VARS_BROADCAST_BYTES {
        return None;
    }
    Some(map)
}

pub fn is_variables_only_build_content_change(prev: &str, next: &str) -> bool {
    let (Ok(mut prev_val), Ok(mut next_val)) = (
        serde_json::from_str::<Value>(prev),
        serde_json::from_str::<Value>(next),
    ) else {
        return false;
    };
    let (Some(prev_obj), Some(next_obj)) = (prev_val.as_object_mut(), next_val.as_object_mut())
    else {
        return false;
    };
    let prev_vars = prev_obj.remove("variables");
    let next_vars = next_obj.remove("variables");
    if prev_obj != next_obj {
        return false;
    }
    match (prev_vars, next_vars) {
        (Some(Value::Array(pv)), Some(Value::Array(nv))) => {
            if pv.len() != nv.len() {
                return false;
            }
            for (p_item, n_item) in pv.iter().zip(nv.iter()) {
                let (Some(p_map), Some(n_map)) = (p_item.as_object(), n_item.as_object()) else {
                    return false;
                };
                if p_map.get("key") != n_map.get("key") {
                    return false;
                }
                let mut pc = p_map.clone();
                let mut nc = n_map.clone();
                pc.remove("value");
                nc.remove("value");
                if pc != nc {
                    return false;
                }
            }
            true
        }
        (None, None) => true,
        _ => false,
    }
}

pub fn can_access_build_note_without_notes_perm(
    user: &crate::domain::AuthUser,
    note_type: &str,
    access: AccessRole,
    is_shared_public: bool,
) -> bool {
    if note_type != "build" {
        return false;
    }
    if user.role == "admin" {
        return true;
    }
    if !user.permissions.build_tool {
        return false;
    }
    is_shared_public || access != AccessRole::None
}

pub fn strip_note_for_public_share(mut note: NoteDto) -> NoteDto {
    note.user_id = String::new();
    note.shared_with.clear();
    note.shared_permissions.clear();
    note.last_edited_by = None;
    note.history.clear();
    note
}

fn collect_attachment_keys(attachments: &[Value]) -> HashSet<String> {
    let mut keys = HashSet::new();
    for att in attachments {
        let Some(obj) = att.as_object() else {
            continue;
        };
        for key_field in ["fileKey", "key"] {
            if let Some(k) = obj
                .get(key_field)
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                keys.insert(k.to_string());
            }
        }
        if let Some(m) = obj.get("manifest").and_then(|v| v.as_object()) {
            for key_field in ["fileKey", "key"] {
                if let Some(k) = m
                    .get(key_field)
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    keys.insert(k.to_string());
                }
            }
        }
    }
    keys
}

pub fn build_notes_etag_seed(notes: &[NoteDto]) -> String {
    let mut out = String::with_capacity(notes.len() * 48);
    for n in notes {
        if !out.is_empty() {
            out.push('\n');
        }
        use std::fmt::Write;
        let _ = write!(
            out,
            "{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
            n.id,
            n.updated_at.unwrap_or(0),
            n.is_pinned as u8,
            n.is_favorite as u8,
            n.folder_id.as_deref().unwrap_or(""),
            n.is_shared as u8,
            n.shared_with.len(),
            n.order.map(|o| o.to_string()).unwrap_or_default(),
            n.word_count,
            n.title.len(),
        );
    }
    out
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
            let seed = build_notes_etag_seed(&notes);
            return Ok(Some(etag_json_response(
                req,
                &serde_json::json!({ "notes": notes }),
                &seed,
                200,
            )?));
        }

        let normalized_email = normalize_email(Some(&user.email));
        let sql = notes_accessible_sql(None);
        let res = match db
            .prepare(sql)
            .bind(&[d1_str(&user.uid), d1_str(&user.uid), d1_str(&normalized_email)])?
            .all()
            .await
        {
            Ok(r) => r,
            Err(e) if is_missing_table_error(&e.to_string()) => {
                let email_like = format!(
                    "%{}%",
                    crate::domain::escape_sql_like(&normalized_email)
                );
                let legacy_sql = notes_accessible_legacy_sql(None);
                db.prepare(legacy_sql)
                    .bind(&[d1_str(&user.uid), d1_str(&user.uid), d1_str(&email_like)])?
                    .all()
                    .await?
            }
            Err(e) => return Err(e.into()),
        };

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
        let seed = build_notes_etag_seed(&notes);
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
        if note_type == "build" {
            require_feature_permission(&user, FeaturePermission::BuildTool)?;
            if user.role != "admin" {
                return Err(AppError::Forbidden(
                    "Chỉ Admin mới có quyền tạo bộ cấu hình Build.".to_string(),
                ));
            }
        }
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
        let db = env.d1("DB")?;
        for att_key in collect_attachment_keys(&attachments) {
            crate::storage::verify_file_key_ownership(
                &db,
                &user.uid,
                user.role == "admin",
                &att_key,
            )
            .await?;
        }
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

        if !shared_with.is_empty() {
            sync_note_shares(&db, &id, &shared_with, &shared_permissions, now).await;
            notify_users_by_emails(
                env,
                &db,
                &shared_with,
                &[],
                Some(&user.uid),
                &serde_json::json!({
                    "type": "notes_changed",
                    "reason": "shared",
                    "noteId": &id,
                    "noteTitle": &title,
                    "actorEmail": &user.email,
                }),
            )
            .await;
        }

        let created_note = NoteDto {
            id,
            user_id: user.uid,
            title,
            content,
            content_truncated: false,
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

        #[derive(Deserialize)]
        struct ReorderNoteRow {
            id: String,
            user_id: String,
            #[serde(default)]
            shared_with_json: Option<String>,
            #[serde(default)]
            shared_permissions_json: Option<String>,
            #[serde(default)]
            sort_order: Option<f64>,
            #[serde(default)]
            is_pinned: Option<i64>,
        }
        let db = env.d1("DB")?;
        let mut by_id = std::collections::HashMap::new();
        for chunk in ids.chunks(80) {
            let placeholders = vec!["?"; chunk.len()].join(",");
            let bind_vals: Vec<_> = chunk.iter().map(|s| d1_str(s)).collect();
            let res = db
                .prepare(format!(
                    "SELECT id, user_id, shared_with_json, shared_permissions_json, sort_order, is_pinned FROM notes WHERE id IN ({placeholders})"
                ))
                .bind(&bind_vals)?
                .all()
                .await?;
            for row in res.results::<ReorderNoteRow>()? {
                by_id.insert(row.id.clone(), row);
            }
        }

        let mut stmts: Vec<D1PreparedStatement> = Vec::new();
        for pos in &body.positions {
            let Some(ref id) = pos.id else { continue };
            let Some(note) = by_id.get(id) else { continue };
            let shared_with: Vec<String> =
                safe_json_parse(note.shared_with_json.as_deref(), Vec::new());
            let shared_permissions: std::collections::BTreeMap<String, String> =
                safe_json_parse(
                    note.shared_permissions_json.as_deref(),
                    std::collections::BTreeMap::new(),
                );
            let role = resolve_access_role(
                &note.user_id,
                &shared_with,
                &shared_permissions,
                Some(&user.uid),
                Some(&user.email),
            );
            if role != AccessRole::Owner && role != AccessRole::Edit {
                continue;
            }
            let next_order = pos.order.or(note.sort_order);
            let next_pinned = pos.is_pinned.unwrap_or(note.is_pinned.unwrap_or(0) != 0);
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
                "SELECT {NOTE_SHARED_PUBLIC_COLUMNS} FROM notes WHERE id = ? AND is_shared = 1 AND is_deleted = 0"
            );
            let row = db
                .prepare(sql)
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Shared note not found".to_string()))?;
            return Ok(Some(json_response(
                &serde_json::json!({ "note": strip_note_for_public_share(map_note_row(row)) }),
                200,
            )?));
        }
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/notes/") {
        if let Some(raw_note_id) = raw_id.strip_suffix("/ws") {
            if !raw_note_id.is_empty() && !raw_note_id.contains('/') && method == Method::Get {
                let user = crate::auth::authenticate_ws(req, env, pathname, true).await?;
                require_feature_permission(&user, FeaturePermission::Notes)?;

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

                let note_id = decode_uri_component(raw_note_id);
                let db = env.d1("DB")?;
                let row = db
                    .prepare(
                        "SELECT user_id, shared_with_json, shared_permissions_json, is_deleted FROM notes WHERE id = ?",
                    )
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteWsAclRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;

                if row.is_deleted.unwrap_or(0) != 0 {
                    return Err(AppError::NotFound("Note not found".to_string()));
                }

                let shared_with: Vec<String> =
                    safe_json_parse(row.shared_with_json.as_deref(), Vec::new());
                let shared_permissions: std::collections::BTreeMap<String, String> =
                    safe_json_parse(
                        row.shared_permissions_json.as_deref(),
                        std::collections::BTreeMap::new(),
                    );
                let access = resolve_access_role(
                    &row.user_id,
                    &shared_with,
                    &shared_permissions,
                    Some(&user.uid),
                    Some(&user.email),
                );
                if access == AccessRole::None && user.role != "admin" {
                    return Err(AppError::Forbidden("Forbidden".to_string()));
                }

                let role_str = match access {
                    AccessRole::Owner => "owner",
                    AccessRole::Edit => "edit",
                    AccessRole::View => "view",
                    AccessRole::None => "edit",
                };

                let ns = env.durable_object("CHAT_ROOM")?;
                let room_key = format!("note-live:{note_id}");
                let stub = ns.get_by_name(&room_key)?;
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
                let headers = crate::http::build_internal_ws_headers(
                    req,
                    &[
                        ("X-Room-Kind", "note-live"),
                        ("X-User-Id", &user.uid),
                        ("X-User-Name", &user_name),
                        ("X-User-Email", &user.email),
                        ("X-User-Role", role_str),
                    ],
                )?;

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
            let include_history = req
                .url()?
                .query_pairs()
                .any(|(k, v)| k == "includeHistory" && (v == "1" || v == "true"));
            let sql = if include_history {
                "SELECT * FROM notes WHERE id = ?"
            } else {
                "SELECT id, user_id, title, content, 0 AS content_truncated, folder_id, tags_json,
                        is_pinned, is_favorite, type, word_count, color, is_deleted, is_shared,
                        shared_with_json, shared_permissions_json, last_edited_by, sort_order,
                        '[]' AS history_json, attachments_json, created_at, updated_at, deleted_at
                 FROM notes WHERE id = ?"
            };
            let row = db
                .prepare(sql)
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;
            let note = map_note_row(row);

            let note_etag_seed = format!(
                "{}|{}|{}|{}|{}|{}|{}",
                note.id,
                note.updated_at.unwrap_or(0),
                note.is_pinned as u8,
                note.order.map(|o| o.to_string()).unwrap_or_default(),
                note.history.len(),
                note.attachments.len(),
                if include_history { "h1" } else { "h0" }
            );
            if let Some(user) = try_authenticate(req, env, false).await {
                if user.status == "approved" || user.role == "admin" {
                    let role = resolve_access_role(
                        &note.user_id,
                        &note.shared_with,
                        &note.shared_permissions,
                        Some(&user.uid),
                        Some(&user.email),
                    );
                    let has_perm = if note.note_type == "build" {
                        user.role == "admin"
                            || user.permissions.notes
                            || can_access_build_note_without_notes_perm(
                                &user,
                                &note.note_type,
                                role,
                                note.is_shared && !note.is_deleted,
                            )
                    } else {
                        user.role == "admin" || user.permissions.notes
                    };
                    if has_perm && (role != AccessRole::None || user.role == "admin") {
                        return Ok(Some(etag_json_response(
                            req,
                            &serde_json::json!({ "note": note }),
                            &note_etag_seed,
                            200,
                        )?));
                    }
                    if !(note.is_shared && !note.is_deleted) {
                        if !has_perm {
                            return Err(AppError::Forbidden(
                                if note.note_type == "build" {
                                    "Bạn chưa được Admin cấp quyền sử dụng Build Tool.".to_string()
                                } else {
                                    "Bạn chưa được Admin cấp quyền sử dụng Notes/Tasks.".to_string()
                                },
                            ));
                        }
                        return Err(AppError::Forbidden("Forbidden".to_string()));
                    }
                } else if !(note.is_shared && !note.is_deleted) {
                    return Err(AppError::Forbidden("Account is not approved".to_string()));
                }
            }
            if note.is_shared && !note.is_deleted {
                let public_note = strip_note_for_public_share(note);
                return Ok(Some(etag_json_response(
                    req,
                    &serde_json::json!({ "note": public_note }),
                    &note_etag_seed,
                    200,
                )?));
            }
            return Err(AppError::Unauthorized("Authentication required".to_string()));
        }

        if method == Method::Patch {
            let user = authenticate(req, env, false, true, false).await?;
            let body: Map<String, Value> = read_json_body(req).await?;

            let patch_select_sql = format!(
                "SELECT {NOTE_FULL_NO_HISTORY_COLUMNS}, json_extract(history_json, '$[0].savedAt') AS last_history_saved_at FROM notes WHERE id = ?"
            );
            let row = db
                .prepare(patch_select_sql)
                .bind(&[d1_str(&note_id)])?
                .first::<NoteRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Note not found".to_string()))?;
            let last_history_saved_at = row.last_history_saved_at.as_ref().and_then(|v| {
                v.as_i64()
                    .or_else(|| v.as_f64().map(|f| f as i64))
                    .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
            });
            let existing = map_note_row(row);

            if existing.note_type == "build" {
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
            } else {
                require_feature_permission(&user, FeaturePermission::Notes)?;
            }

            let role = validate_note_update_acl(&existing, &body, &user.uid, &user.email)
                .map_err(AppError::Forbidden)?;

            let expected_updated_at = body.get("expectedUpdatedAt").and_then(|v| v.as_i64());
            let force_overwrite = body
                .get("forceOverwrite")
                .map(js_truthy)
                .unwrap_or(false);
            let edits_content = body.contains_key("title")
                || body.contains_key("content")
                || body.contains_key("type");

            let next_title = body
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| existing.title.clone());
            let body_content_str = body.get("content").and_then(|v| v.as_str());
            let next_content = body_content_str
                .map(|s| s.to_string())
                .unwrap_or_else(|| existing.content.clone());
            let next_type = body
                .get("type")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| existing.note_type.clone());
            if existing.note_type == "build" || next_type == "build" {
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let deleting_build = body.get("isDeleted").map(js_truthy).unwrap_or(false);
                let changing_build_meta =
                    existing.note_type != next_type || existing.title != next_title || deleting_build;
                if user.role != "admin" {
                    if changing_build_meta {
                        return Err(AppError::Forbidden(
                            "Chỉ Admin mới có quyền chỉnh sửa hoặc xoá bộ cấu hình Build.".to_string(),
                        ));
                    }
                    if body_content_str.is_some()
                        && !is_variables_only_build_content_change(&existing.content, &next_content)
                    {
                        return Err(AppError::Forbidden(
                            "Chỉ Admin mới có quyền thay đổi cấu trúc/lệnh của bộ cấu hình Build (bạn chỉ được cập nhật giá trị variables)."
                                .to_string(),
                        ));
                    }
                }
            }

            let skip_conflict_guard = is_untouched_owned_note(&existing, &user.uid)
                || is_noop_content_patch(&existing, &next_title, &next_content, &next_type);

            if !skip_conflict_guard
                && has_note_version_conflict(
                    existing.updated_at,
                    expected_updated_at,
                    force_overwrite,
                    edits_content,
                )
            {
                return Ok(Some(json_response(
                    &serde_json::json!({
                        "error": "Ghi chú vừa được cập nhật ở phiên khác.",
                        "code": "NOTE_CONFLICT",
                        "serverNote": existing,
                    }),
                    409,
                )?));
            }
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
            let next_word_count = if let Some(c) = body_content_str {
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
            if body.contains_key("attachments") {
                let existing_keys = collect_attachment_keys(&existing.attachments);
                for att_key in collect_attachment_keys(&next_attachments) {
                    if !existing_keys.contains(&att_key) {
                        crate::storage::verify_file_key_ownership(
                            &db,
                            &user.uid,
                            user.role == "admin",
                            &att_key,
                        )
                        .await?;
                    }
                }
            }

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

            let history_changed = (body.contains_key("title") && next_title != existing.title)
                || (body.contains_key("content") && next_content != existing.content)
                || (body.contains_key("type") && next_type != existing.note_type);

            let force_history_snapshot = body
                .get("forceHistorySnapshot")
                .map(js_truthy)
                .unwrap_or(false);
            let now = now_ms().max(existing.updated_at.unwrap_or(0) + 1);
            let next_last_edited_by = user.email.clone();

            let push_history = history_changed
                && should_push_note_history_from_latest(
                    last_history_saved_at,
                    existing.last_edited_by.as_deref(),
                    Some(&next_last_edited_by),
                    now,
                    force_history_snapshot,
                );
            let next_history_json = if push_history {
                let hist_row = db
                    .prepare("SELECT history_json FROM notes WHERE id = ?")
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteHistoryOnlyRow>(None)
                    .await?;
                let mut next_history: Vec<NoteHistoryEntry> = safe_json_parse(
                    hist_row.and_then(|r| r.history_json).as_deref(),
                    Vec::new(),
                );
                let entry = NoteHistoryEntry {
                    title: existing.title.clone(),
                    content: existing.content.clone(),
                    folder_id: existing.folder_id.clone(),
                    tags: existing.tags.clone(),
                    note_type: existing.note_type.clone(),
                    word_count: existing.word_count,
                    color: existing.color.clone(),
                    is_shared: Some(existing.is_shared),
                    edited_by: existing.last_edited_by.clone(),
                    updated_at: existing.updated_at,
                    saved_at: now,
                };
                next_history.insert(0, entry);
                next_history.truncate(MAX_HISTORY);
                Some(serde_json::to_string(&next_history)?)
            } else {
                None
            };

            let actor_client_id = body
                .get("clientId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let tags_json = serde_json::to_string(&next_tags)?;
            let sw_json = serde_json::to_string(&next_shared_with)?;
            let sp_json = serde_json::to_string(&next_shared_permissions)?;
            let att_json = serde_json::to_string(&next_attachments)?;

            let guarded_update = !force_overwrite
                && edits_content
                && expected_updated_at.is_some()
                && !skip_conflict_guard;
            if let Some(exp_ts) = expected_updated_at.filter(|_| guarded_update) {
                let updated_row = if let Some(ref hist_json) = next_history_json {
                    db.prepare(
                        "UPDATE notes SET
                            title = ?, content = ?, folder_id = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
                            type = ?, word_count = ?, color = ?, is_deleted = ?, is_shared = ?,
                            shared_with_json = ?, shared_permissions_json = ?, last_edited_by = ?,
                            sort_order = ?, history_json = ?, attachments_json = ?,
                            updated_at = ?, deleted_at = ?
                         WHERE id = ? AND updated_at = ?
                         RETURNING id",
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
                        d1_str(hist_json),
                        d1_str(&att_json),
                        d1_i64(now),
                        d1_opt_i64(next_deleted_at),
                        d1_str(&note_id),
                        d1_i64(exp_ts),
                    ])?
                    .first::<ReturningIdRow>(None)
                    .await?
                } else {
                    db.prepare(
                        "UPDATE notes SET
                            title = ?, content = ?, folder_id = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
                            type = ?, word_count = ?, color = ?, is_deleted = ?, is_shared = ?,
                            shared_with_json = ?, shared_permissions_json = ?, last_edited_by = ?,
                            sort_order = ?, attachments_json = ?,
                            updated_at = ?, deleted_at = ?
                         WHERE id = ? AND updated_at = ?
                         RETURNING id",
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
                        d1_str(&att_json),
                        d1_i64(now),
                        d1_opt_i64(next_deleted_at),
                        d1_str(&note_id),
                        d1_i64(exp_ts),
                    ])?
                    .first::<ReturningIdRow>(None)
                    .await?
                };
                if updated_row.is_none() {
                    let conflict_sql = format!(
                        "SELECT {NOTE_FULL_NO_HISTORY_COLUMNS} FROM notes WHERE id = ?"
                    );
                    let server_note = db
                        .prepare(conflict_sql)
                        .bind(&[d1_str(&note_id)])?
                        .first::<NoteRow>(None)
                        .await?
                        .map(map_note_row);
                    return Ok(Some(json_response(
                        &serde_json::json!({
                            "error": "Ghi chú vừa được cập nhật ở phiên khác.",
                            "code": "NOTE_CONFLICT",
                            "serverNote": server_note,
                        }),
                        409,
                    )?));
                }
            } else if let Some(ref hist_json) = next_history_json {
                db.prepare(
                    "UPDATE notes SET
                        title = ?, content = ?, folder_id = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
                        type = ?, word_count = ?, color = ?, is_deleted = ?, is_shared = ?,
                        shared_with_json = ?, shared_permissions_json = ?, last_edited_by = ?,
                        sort_order = ?, history_json = ?, attachments_json = ?,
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
                    d1_str(hist_json),
                    d1_str(&att_json),
                    d1_i64(now),
                    d1_opt_i64(next_deleted_at),
                    d1_str(&note_id),
                ])?
                .run()
                .await?;
            } else {
                db.prepare(
                    "UPDATE notes SET
                        title = ?, content = ?, folder_id = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
                        type = ?, word_count = ?, color = ?, is_deleted = ?, is_shared = ?,
                        shared_with_json = ?, shared_permissions_json = ?, last_edited_by = ?,
                        sort_order = ?, attachments_json = ?,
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
                    d1_str(&att_json),
                    d1_i64(now),
                    d1_opt_i64(next_deleted_at),
                    d1_str(&note_id),
                ])?
                .run()
                .await?;
            }

            if next_shared_with != existing.shared_with
                || next_shared_permissions != existing.shared_permissions
            {
                sync_note_shares(&db, &note_id, &next_shared_with, &next_shared_permissions, now)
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
                        "type": "notes_changed",
                        "reason": "shared",
                        "noteId": &existing.id,
                        "noteTitle": &next_title,
                        "actorEmail": &user.email,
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
                        "type": "notes_changed",
                        "reason": "unshared",
                        "noteId": &existing.id,
                        "noteTitle": &next_title,
                        "actorEmail": &user.email,
                    }),
                )
                .await;
                if let Ok(ns) = env.durable_object("CHAT_ROOM") {
                    for removed_email in &diff.removed {
                        let kick_body = serde_json::json!({ "email": removed_email }).to_string();
                        for room in [
                            format!("note-live:{}", existing.id),
                            format!("build-template:{}", existing.id),
                        ] {
                            if let Ok(stub) = ns.get_by_name(&room) {
                                let mut init = RequestInit::new();
                                init.with_method(Method::Post);
                                init.with_body(Some(wasm_bindgen::JsValue::from_str(&kick_body)));
                                if let Ok(do_req) = Request::new_with_init("https://do/kick-user", &init) {
                                    let _ = stub.fetch_with_request(do_req).await;
                                }
                            }
                        }
                    }
                }
            }
            if !diff.kept.is_empty() || existing.user_id != user.uid {
                let reason = if !existing.is_deleted && next_is_deleted {
                    "deleted"
                } else {
                    "updated"
                };
                notify_users_by_emails(
                    env,
                    &db,
                    &diff.kept,
                    std::slice::from_ref(&existing.user_id),
                    Some(&user.uid),
                    &serde_json::json!({
                        "type": "notes_changed",
                        "reason": reason,
                        "noteId": &existing.id,
                        "noteTitle": &next_title,
                        "actorEmail": &user.email,
                    }),
                )
                .await;
            }

            let update_reason = if !existing.is_deleted && next_is_deleted {
                "deleted"
            } else {
                "updated"
            };
            let mut own_event = serde_json::json!({
                "type": "notes_changed",
                "reason": update_reason,
                "noteId": &existing.id,
                "noteTitle": &next_title,
                "actorEmail": &user.email,
                "updatedAt": now,
            });
            if let Some(cid) = actor_client_id {
                if let Some(obj) = own_event.as_object_mut() {
                    obj.insert("actorClientId".to_string(), Value::String(cid.to_string()));
                }
            }
            notify_users_by_uids(env, std::slice::from_ref(&user.uid), &own_event).await;

            let is_collaborative = !next_shared_with.is_empty()
                || !existing.shared_with.is_empty()
                || next_is_shared
                || existing.user_id != user.uid;
            if is_collaborative {
                let mut saved_evt = serde_json::json!({
                    "type": "note_saved",
                    "noteId": &existing.id,
                    "actorUid": &user.uid,
                    "actorEmail": &user.email,
                    "updatedAt": now,
                    "title": &next_title,
                    "color": &next_color,
                    "wordCount": next_word_count,
                    "folderId": &next_folder_id,
                    "isShared": next_is_shared,
                    "isDeleted": next_is_deleted,
                });
                if let Some(obj) = saved_evt.as_object_mut() {
                    if let Some(cid) = actor_client_id {
                        obj.insert("actorClientId".to_string(), Value::String(cid.to_string()));
                    }
                    if next_content.len() <= NOTE_LIVE_BROADCAST_MAX_CONTENT_BYTES {
                        obj.insert("content".to_string(), Value::String(next_content.clone()));
                        obj.insert("refetch".to_string(), Value::Bool(false));
                    } else {
                        obj.insert("refetch".to_string(), Value::Bool(true));
                    }
                }
                broadcast_note_room(env, &existing.id, &saved_evt).await;

                if !diff.removed.is_empty() {
                    broadcast_note_room(
                        env,
                        &existing.id,
                        &serde_json::json!({
                            "type": "acl_changed",
                            "noteId": &existing.id,
                            "removedEmails": &diff.removed,
                        }),
                    )
                    .await;
                }
            }

            let notify_build_template = body
                .get("notifyBuildTemplate")
                .map(js_truthy)
                .unwrap_or(false);
            let raw_reason = body
                .get("reason")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if should_broadcast_build_template_event(
                &existing.id,
                &existing.note_type,
                &next_type,
                notify_build_template,
                raw_reason.is_some(),
            ) {
                let reason = raw_reason.unwrap_or("updated");
                let mut evt = serde_json::json!({
                    "type": "template_version_updated",
                    "noteId": &existing.id,
                    "updatedAt": now,
                    "lastEditedBy": &next_last_edited_by,
                    "reason": reason,
                });
                if let Some(obj) = evt.as_object_mut() {
                    if let Some(cid) = actor_client_id {
                        obj.insert("actorClientId".to_string(), Value::String(cid.to_string()));
                    }
                    if let Some(vars_map) = extract_template_variables_for_broadcast(&next_content) {
                        obj.insert("variables".to_string(), Value::Object(vars_map));
                    }
                }
                broadcast_build_template_event(env, &existing.id, &evt).await;
            }

            let updated = NoteDto {
                id: existing.id,
                user_id: existing.user_id,
                title: next_title,
                content: next_content,
                content_truncated: false,
                folder_id: next_folder_id,
                tags: next_tags,
                is_pinned: next_pinned,
                is_favorite: next_favorite,
                note_type: next_type,
                word_count: next_word_count,
                color: next_color,
                is_deleted: next_is_deleted,
                is_shared: next_is_shared,
                shared_with: next_shared_with,
                shared_permissions: next_shared_permissions,
                last_edited_by: Some(next_last_edited_by),
                created_at: existing.created_at,
                updated_at: Some(now),
                deleted_at: next_deleted_at,
                order: next_order,
                history: Vec::new(),
                attachments: next_attachments,
            };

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
            if row.r#type.as_deref() == Some("build") && user.role != "admin" {
                return Err(AppError::Forbidden(
                    "Chỉ Admin mới có quyền xoá bộ cấu hình Build.".to_string(),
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
                for chunk in att_ids.chunks(40) {
                    let placeholders = vec!["?"; chunk.len()].join(",");
                    let mut binds = Vec::with_capacity(1 + chunk.len() * 2);
                    binds.push(d1_str(&row.user_id));
                    for id in chunk {
                        binds.push(d1_str(id));
                    }
                    for id in chunk {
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
            }

            delete_note_shares(&db, &note_id).await;

            let mut stmts: Vec<D1PreparedStatement> = vec![db
                .prepare("DELETE FROM notes WHERE id = ?")
                .bind(&[d1_str(&note_id)])?];

            for id in &att_ids {
                stmts.push(
                    db.prepare("DELETE FROM storage_files WHERE id = ? AND user_id = ?")
                        .bind(&[d1_str(id), d1_str(&row.user_id)])?,
                );
            }

            let mut verified_owned_keys: HashSet<String> = HashSet::new();
            let owner_prefix = format!("{}/", row.user_id);
            for key in &candidate_keys {
                if !key.starts_with(&owner_prefix) {
                    continue;
                }
                let ok_owner = crate::storage::verify_file_key_ownership(
                    &db,
                    &row.user_id,
                    false,
                    key,
                )
                .await
                .is_ok();
                if ok_owner {
                    verified_owned_keys.insert(key.clone());
                }
            }

            let bucket = env.bucket("FILES_BUCKET").ok();
            for key in &verified_owned_keys {
                stmts.push(
                    db.prepare("DELETE FROM storage_files WHERE file_key = ? AND user_id = ?")
                        .bind(&[d1_str(key), d1_str(&row.user_id)])?,
                );
                if let Some(ref b) = bucket {
                    let _ = b.delete(key).await;
                } else {
                    stmts.push(
                        db.prepare(
                            "DELETE FROM file_blob_chunks
                             WHERE file_key = ? AND EXISTS (SELECT 1 FROM file_blobs WHERE key = ? AND uploaded_by = ?)",
                        )
                        .bind(&[d1_str(key), d1_str(key), d1_str(&row.user_id)])?,
                    );
                    stmts.push(
                        db.prepare("DELETE FROM file_blobs WHERE key = ? AND uploaded_by = ?")
                            .bind(&[d1_str(key), d1_str(&row.user_id)])?,
                    );
                }
            }

            let shared_with: Vec<String> =
                safe_json_parse(row.shared_with_json.as_deref(), Vec::new());
            let note_title = row.title.as_deref().unwrap_or("");

            db.batch(stmts).await?;

            notify_users_by_uids(
                env,
                std::slice::from_ref(&user.uid),
                &serde_json::json!({
                    "type": "notes_changed",
                    "reason": "deleted",
                    "noteId": &note_id,
                    "noteTitle": note_title,
                    "actorEmail": &user.email,
                }),
            )
            .await;

            if !shared_with.is_empty() {
                broadcast_note_room(
                    env,
                    &note_id,
                    &serde_json::json!({
                        "type": "note_deleted",
                        "noteId": &note_id,
                    }),
                )
                .await;
                notify_users_by_emails(
                    env,
                    &db,
                    &shared_with,
                    &[],
                    Some(&user.uid),
                    &serde_json::json!({
                        "type": "notes_changed",
                        "reason": "deleted",
                        "noteId": &note_id,
                        "noteTitle": note_title,
                        "actorEmail": &user.email,
                    }),
                )
                .await;
            }

            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "id": note_id }),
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

    fn sample_note(id: &str) -> NoteDto {
        NoteDto {
            id: id.to_string(),
            user_id: "u-1".to_string(),
            title: "Alpha".to_string(),
            content: "<p>Long body content</p>".to_string(),
            content_truncated: false,
            folder_id: Some("f-1".to_string()),
            tags: vec![],
            is_pinned: false,
            is_favorite: false,
            note_type: "note".to_string(),
            word_count: 3,
            color: None,
            is_deleted: false,
            is_shared: false,
            shared_with: vec![],
            shared_permissions: BTreeMap::new(),
            last_edited_by: None,
            created_at: Some(100),
            updated_at: Some(200),
            deleted_at: None,
            order: Some(1.0),
            history: vec![],
            attachments: vec![],
        }
    }

    #[test]
    fn notes_etag_seed_changes_on_metadata_and_version_updates() {
        let base = vec![sample_note("n-1")];
        let seed_base = build_notes_etag_seed(&base);

        let mut updated_ts = base.clone();
        updated_ts[0].updated_at = Some(201);
        assert_ne!(seed_base, build_notes_etag_seed(&updated_ts));

        let mut pinned = base.clone();
        pinned[0].is_pinned = true;
        assert_ne!(seed_base, build_notes_etag_seed(&pinned));

        let mut fav = base.clone();
        fav[0].is_favorite = true;
        assert_ne!(seed_base, build_notes_etag_seed(&fav));

        let mut moved = base.clone();
        moved[0].folder_id = Some("f-2".to_string());
        assert_ne!(seed_base, build_notes_etag_seed(&moved));

        let mut shared = base.clone();
        shared[0].is_shared = true;
        assert_ne!(seed_base, build_notes_etag_seed(&shared));

        let mut reordered = base.clone();
        reordered[0].order = Some(2.0);
        assert_ne!(seed_base, build_notes_etag_seed(&reordered));

        let mut renamed = base.clone();
        renamed[0].title = "Alpha Beta".to_string();
        assert_ne!(seed_base, build_notes_etag_seed(&renamed));
    }

    #[test]
    fn note_list_columns_truncate_content_while_shared_public_preserves_full() {
        assert!(NOTE_LIST_COLUMNS.contains("SUBSTR(content, 1, 800)"));
        assert!(NOTE_LIST_COLUMNS.contains("content_truncated"));
        assert!(NOTE_LIST_COLUMNS.contains("'[]' AS history_json"));

        assert!(!NOTE_SHARED_PUBLIC_COLUMNS.contains("SUBSTR("));
        assert!(NOTE_SHARED_PUBLIC_COLUMNS.contains("0 AS content_truncated"));
        assert!(NOTE_SHARED_PUBLIC_COLUMNS.contains("'[]' AS history_json"));
    }

    #[test]
    fn test_build_tool_only_user_can_read_shared_build_note_but_not_regular_note() {
        let mut perms = crate::domain::UserPermissions::from_legacy(false);
        perms.notes = false;
        perms.build_tool = true;
        let user = crate::domain::AuthUser {
            uid: "u-build".to_string(),
            email: "build@example.com".to_string(),
            display_name: Some("Builder".to_string()),
            photo_url: None,
            role: "user".to_string(),
            status: "approved".to_string(),
            can_upload: false,
            permissions: perms,
            gemini_api_key: None,
            has_gemini_api_key: false,
            preferences: serde_json::Map::new(),
            preferences_updated_at: 0,
            must_change_password: false,
            token_version: 1,
            created_at: 1,
            updated_at: 1,
        };
        assert!(can_access_build_note_without_notes_perm(
            &user,
            "build",
            AccessRole::Edit,
            false
        ));
        assert!(can_access_build_note_without_notes_perm(
            &user,
            "build",
            AccessRole::View,
            false
        ));
        assert!(can_access_build_note_without_notes_perm(
            &user,
            "build",
            AccessRole::None,
            true
        ));
        assert!(!can_access_build_note_without_notes_perm(
            &user,
            "build",
            AccessRole::None,
            false
        ));
        assert!(!can_access_build_note_without_notes_perm(
            &user,
            "note",
            AccessRole::Edit,
            true
        ));
    }

    #[test]
    fn test_should_broadcast_build_template_event() {
        assert!(should_broadcast_build_template_event("n-1", "build", "build", false, false));
        assert!(should_broadcast_build_template_event("n-1", "note", "build", false, false));
        assert!(should_broadcast_build_template_event("n-1", "note", "note", true, false));
        assert!(should_broadcast_build_template_event("n-1", "note", "note", false, true));
        assert!(should_broadcast_build_template_event(DEFAULT_BUILD_NOTE_ID, "note", "note", false, false));
        assert!(!should_broadcast_build_template_event("n-regular", "note", "note", false, false));
    }

    #[test]
    fn test_extract_template_variables_for_broadcast() {
        let json = r#"{"variables":[{"key":"FE_SIT","value":"12"},{"key":"BE_UAT","value":"5"},{"key":"","value":"skip"}]}"#;
        let vars = extract_template_variables_for_broadcast(json).expect("expected vars map");
        assert_eq!(vars.len(), 2);
        assert_eq!(vars.get("FE_SIT").and_then(|v| v.as_str()), Some("12"));
        assert_eq!(vars.get("BE_UAT").and_then(|v| v.as_str()), Some("5"));

        // Legacy HTML returns None
        assert!(extract_template_variables_for_broadcast("<p>build note</p>").is_none());

        // Oversized variables payload (> 32 KB) returns None
        let big_val = "x".repeat(MAX_TEMPLATE_VARS_BROADCAST_BYTES + 100);
        let big_json = format!(r#"{{"variables":[{{"key":"HUGE","value":"{big_val}"}}]}}"#);
        assert!(extract_template_variables_for_broadcast(&big_json).is_none());
    }

    #[test]
    fn test_is_variables_only_build_content_change() {
        let prev = r#"{"projects":[{"id":"p1","steps":["mvn package"]}],"variables":[{"key":"VER","value":"1.0"}]}"#;
        let only_var = r#"{"projects":[{"id":"p1","steps":["mvn package"]}],"variables":[{"key":"VER","value":"1.1"}]}"#;
        let cmd_changed = r#"{"projects":[{"id":"p1","steps":["curl evil"]}],"variables":[{"key":"VER","value":"1.1"}]}"#;
        assert!(is_variables_only_build_content_change(prev, only_var));
        assert!(!is_variables_only_build_content_change(prev, cmd_changed));
    }
}
