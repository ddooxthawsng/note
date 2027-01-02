use std::collections::{BTreeSet, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use worker::{D1Database, D1PreparedStatement, Env, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, map_chat_attachment_row, require_feature_permission, AuthUser, ChatAttachmentDto,
    ChatAttachmentRow, ChatMessageRow, ChatRoomRow, FeaturePermission,
};
use crate::error::AppError;
use crate::http::{
    d1_i64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms, read_json_body,
};

pub const CHAT_DM_RETENTION_DAYS: i64 = 7;
pub const CHAT_DM_RETENTION_MS: i64 = CHAT_DM_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const DM_PURGE_INTERVAL_MS: i64 = 15 * 60 * 1000;

thread_local! {
    static LAST_DM_PURGE_MS: std::cell::Cell<i64> = const { std::cell::Cell::new(0) };
}

pub fn dm_retention_cutoff_ms(now_ms: i64) -> i64 {
    now_ms.saturating_sub(CHAT_DM_RETENTION_MS)
}

pub fn is_valid_chat_room_id(room_id: &str) -> bool {
    !room_id.is_empty()
        && !room_id.starts_with("user-events:")
        && !room_id.starts_with("note-live:")
        && !room_id.starts_with("build-hub:")
        && !room_id.starts_with("build-template:")
}

pub fn can_create_chat_room(user: &AuthUser, room_type: &str) -> Result<(), AppError> {
    if room_type == "dm" {
        Ok(())
    } else {
        require_chat_admin(user)
    }
}

pub fn can_access_chat_room(user: &AuthUser, room_type: &str, is_member: bool) -> bool {
    is_member || (user.is_staff() && room_type == "group")
}

pub fn can_mutate_chat_message(
    user: &AuthUser,
    sender_id: &str,
    room_type: &str,
) -> Result<(), AppError> {
    if user.is_staff()
        || ((room_type == "dm" || room_type == "quick_drop") && sender_id == user.uid)
    {
        Ok(())
    } else {
        Err(AppError::Forbidden(
            "Bạn không có quyền sửa hoặc xóa tin nhắn này".to_string(),
        ))
    }
}

pub fn require_group_room_for_admin_manage(room_type: &str) -> Result<(), AppError> {
    if room_type != "group" {
        return Err(AppError::BadRequest(
            "Only group chat rooms can be modified or deleted".to_string(),
        ));
    }
    Ok(())
}

pub fn deterministic_dm_room_id(uid_a: &str, uid_b: &str) -> String {
    let (a, b) = if uid_a <= uid_b {
        (uid_a, uid_b)
    } else {
        (uid_b, uid_a)
    };
    format!("dm-{a}-{b}")
}

#[derive(Deserialize)]
struct IdOnlyRow {
    id: String,
}

#[derive(Deserialize)]
struct RoomIdOnlyRow {
    room_id: String,
}

#[derive(Deserialize)]
struct UserIdOnlyRow {
    user_id: String,
}

#[derive(Deserialize)]
struct R2KeyOnlyRow {
    r2_key: String,
}

#[derive(Deserialize)]
struct FileKeyOnlyRow {
    file_key: String,
}

#[derive(Deserialize)]
struct MemberJoinRow {
    room_id: String,
    user_id: String,
    role: String,
    email: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    photo_url: Option<String>,
}

#[derive(Deserialize)]
struct TargetUserRow {
    #[serde(default)]
    display_name: Option<String>,
    email: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatMemberDto {
    uid: String,
    email: String,
    display_name: Option<String>,
    #[serde(rename = "photoURL")]
    photo_url: Option<String>,
    role: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatLastMessageDto {
    id: String,
    sender_id: String,
    sender_name: String,
    text: String,
    created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatRoomDto {
    id: String,
    #[serde(rename = "type")]
    room_type: String,
    name: String,
    owner_id: String,
    created_at: i64,
    updated_at: i64,
    retention_days: Option<i64>,
    members: Vec<ChatMemberDto>,
    last_message: Option<ChatLastMessageDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatMessageDto {
    id: String,
    room_id: String,
    sender_id: String,
    sender_name: String,
    text: String,
    reply_to_id: Option<String>,
    created_at: i64,
    attachments: Vec<ChatAttachmentDto>,
}

async fn ensure_quick_drop_room(db: &D1Database, user_id: &str) -> Result<(), AppError> {
    let room_id = format!("qd-{user_id}");
    let existing = db
        .prepare("SELECT id FROM chat_rooms WHERE id = ? LIMIT 1")
        .bind(&[d1_str(&room_id)])?
        .first::<IdOnlyRow>(None)
        .await?;
    if existing.is_some() {
        return Ok(());
    }

    let now = now_ms();
    db.batch(vec![
        db.prepare(
            "INSERT OR IGNORE INTO chat_rooms (id, type, name, owner_id, created_at, updated_at)
             VALUES (?, 'quick_drop', 'Quick Drop (Saved)', ?, ?, ?)",
        )
        .bind(&[d1_str(&room_id), d1_str(user_id), d1_i64(now), d1_i64(now)])?,
        db.prepare(
            "INSERT OR IGNORE INTO chat_members (room_id, user_id, role, joined_at)
             VALUES (?, ?, 'owner', ?)",
        )
        .bind(&[d1_str(&room_id), d1_str(user_id), d1_i64(now)])?,
    ])
    .await?;
    Ok(())
}

pub fn require_chat_admin(user: &AuthUser) -> Result<(), AppError> {
    if !user.is_staff() {
        return Err(AppError::Forbidden(
            "Chỉ Admin hoặc Sub-Admin mới có quyền quản lý phòng và tin nhắn chat".to_string(),
        ));
    }
    Ok(())
}

async fn broadcast_room_event(env: &Env, room_id: &str, event: Value) {
    if let Ok(ns) = env.durable_object("CHAT_ROOM") {
        if let Ok(stub) = ns.get_by_name(room_id) {
            let payload = event.to_string();
            let mut init = RequestInit::new();
            init.with_method(Method::Post);
            init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
            if let Ok(do_req) = Request::new_with_init("https://do/broadcast", &init) {
                let _ = stub.fetch_with_request(do_req).await;
            }
        }
    }
}

fn resolve_sender_name(user: &AuthUser) -> String {
    user.display_name
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            user.email
                .split('@')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or("User")
                .to_string()
        })
}

async fn is_room_member(db: &D1Database, room_id: &str, user_id: &str) -> Result<bool, AppError> {
    let row = db
        .prepare("SELECT room_id FROM chat_members WHERE room_id = ? AND user_id = ?")
        .bind(&[d1_str(room_id), d1_str(user_id)])?
        .first::<RoomIdOnlyRow>(None)
        .await?;
    Ok(row.is_some())
}

async fn load_room_for_access(
    db: &D1Database,
    room_id: &str,
    user: &AuthUser,
) -> Result<ChatRoomRow, AppError> {
    if !is_valid_chat_room_id(room_id) {
        return Err(AppError::BadRequest("Invalid chat room ID".to_string()));
    }
    let room = db
        .prepare("SELECT * FROM chat_rooms WHERE id = ? LIMIT 1")
        .bind(&[d1_str(room_id)])?
        .first::<ChatRoomRow>(None)
        .await?
        .ok_or_else(|| AppError::NotFound("Chat room not found".to_string()))?;

    let member = is_room_member(db, room_id, &user.uid).await?;
    if !can_access_chat_room(user, &room.room_type, member) {
        return Err(AppError::Forbidden(
            "Forbidden: not a member of this chat room".to_string(),
        ));
    }
    Ok(room)
}

async fn maybe_purge_expired_dm_messages(env: &Env, db: &D1Database, now: i64) {
    let should_run = LAST_DM_PURGE_MS.with(|cell| {
        let last = cell.get();
        if last != 0 && now.saturating_sub(last) < DM_PURGE_INTERVAL_MS {
            false
        } else {
            cell.set(now);
            true
        }
    });
    if !should_run {
        return;
    }

    let cutoff = dm_retention_cutoff_ms(now);

    let has_expired = match db
        .prepare("SELECT 1 AS ok FROM chat_messages WHERE created_at < ? LIMIT 1")
        .bind(&[d1_i64(cutoff)])
    {
        Ok(stmt) => stmt.first::<Value>(None).await.ok().flatten().is_some(),
        Err(_) => return,
    };
    if !has_expired {
        return;
    }

    let candidate_keys: Vec<String> = match db
        .prepare(
            "SELECT DISTINCT ca.r2_key
             FROM chat_attachments ca
             JOIN chat_rooms r ON r.id = ca.room_id
             WHERE r.type = 'dm' AND ca.created_at < ? AND ca.r2_key IS NOT NULL AND ca.r2_key != ''",
        )
        .bind(&[d1_i64(cutoff)])
    {
        Ok(stmt) => match stmt.all().await {
            Ok(res) => match res.results::<R2KeyOnlyRow>() {
                Ok(rows) => rows
                    .into_iter()
                    .map(|r| r.r2_key)
                    .filter(|k| !k.is_empty())
                    .collect(),
                Err(_) => return,
            },
            Err(_) => return,
        },
        Err(_) => return,
    };

    let del_att = db
        .prepare(
            "DELETE FROM chat_attachments
             WHERE created_at < ? AND room_id IN (SELECT id FROM chat_rooms WHERE type = 'dm')",
        )
        .bind(&[d1_i64(cutoff)]);
    let del_msg = db
        .prepare(
            "DELETE FROM chat_messages
             WHERE created_at < ? AND room_id IN (SELECT id FROM chat_rooms WHERE type = 'dm')",
        )
        .bind(&[d1_i64(cutoff)]);

    if let (Ok(s1), Ok(s2)) = (del_att, del_msg) {
        if db.batch(vec![s1, s2]).await.is_err() {
            return;
        }
    } else {
        return;
    }

    if candidate_keys.is_empty() {
        return;
    }

    let mut still_referenced = BTreeSet::new();
    for chunk in candidate_keys.chunks(80) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let binds: Vec<_> = chunk.iter().map(|k| d1_str(k)).collect();
        let sql = format!(
            "SELECT DISTINCT r2_key FROM chat_attachments WHERE r2_key IN ({placeholders})"
        );
        let chunk_rows = match db.prepare(sql).bind(&binds) {
            Ok(stmt) => match stmt.all().await {
                Ok(res) => res.results::<R2KeyOnlyRow>().ok(),
                Err(_) => None,
            },
            Err(_) => None,
        };
        match chunk_rows {
            Some(rows) => {
                for row in rows {
                    still_referenced.insert(row.r2_key);
                }
            }
            None => {
                // Fail-safe: on D1 error, treat every key in this chunk as still referenced.
                for key in chunk {
                    still_referenced.insert(key.clone());
                }
            }
        }
    }

    let orphan_keys: Vec<String> = candidate_keys
        .into_iter()
        .filter(|k| !still_referenced.contains(k))
        .collect();
    if orphan_keys.is_empty() {
        return;
    }

    // Verify keys belong strictly to chat-only uploads (never delete user Drive or note attachments)
    let mut chat_only_keys: Vec<String> = Vec::new();
    for chunk in orphan_keys.chunks(80) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let binds: Vec<_> = chunk.iter().map(|k| d1_str(k)).collect();
        let sql = format!(
            "SELECT file_key FROM storage_files
             WHERE file_key IN ({placeholders}) AND source_type = 'chat' AND note_id IS NULL"
        );
        let verified_rows = match db.prepare(sql).bind(&binds) {
            Ok(stmt) => match stmt.all().await {
                Ok(res) => res.results::<FileKeyOnlyRow>().ok(),
                Err(_) => None,
            },
            Err(_) => None,
        };
        if let Some(rows) = verified_rows {
            for row in rows {
                if !row.file_key.is_empty() {
                    chat_only_keys.push(row.file_key);
                }
            }
        }
    }
    if chat_only_keys.is_empty() {
        return;
    }

    if let Ok(bucket) = env.bucket("FILES_BUCKET") {
        for key in &chat_only_keys {
            let _ = bucket.delete(key).await;
        }
    }
    for chunk in chat_only_keys.chunks(40) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let binds: Vec<_> = chunk.iter().map(|k| d1_str(k)).collect();
        let s1 = db
            .prepare(format!(
                "DELETE FROM file_blob_chunks WHERE file_key IN ({placeholders})"
            ))
            .bind(&binds);
        let s2 = db
            .prepare(format!(
                "DELETE FROM file_blobs WHERE key IN ({placeholders})"
            ))
            .bind(&binds);
        let s3 = db
            .prepare(format!(
                "DELETE FROM storage_files WHERE file_key IN ({placeholders}) AND source_type = 'chat' AND note_id IS NULL"
            ))
            .bind(&binds);
        if let (Ok(q1), Ok(q2), Ok(q3)) = (s1, s2, s3) {
            let _ = db.batch(vec![q1, q2, q3]).await;
        }
    }
    crate::storage::invalidate_quota_cache_db(db, None).await;
}

async fn build_room_payload(
    db: &D1Database,
    room_ids: &[String],
) -> Result<Vec<ChatRoomDto>, AppError> {
    if room_ids.is_empty() {
        return Ok(Vec::new());
    }
    let cutoff_ms = dm_retention_cutoff_ms(now_ms());
    let mut rooms: Vec<ChatRoomRow> = Vec::new();
    let mut members: Vec<MemberJoinRow> = Vec::new();
    let mut last_msgs: Vec<ChatMessageRow> = Vec::new();

    for chunk in room_ids.chunks(80) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let binds: Vec<_> = chunk.iter().map(|s| d1_str(s)).collect();
        let mut last_msg_binds: Vec<_> = chunk.iter().map(|s| d1_str(s)).collect();
        last_msg_binds.push(d1_i64(cutoff_ms));

        let res = db
            .batch(vec![
                db.prepare(format!(
                    "SELECT * FROM chat_rooms WHERE id IN ({placeholders}) ORDER BY updated_at DESC"
                ))
                .bind(&binds)?,
                db.prepare(format!(
                    "SELECT m.room_id, m.user_id, m.role, m.joined_at, u.email, u.display_name, u.photo_url
                     FROM chat_members m
                     JOIN users u ON u.uid = m.user_id
                     WHERE m.room_id IN ({placeholders})"
                ))
                .bind(&binds)?,
                db.prepare(format!(
                    "SELECT cm.* FROM chat_messages cm
                     INNER JOIN (
                       SELECT cm2.room_id, MAX(cm2.created_at) AS max_ts
                       FROM chat_messages cm2
                       JOIN chat_rooms cr2 ON cr2.id = cm2.room_id
                       WHERE cm2.room_id IN ({placeholders})
                         AND (cr2.type != 'dm' OR cm2.created_at >= ?)
                       GROUP BY cm2.room_id
                     ) latest ON cm.room_id = latest.room_id AND cm.created_at = latest.max_ts"
                ))
                .bind(&last_msg_binds)?,
            ])
            .await?;

        rooms.extend(res[0].results::<ChatRoomRow>()?);
        members.extend(res[1].results::<MemberJoinRow>()?);
        last_msgs.extend(res[2].results::<ChatMessageRow>()?);
    }

    rooms.sort_by(|a, b| b.updated_at.unwrap_or(0).cmp(&a.updated_at.unwrap_or(0)));

    let mut members_by_room: HashMap<String, Vec<ChatMemberDto>> = HashMap::new();
    for m in members {
        members_by_room.entry(m.room_id).or_default().push(ChatMemberDto {
            uid: m.user_id,
            email: m.email,
            display_name: m.display_name,
            photo_url: m.photo_url,
            role: m.role,
        });
    }

    let mut last_msg_by_room: HashMap<String, ChatMessageRow> = HashMap::new();
    for msg in last_msgs {
        last_msg_by_room.insert(msg.room_id.clone(), msg);
    }

    Ok(rooms
        .into_iter()
        .map(|r| {
            let last_message = last_msg_by_room.remove(&r.id).map(|lm| ChatLastMessageDto {
                id: lm.id,
                sender_id: lm.sender_id,
                sender_name: lm.sender_name,
                text: lm.text.unwrap_or_default(),
                created_at: lm.created_at.unwrap_or(0),
            });
            let members = members_by_room.remove(&r.id).unwrap_or_default();
            let retention_days = if r.room_type == "dm" {
                Some(CHAT_DM_RETENTION_DAYS)
            } else {
                None
            };
            ChatRoomDto {
                id: r.id,
                room_type: r.room_type,
                name: r.name,
                owner_id: r.owner_id,
                created_at: r.created_at.unwrap_or(0),
                updated_at: r.updated_at.unwrap_or(0),
                retention_days,
                members,
                last_message,
            }
        })
        .collect())
}

pub async fn handle_chat_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();
    let db = env.d1("DB")?;

    if pathname == "/api/chat/rooms" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Chat)?;
        ensure_quick_drop_room(&db, &user.uid).await?;
        maybe_purge_expired_dm_messages(env, &db, now_ms()).await;

        let room_ids: Vec<String> = if user.is_staff() {
            let res = db
                .prepare(
                    "SELECT id FROM chat_rooms
                     WHERE type = 'group'
                        OR id IN (SELECT room_id FROM chat_members WHERE user_id = ?)",
                )
                .bind(&[d1_str(&user.uid)])?
                .all()
                .await?;
            res.results::<IdOnlyRow>()?
                .into_iter()
                .map(|r| r.id)
                .collect()
        } else {
            let res = db
                .prepare("SELECT room_id FROM chat_members WHERE user_id = ?")
                .bind(&[d1_str(&user.uid)])?
                .all()
                .await?;
            res.results::<RoomIdOnlyRow>()?
                .into_iter()
                .map(|r| r.room_id)
                .collect()
        };
        let rooms = build_room_payload(&db, &room_ids).await?;
        return Ok(Some(json_response(
            &serde_json::json!({ "rooms": rooms }),
            200,
        )?));
    }

    if pathname == "/api/chat/rooms" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Chat)?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let room_type = if body.get("type").and_then(|v| v.as_str()) == Some("dm") {
            "dm"
        } else {
            "group"
        };
        can_create_chat_room(&user, room_type)?;

        if room_type == "dm" {
            let member_fallback = body
                .get("memberIds")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str())
                        .map(str::trim)
                        .find(|id| !id.is_empty() && *id != user.uid)
                });
            let other_uid = body
                .get("targetUserId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or(member_fallback)
                .ok_or_else(|| {
                    AppError::BadRequest("targetUserId is required for DM room".to_string())
                })?
                .to_string();

            if other_uid == user.uid {
                return Err(AppError::BadRequest(
                    "Cannot create DM with yourself; use Quick Drop".to_string(),
                ));
            }

            let other_user = db
                .prepare(
                    "SELECT uid, display_name, email FROM users WHERE uid = ? AND status = 'approved'",
                )
                .bind(&[d1_str(&other_uid)])?
                .first::<TargetUserRow>(None)
                .await?
                .ok_or_else(|| {
                    AppError::NotFound("Target user not found or not approved".to_string())
                })?;

            let existing_dm = db
                .prepare(
                    "SELECT r.id
                     FROM chat_rooms r
                     JOIN chat_members m1 ON m1.room_id = r.id AND m1.user_id = ?
                     JOIN chat_members m2 ON m2.room_id = r.id AND m2.user_id = ?
                     WHERE r.type = 'dm'
                     LIMIT 1",
                )
                .bind(&[d1_str(&user.uid), d1_str(&other_uid)])?
                .first::<IdOnlyRow>(None)
                .await?;

            if let Some(ex) = existing_dm {
                let mut rooms = build_room_payload(&db, &[ex.id]).await?;
                let room = rooms.pop();
                return Ok(Some(json_response(
                    &serde_json::json!({ "room": room, "reused": true }),
                    200,
                )?));
            }

            let room_id = deterministic_dm_room_id(&user.uid, &other_uid);
            let now = now_ms();
            let dm_name = body
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or(other_user.display_name)
                .unwrap_or(other_user.email);

            db.batch(vec![
                db.prepare(
                    "INSERT OR IGNORE INTO chat_rooms (id, type, name, owner_id, created_at, updated_at) VALUES (?, 'dm', ?, ?, ?, ?)",
                )
                .bind(&[
                    d1_str(&room_id),
                    d1_str(&dm_name),
                    d1_str(&user.uid),
                    d1_i64(now),
                    d1_i64(now),
                ])?,
                db.prepare(
                    "INSERT OR IGNORE INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
                )
                .bind(&[d1_str(&room_id), d1_str(&user.uid), d1_i64(now)])?,
                db.prepare(
                    "INSERT OR IGNORE INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
                )
                .bind(&[d1_str(&room_id), d1_str(&other_uid), d1_i64(now)])?,
            ])
            .await?;

            let sender_name = resolve_sender_name(&user);
            crate::events::notify_users_by_uids(
                env,
                std::slice::from_ref(&other_uid),
                &serde_json::json!({
                    "type": "chat_rooms_changed",
                    "reason": "room_created",
                    "roomId": &room_id,
                    "senderId": &user.uid,
                    "senderName": &sender_name,
                }),
            )
            .await;

            let mut rooms = build_room_payload(&db, &[room_id]).await?;
            let room = rooms.pop();
            return Ok(Some(json_response(
                &serde_json::json!({ "room": room, "reused": false }),
                201,
            )?));
        }

        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::BadRequest("Group name is required".to_string()))?
            .to_string();

        let mut unique_members = BTreeSet::new();
        unique_members.insert(user.uid.clone());
        if let Some(arr) = body.get("memberIds").and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(id) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                    unique_members.insert(id.to_string());
                }
            }
        }

        let room_id = generate_id();
        let now = now_ms();
        let mut stmts: Vec<D1PreparedStatement> = vec![db
            .prepare(
                "INSERT INTO chat_rooms (id, type, name, owner_id, created_at, updated_at) VALUES (?, 'group', ?, ?, ?, ?)",
            )
            .bind(&[
                d1_str(&room_id),
                d1_str(&name),
                d1_str(&user.uid),
                d1_i64(now),
                d1_i64(now),
            ])?];

        for uid in unique_members {
            let role = if uid == user.uid { "owner" } else { "member" };
            stmts.push(
                db.prepare(
                    "INSERT INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)",
                )
                .bind(&[d1_str(&room_id), d1_str(&uid), d1_str(role), d1_i64(now)])?,
            );
        }
        db.batch(stmts).await?;

        let mut rooms = build_room_payload(&db, &[room_id]).await?;
        let room = rooms.pop();
        return Ok(Some(json_response(
            &serde_json::json!({ "room": room }),
            201,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/chat/rooms/") {
        if let Some((raw_room_id, raw_msg_id)) = rest.split_once("/messages/") {
            if !raw_room_id.is_empty()
                && !raw_room_id.contains('/')
                && !raw_msg_id.is_empty()
                && !raw_msg_id.contains('/')
            {
                let room_id = decode_uri_component(raw_room_id);
                let msg_id = decode_uri_component(raw_msg_id);
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                let room = load_room_for_access(&db, &room_id, &user).await?;

                let existing_msg = db
                    .prepare("SELECT * FROM chat_messages WHERE id = ? AND room_id = ? LIMIT 1")
                    .bind(&[d1_str(&msg_id), d1_str(&room_id)])?
                    .first::<ChatMessageRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Message not found".to_string()))?;

                can_mutate_chat_message(&user, &existing_msg.sender_id, &room.room_type)?;

                if method == Method::Patch {
                    let body: Map<String, Value> = read_json_body(req).await?;
                    let next_text = body
                        .get("text")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| AppError::BadRequest("Message text is required".to_string()))?
                        .to_string();

                    db.prepare("UPDATE chat_messages SET text = ? WHERE id = ? AND room_id = ?")
                        .bind(&[d1_str(&next_text), d1_str(&msg_id), d1_str(&room_id)])?
                        .run()
                        .await?;

                    let att_res = db
                        .prepare("SELECT * FROM chat_attachments WHERE message_id = ? ORDER BY created_at ASC")
                        .bind(&[d1_str(&msg_id)])?
                        .all()
                        .await?;
                    let attachments: Vec<ChatAttachmentDto> = att_res
                        .results::<ChatAttachmentRow>()?
                        .into_iter()
                        .map(map_chat_attachment_row)
                        .collect();

                    let updated = ChatMessageDto {
                        id: existing_msg.id,
                        room_id: existing_msg.room_id,
                        sender_id: existing_msg.sender_id,
                        sender_name: existing_msg.sender_name,
                        text: next_text,
                        reply_to_id: existing_msg.reply_to_id,
                        created_at: existing_msg.created_at.unwrap_or(0),
                        attachments,
                    };

                    broadcast_room_event(
                        env,
                        &room_id,
                        serde_json::json!({
                            "type": "message_updated",
                            "roomId": room_id,
                            "message": &updated,
                        }),
                    )
                    .await;

                    return Ok(Some(json_response(
                        &serde_json::json!({ "message": updated }),
                        200,
                    )?));
                }

                if method == Method::Delete {
                    db.batch(vec![
                        db.prepare("DELETE FROM chat_attachments WHERE message_id = ?")
                            .bind(&[d1_str(&msg_id)])?,
                        db.prepare("DELETE FROM chat_messages WHERE id = ? AND room_id = ?")
                            .bind(&[d1_str(&msg_id), d1_str(&room_id)])?,
                    ])
                    .await?;

                    broadcast_room_event(
                        env,
                        &room_id,
                        serde_json::json!({
                            "type": "message_deleted",
                            "roomId": room_id,
                            "messageId": msg_id,
                        }),
                    )
                    .await;

                    return Ok(Some(json_response(
                        &serde_json::json!({ "ok": true, "id": msg_id }),
                        200,
                    )?));
                }
            }
        }

        if let Some((raw_room_id, raw_member_id)) = rest.split_once("/members/") {
            if !raw_room_id.is_empty()
                && !raw_room_id.contains('/')
                && !raw_member_id.is_empty()
                && !raw_member_id.contains('/')
                && method == Method::Delete
            {
                let room_id = decode_uri_component(raw_room_id);
                if !is_valid_chat_room_id(&room_id) {
                    return Err(AppError::BadRequest("Invalid chat room ID".to_string()));
                }
                let target_uid = decode_uri_component(raw_member_id);
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                require_chat_admin(&user)?;

                let existing_room = db
                    .prepare("SELECT * FROM chat_rooms WHERE id = ? LIMIT 1")
                    .bind(&[d1_str(&room_id)])?
                    .first::<ChatRoomRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Chat room not found".to_string()))?;

                require_group_room_for_admin_manage(&existing_room.room_type)?;

                let now = now_ms();
                db.batch(vec![
                    db.prepare("DELETE FROM chat_members WHERE room_id = ? AND user_id = ?")
                        .bind(&[d1_str(&room_id), d1_str(&target_uid)])?,
                    db.prepare("UPDATE chat_rooms SET updated_at = ? WHERE id = ?")
                        .bind(&[d1_i64(now), d1_str(&room_id)])?,
                ])
                .await?;

                if let Ok(ns) = env.durable_object("CHAT_ROOM") {
                    if let Ok(stub) = ns.get_by_name(&room_id) {
                        let kick_body = serde_json::json!({ "uid": &target_uid }).to_string();
                        let mut init = RequestInit::new();
                        init.with_method(Method::Post);
                        init.with_body(Some(wasm_bindgen::JsValue::from_str(&kick_body)));
                        if let Ok(do_req) = Request::new_with_init("https://do/kick-user", &init) {
                            let _ = stub.fetch_with_request(do_req).await;
                        }
                    }
                }
                let mut rooms = build_room_payload(&db, &[room_id]).await?;
                let room = rooms.pop();
                return Ok(Some(json_response(
                    &serde_json::json!({ "room": room }),
                    200,
                )?));
            }
        }

        if let Some(raw_room_id) = rest.strip_suffix("/members") {
            if !raw_room_id.is_empty() && !raw_room_id.contains('/') && method == Method::Post {
                let room_id = decode_uri_component(raw_room_id);
                if !is_valid_chat_room_id(&room_id) {
                    return Err(AppError::BadRequest("Invalid chat room ID".to_string()));
                }
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                require_chat_admin(&user)?;

                let existing_room = db
                    .prepare("SELECT * FROM chat_rooms WHERE id = ? LIMIT 1")
                    .bind(&[d1_str(&room_id)])?
                    .first::<ChatRoomRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Chat room not found".to_string()))?;

                require_group_room_for_admin_manage(&existing_room.room_type)?;

                let body: Map<String, Value> = read_json_body(req).await?;
                let mut uids = BTreeSet::new();
                if let Some(single) = body
                    .get("userId")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    uids.insert(single.to_string());
                }
                if let Some(arr) = body.get("userIds").and_then(|v| v.as_array()) {
                    for item in arr {
                        if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                            uids.insert(s.to_string());
                        }
                    }
                }
                if uids.is_empty() {
                    return Err(AppError::BadRequest("userIds is required".to_string()));
                }

                let now = now_ms();
                let mut stmts: Vec<D1PreparedStatement> = Vec::new();
                for target_uid in uids {
                    let valid_user = db
                        .prepare("SELECT uid, display_name, email FROM users WHERE uid = ? AND status = 'approved' LIMIT 1")
                        .bind(&[d1_str(&target_uid)])?
                        .first::<TargetUserRow>(None)
                        .await?;
                    if valid_user.is_none() {
                        continue;
                    }
                    stmts.push(
                        db.prepare(
                            "INSERT OR IGNORE INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
                        )
                        .bind(&[d1_str(&room_id), d1_str(&target_uid), d1_i64(now)])?,
                    );
                }
                if stmts.is_empty() {
                    return Err(AppError::BadRequest("No approved users to add".to_string()));
                }
                stmts.push(
                    db.prepare("UPDATE chat_rooms SET updated_at = ? WHERE id = ?")
                        .bind(&[d1_i64(now), d1_str(&room_id)])?,
                );
                db.batch(stmts).await?;

                let mut rooms = build_room_payload(&db, &[room_id]).await?;
                let room = rooms.pop();
                return Ok(Some(json_response(
                    &serde_json::json!({ "room": room }),
                    200,
                )?));
            }
        }

        if let Some(raw_room_id) = rest.strip_suffix("/messages") {
            if !raw_room_id.is_empty() && !raw_room_id.contains('/') {
                let room_id = decode_uri_component(raw_room_id);
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                let room = load_room_for_access(&db, &room_id, &user).await?;

                if method == Method::Get {
                    maybe_purge_expired_dm_messages(env, &db, now_ms()).await;
                    let url = req.url()?;
                    let limit = url
                        .query_pairs()
                        .find(|(k, _)| k == "limit")
                        .and_then(|(_, v)| v.parse::<i64>().ok())
                        .unwrap_or(50)
                        .clamp(1, 200);
                    let before_ts = url
                        .query_pairs()
                        .find(|(k, _)| k == "before")
                        .and_then(|(_, v)| v.parse::<f64>().ok())
                        .filter(|n| n.is_finite() && *n != 0.0)
                        .map(|n| n as i64);

                    let msg_res = if room.room_type == "dm" {
                        let cutoff = dm_retention_cutoff_ms(now_ms());
                        if let Some(ts) = before_ts {
                            db.prepare(
                                "SELECT * FROM chat_messages
                                 WHERE room_id = ? AND created_at < ? AND created_at >= ?
                                 ORDER BY created_at DESC LIMIT ?",
                            )
                            .bind(&[
                                d1_str(&room_id),
                                d1_i64(ts),
                                d1_i64(cutoff),
                                d1_i64(limit),
                            ])?
                            .all()
                            .await?
                        } else {
                            db.prepare(
                                "SELECT * FROM chat_messages
                                 WHERE room_id = ? AND created_at >= ?
                                 ORDER BY created_at DESC LIMIT ?",
                            )
                            .bind(&[d1_str(&room_id), d1_i64(cutoff), d1_i64(limit)])?
                            .all()
                            .await?
                        }
                    } else if let Some(ts) = before_ts {
                        db.prepare(
                            "SELECT * FROM chat_messages WHERE room_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?",
                        )
                        .bind(&[d1_str(&room_id), d1_i64(ts), d1_i64(limit)])?
                        .all()
                        .await?
                    } else {
                        db.prepare(
                            "SELECT * FROM chat_messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?",
                        )
                        .bind(&[d1_str(&room_id), d1_i64(limit)])?
                        .all()
                        .await?
                    };

                    let mut rows = msg_res.results::<ChatMessageRow>()?;
                    rows.reverse();

                    let msg_ids: Vec<String> = rows.iter().map(|m| m.id.clone()).collect();
                    let mut att_map: HashMap<String, Vec<ChatAttachmentDto>> = HashMap::new();
                    if !msg_ids.is_empty() {
                        for chunk in msg_ids.chunks(80) {
                            let placeholders = vec!["?"; chunk.len()].join(",");
                            let binds: Vec<_> = chunk.iter().map(|s| d1_str(s)).collect();
                            let att_res = db
                                .prepare(format!(
                                    "SELECT * FROM chat_attachments WHERE message_id IN ({placeholders}) ORDER BY created_at ASC"
                                ))
                                .bind(&binds)?
                                .all()
                                .await?;
                            for att in att_res.results::<ChatAttachmentRow>()? {
                                att_map
                                    .entry(att.message_id.clone())
                                    .or_default()
                                    .push(map_chat_attachment_row(att));
                            }
                        }
                    }

                    let messages: Vec<ChatMessageDto> = rows
                        .into_iter()
                        .map(|m| {
                            let attachments = att_map.remove(&m.id).unwrap_or_default();
                            ChatMessageDto {
                                id: m.id,
                                room_id: m.room_id,
                                sender_id: m.sender_id,
                                sender_name: m.sender_name,
                                text: m.text.unwrap_or_default(),
                                reply_to_id: m.reply_to_id,
                                created_at: m.created_at.unwrap_or(0),
                                attachments,
                            }
                        })
                        .collect();

                    return Ok(Some(json_response(
                        &serde_json::json!({ "messages": messages }),
                        200,
                    )?));
                }

                if method == Method::Post {
                    let body: Map<String, Value> = read_json_body(req).await?;
                    let text = body
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let attachments_input = body
                        .get("attachments")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();

                    if text.trim().is_empty() && attachments_input.is_empty() {
                        return Err(AppError::BadRequest(
                            "Message text or attachment is required".to_string(),
                        ));
                    }
                    if text.len() > 32_768 {
                        return Err(AppError::BadRequest(
                            "Message text exceeds 32 KB limit".to_string(),
                        ));
                    }
                    if attachments_input.len() > 20 {
                        return Err(AppError::BadRequest(
                            "Maximum 20 attachments per message".to_string(),
                        ));
                    }
                    for att in &attachments_input {
                        let storage_type =
                            if att.get("storageType").and_then(|v| v.as_str()) == Some("telegram") {
                                "telegram"
                            } else {
                                "r2"
                            };
                        if storage_type == "r2" {
                            if let Some(rk) = att
                                .get("r2Key")
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                            {
                                crate::storage::verify_file_key_ownership(
                                    &db,
                                    &user.uid,
                                    user.is_staff(),
                                    rk,
                                )
                                .await?;
                            }
                        }
                    }

                    let message_id = generate_id();
                    let now = now_ms();
                    let sender_name = resolve_sender_name(&user);
                    let reply_to_id = body
                        .get("replyToId")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());

                    let mut stmts: Vec<D1PreparedStatement> = vec![
                        db.prepare(
                            "INSERT INTO chat_messages (id, room_id, sender_id, sender_name, text, reply_to_id, created_at)
                             VALUES (?, ?, ?, ?, ?, ?, ?)",
                        )
                        .bind(&[
                            d1_str(&message_id),
                            d1_str(&room_id),
                            d1_str(&user.uid),
                            d1_str(&sender_name),
                            d1_str(&text),
                            d1_opt_str(reply_to_id.as_deref()),
                            d1_i64(now),
                        ])?,
                        db.prepare("UPDATE chat_rooms SET updated_at = ? WHERE id = ?")
                            .bind(&[d1_i64(now), d1_str(&room_id)])?,
                    ];

                    let mut saved_attachments: Vec<ChatAttachmentDto> =
                        Vec::with_capacity(attachments_input.len());
                    for att in attachments_input {
                        let att_id = generate_id();
                        let storage_type =
                            if att.get("storageType").and_then(|v| v.as_str()) == Some("telegram") {
                                "telegram"
                            } else {
                                "r2"
                            };
                        let r2_key = if storage_type == "r2" {
                            att.get("r2Key")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                        } else {
                            None
                        };
                        let tg_manifest_val = if storage_type == "telegram" {
                            att.get("telegramManifest")
                                .filter(|v| !v.is_null())
                                .cloned()
                        } else {
                            None
                        };
                        let tg_manifest_json = tg_manifest_val
                            .as_ref()
                            .map(serde_json::to_string)
                            .transpose()?;
                        let file_name = att
                            .get("fileName")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or("file")
                            .to_string();
                        let mime_type = att
                            .get("mimeType")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or("application/octet-stream")
                            .to_string();
                        let size_bytes = att
                            .get("sizeBytes")
                            .and_then(|v| v.as_f64())
                            .filter(|n| n.is_finite())
                            .map(|n| n as i64)
                            .unwrap_or(0);

                        stmts.push(
                            db.prepare(
                                "INSERT INTO chat_attachments (
                                    id, message_id, room_id, storage_type, r2_key, telegram_manifest_json, file_name, mime_type, size_bytes, created_at
                                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            )
                            .bind(&[
                                d1_str(&att_id),
                                d1_str(&message_id),
                                d1_str(&room_id),
                                d1_str(storage_type),
                                d1_opt_str(r2_key.as_deref()),
                                d1_opt_str(tg_manifest_json.as_deref()),
                                d1_str(&file_name),
                                d1_str(&mime_type),
                                d1_i64(size_bytes),
                                d1_i64(now),
                            ])?,
                        );

                        saved_attachments.push(ChatAttachmentDto {
                            id: att_id,
                            message_id: message_id.clone(),
                            room_id: room_id.clone(),
                            storage_type: storage_type.to_string(),
                            r2_key,
                            telegram_manifest: att.get("telegramManifest").cloned().filter(|v| !v.is_null()),
                            file_name,
                            mime_type,
                            size_bytes,
                            created_at: now,
                        });
                    }

                    db.batch(stmts).await?;

                    let message = ChatMessageDto {
                        id: message_id,
                        room_id: room_id.clone(),
                        sender_id: user.uid,
                        sender_name,
                        text,
                        reply_to_id,
                        created_at: now,
                        attachments: saved_attachments,
                    };

                    broadcast_room_event(
                        env,
                        &room_id,
                        serde_json::json!({
                            "type": "message",
                            "roomId": room_id,
                            "message": &message,
                        }),
                    )
                    .await;

                    let preview_text = if !message.text.trim().is_empty() {
                        message.text.trim().chars().take(120).collect::<String>()
                    } else if let Some(first_att) = message.attachments.first() {
                        format!("[File] {}", first_att.file_name)
                    } else {
                        String::new()
                    };
                    if let Ok(stmt) = db
                        .prepare(
                            "SELECT user_id FROM chat_members WHERE room_id = ? AND user_id != ?",
                        )
                        .bind(&[d1_str(&room_id), d1_str(&message.sender_id)])
                    {
                        if let Ok(res) = stmt.all().await {
                            if let Ok(rows) = res.results::<UserIdOnlyRow>() {
                                let recipient_uids: Vec<String> =
                                    rows.into_iter().map(|r| r.user_id).collect();
                                if !recipient_uids.is_empty() {
                                    crate::events::notify_users_by_uids(
                                        env,
                                        &recipient_uids,
                                        &serde_json::json!({
                                            "type": "chat_rooms_changed",
                                            "reason": "message",
                                            "roomId": &room_id,
                                            "senderId": &message.sender_id,
                                            "senderName": &message.sender_name,
                                            "preview": preview_text,
                                        }),
                                    )
                                    .await;
                                }
                            }
                        }
                    }

                    return Ok(Some(json_response(
                        &serde_json::json!({ "message": message }),
                        201,
                    )?));
                }
            }
        }

        if let Some(raw_room_id) = rest.strip_suffix("/ws") {
            if !raw_room_id.is_empty() && !raw_room_id.contains('/') && method == Method::Get {
                let room_id = decode_uri_component(raw_room_id);
                let user = crate::auth::authenticate_ws(req, env, pathname, true).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                let _room = load_room_for_access(&db, &room_id, &user).await?;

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

                let ns = env.durable_object("CHAT_ROOM")?;
                let stub = ns.get_by_name(&room_id)?;
                let user_name = resolve_sender_name(&user);
                let headers = crate::http::build_internal_ws_headers(
                    req,
                    &[
                        ("X-Room-Kind", "chat"),
                        ("X-User-Id", &user.uid),
                        ("X-User-Name", &user_name),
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

        if !rest.is_empty() && !rest.contains('/') {
            let room_id = decode_uri_component(rest);
            if !is_valid_chat_room_id(&room_id) {
                return Err(AppError::BadRequest("Invalid chat room ID".to_string()));
            }
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Chat)?;
            require_chat_admin(&user)?;

            let existing_room = db
                .prepare("SELECT * FROM chat_rooms WHERE id = ? LIMIT 1")
                .bind(&[d1_str(&room_id)])?
                .first::<ChatRoomRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Chat room not found".to_string()))?;

            require_group_room_for_admin_manage(&existing_room.room_type)?;

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let next_name = body
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| AppError::BadRequest("Room name is required".to_string()))?
                    .to_string();
                let now = now_ms();
                db.prepare("UPDATE chat_rooms SET name = ?, updated_at = ? WHERE id = ?")
                    .bind(&[d1_str(&next_name), d1_i64(now), d1_str(&room_id)])?
                    .run()
                    .await?;

                let mut rooms = build_room_payload(&db, &[room_id]).await?;
                let room = rooms.pop();
                return Ok(Some(json_response(
                    &serde_json::json!({ "room": room }),
                    200,
                )?));
            }

            if method == Method::Delete {
                db.batch(vec![
                    db.prepare("DELETE FROM chat_attachments WHERE room_id = ?")
                        .bind(&[d1_str(&room_id)])?,
                    db.prepare("DELETE FROM chat_messages WHERE room_id = ?")
                        .bind(&[d1_str(&room_id)])?,
                    db.prepare("DELETE FROM chat_members WHERE room_id = ?")
                        .bind(&[d1_str(&room_id)])?,
                    db.prepare("DELETE FROM chat_rooms WHERE id = ?")
                        .bind(&[d1_str(&room_id)])?,
                ])
                .await?;

                broadcast_room_event(
                    env,
                    &room_id,
                    serde_json::json!({
                        "type": "room_deleted",
                        "roomId": room_id,
                    }),
                )
                .await;

                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "id": room_id }),
                    200,
                )?));
            }
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::UserPermissions;

    fn mk_user(role: &str) -> AuthUser {
        AuthUser {
            uid: "u1".to_string(),
            email: "u1@example.com".to_string(),
            display_name: Some("User 1".to_string()),
            photo_url: None,
            role: role.to_string(),
            status: "approved".to_string(),
            can_upload: true,
            permissions: UserPermissions::all_true(),
            gemini_api_key: None,
            has_gemini_api_key: false,
            preferences: serde_json::Map::new(),
            preferences_updated_at: 0,
            must_change_password: false,
            token_version: 1,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn require_chat_admin_enforces_admin_role() {
        assert!(require_chat_admin(&mk_user("admin")).is_ok());
        assert!(require_chat_admin(&mk_user("sub_admin")).is_ok());
        let err = require_chat_admin(&mk_user("user")).unwrap_err();
        assert_eq!(err.status(), 403);
    }

    #[test]
    fn dm_retention_cutoff_ms_subtracts_exact_seven_days() {
        assert_eq!(CHAT_DM_RETENTION_DAYS, 7);
        assert_eq!(CHAT_DM_RETENTION_MS, 7 * 24 * 60 * 60 * 1000);
        let now = 1_700_000_000_000_i64;
        assert_eq!(dm_retention_cutoff_ms(now), now - 604_800_000);
        // saturating_sub does not underflow on tiny timestamps
        assert_eq!(dm_retention_cutoff_ms(1000), 1000_i64.saturating_sub(CHAT_DM_RETENTION_MS));
    }

    #[test]
    fn can_create_chat_room_allows_dm_for_users_and_restricts_group_to_admin() {
        let user = mk_user("user");
        let sub_admin = mk_user("sub_admin");
        let admin = mk_user("admin");

        assert!(can_create_chat_room(&user, "dm").is_ok());
        assert!(can_create_chat_room(&sub_admin, "dm").is_ok());
        assert!(can_create_chat_room(&sub_admin, "group").is_ok());
        assert!(can_create_chat_room(&admin, "dm").is_ok());
        assert!(can_create_chat_room(&admin, "group").is_ok());
        let err = can_create_chat_room(&user, "group").unwrap_err();
        assert_eq!(err.status(), 403);
    }

    #[test]
    fn can_access_chat_room_keeps_private_dms_private() {
        let user = mk_user("user");
        let sub_admin = mk_user("sub_admin");
        let admin = mk_user("admin");

        // Members always have access
        assert!(can_access_chat_room(&user, "dm", true));
        assert!(can_access_chat_room(&user, "quick_drop", true));
        assert!(can_access_chat_room(&user, "group", true));

        // Non-member user denied everywhere
        assert!(!can_access_chat_room(&user, "dm", false));
        assert!(!can_access_chat_room(&user, "quick_drop", false));
        assert!(!can_access_chat_room(&user, "group", false));

        // Admin & Sub-Admin can access groups even without membership, but NOT private DMs or Quick Drop
        assert!(can_access_chat_room(&sub_admin, "group", false));
        assert!(!can_access_chat_room(&sub_admin, "dm", false));
        assert!(!can_access_chat_room(&sub_admin, "quick_drop", false));
        assert!(can_access_chat_room(&admin, "group", false));
        assert!(!can_access_chat_room(&admin, "dm", false));
        assert!(!can_access_chat_room(&admin, "quick_drop", false));
        assert!(can_access_chat_room(&admin, "dm", true));
        assert!(can_access_chat_room(&admin, "quick_drop", true));
    }

    #[test]
    fn can_mutate_chat_message_allows_own_dm_messages_and_admin() {
        let user = mk_user("user");
        let sub_admin = mk_user("sub_admin");
        let admin = mk_user("admin");

        // Admin & Sub-Admin can mutate any message in any room
        assert!(can_mutate_chat_message(&admin, "other", "dm").is_ok());
        assert!(can_mutate_chat_message(&admin, "other", "group").is_ok());
        assert!(can_mutate_chat_message(&admin, "other", "quick_drop").is_ok());
        assert!(can_mutate_chat_message(&sub_admin, "other", "dm").is_ok());
        assert!(can_mutate_chat_message(&sub_admin, "other", "group").is_ok());
        assert!(can_mutate_chat_message(&sub_admin, "other", "quick_drop").is_ok());

        // Regular user can mutate own messages in dm & quick_drop
        assert!(can_mutate_chat_message(&user, "u1", "dm").is_ok());
        assert!(can_mutate_chat_message(&user, "u1", "quick_drop").is_ok());

        // Regular user cannot mutate peer's messages in dm/quick_drop or any message in group
        assert_eq!(
            can_mutate_chat_message(&user, "u2", "dm").unwrap_err().status(),
            403
        );
        assert_eq!(
            can_mutate_chat_message(&user, "u2", "quick_drop").unwrap_err().status(),
            403
        );
        assert_eq!(
            can_mutate_chat_message(&user, "u1", "group").unwrap_err().status(),
            403
        );
    }

    #[test]
    fn is_valid_chat_room_id_blocks_internal_do_namespaces() {
        assert!(!is_valid_chat_room_id(""));
        assert!(!is_valid_chat_room_id("user-events:u1"));
        assert!(!is_valid_chat_room_id("user-events:"));
        assert!(!is_valid_chat_room_id("note-live:n1"));
        assert!(!is_valid_chat_room_id("build-hub:u1"));
        assert!(!is_valid_chat_room_id("build-template:t1"));
        assert!(is_valid_chat_room_id("qd-u1"));
        assert!(is_valid_chat_room_id("room-abc-123"));
    }

    #[test]
    fn require_group_room_for_admin_manage_only_allows_group_rooms() {
        assert!(require_group_room_for_admin_manage("group").is_ok());
        assert_eq!(
            require_group_room_for_admin_manage("dm").unwrap_err().status(),
            400
        );
        assert_eq!(
            require_group_room_for_admin_manage("quick_drop").unwrap_err().status(),
            400
        );
    }

    #[test]
    fn deterministic_dm_room_id_is_symmetric() {
        assert_eq!(
            deterministic_dm_room_id("u-bob", "u-alice"),
            "dm-u-alice-u-bob"
        );
        assert_eq!(
            deterministic_dm_room_id("u-alice", "u-bob"),
            "dm-u-alice-u-bob"
        );
    }
}
