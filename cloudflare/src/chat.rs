use std::collections::{BTreeSet, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use worker::{D1Database, D1PreparedStatement, Env, Headers, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, map_chat_attachment_row, require_feature_permission, AuthUser, ChatAttachmentDto,
    ChatAttachmentRow, ChatMessageRow, ChatRoomRow, FeaturePermission,
};
use crate::error::AppError;
use crate::http::{
    d1_i64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms, read_json_body,
};

#[derive(Deserialize)]
struct IdOnlyRow {
    id: String,
}

#[derive(Deserialize)]
struct RoomIdOnlyRow {
    room_id: String,
}

#[derive(Deserialize)]
struct MemberJoinRow {
    room_id: String,
    user_id: String,
    role: String,
    #[allow(dead_code)]
    #[serde(default)]
    joined_at: Option<i64>,
    email: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    photo_url: Option<String>,
}

#[derive(Deserialize)]
struct TargetUserRow {
    #[allow(dead_code)]
    uid: String,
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
    let existing = db
        .prepare("SELECT id FROM chat_rooms WHERE owner_id = ? AND type = 'quick_drop' LIMIT 1")
        .bind(&[d1_str(user_id)])?
        .first::<IdOnlyRow>(None)
        .await?;
    if existing.is_some() {
        return Ok(());
    }

    let room_id = format!("qd-{user_id}");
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
    if user.role != "admin" {
        return Err(AppError::Forbidden(
            "Chỉ Admin mới có quyền quản lý phòng và tin nhắn chat".to_string(),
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

async fn is_room_member(db: &D1Database, room_id: &str, user_id: &str) -> Result<bool, AppError> {
    let row = db
        .prepare("SELECT room_id FROM chat_members WHERE room_id = ? AND user_id = ?")
        .bind(&[d1_str(room_id), d1_str(user_id)])?
        .first::<RoomIdOnlyRow>(None)
        .await?;
    Ok(row.is_some())
}

async fn build_room_payload(
    db: &D1Database,
    room_ids: &[String],
) -> Result<Vec<ChatRoomDto>, AppError> {
    if room_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = vec!["?"; room_ids.len()].join(",");
    let binds: Vec<_> = room_ids.iter().map(|s| d1_str(s)).collect();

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
                   SELECT room_id, MAX(created_at) AS max_ts
                   FROM chat_messages
                   WHERE room_id IN ({placeholders})
                   GROUP BY room_id
                 ) latest ON cm.room_id = latest.room_id AND cm.created_at = latest.max_ts"
            ))
            .bind(&binds)?,
        ])
        .await?;

    let rooms = res[0].results::<ChatRoomRow>()?;
    let members = res[1].results::<MemberJoinRow>()?;
    let last_msgs = res[2].results::<ChatMessageRow>()?;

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
            ChatRoomDto {
                id: r.id,
                room_type: r.room_type,
                name: r.name,
                owner_id: r.owner_id,
                created_at: r.created_at.unwrap_or(0),
                updated_at: r.updated_at.unwrap_or(0),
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

        let room_ids: Vec<String> = if user.role == "admin" {
            let res = db
                .prepare("SELECT id FROM chat_rooms WHERE type != 'quick_drop' OR owner_id = ?")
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
        require_chat_admin(&user)?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let room_type = if body.get("type").and_then(|v| v.as_str()) == Some("dm") {
            "dm"
        } else {
            "group"
        };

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

            let room_id = generate_id();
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
                    "INSERT INTO chat_rooms (id, type, name, owner_id, created_at, updated_at) VALUES (?, 'dm', ?, ?, ?, ?)",
                )
                .bind(&[
                    d1_str(&room_id),
                    d1_str(&dm_name),
                    d1_str(&user.uid),
                    d1_i64(now),
                    d1_i64(now),
                ])?,
                db.prepare(
                    "INSERT INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
                )
                .bind(&[d1_str(&room_id), d1_str(&user.uid), d1_i64(now)])?,
                db.prepare(
                    "INSERT INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
                )
                .bind(&[d1_str(&room_id), d1_str(&other_uid), d1_i64(now)])?,
            ])
            .await?;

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
                require_chat_admin(&user)?;

                let existing_msg = db
                    .prepare("SELECT * FROM chat_messages WHERE id = ? AND room_id = ? LIMIT 1")
                    .bind(&[d1_str(&msg_id), d1_str(&room_id)])?
                    .first::<ChatMessageRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Message not found".to_string()))?;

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

                if existing_room.room_type == "quick_drop" {
                    return Err(AppError::BadRequest(
                        "Cannot modify members of Quick Drop room".to_string(),
                    ));
                }

                let now = now_ms();
                db.batch(vec![
                    db.prepare("DELETE FROM chat_members WHERE room_id = ? AND user_id = ?")
                        .bind(&[d1_str(&room_id), d1_str(&target_uid)])?,
                    db.prepare("UPDATE chat_rooms SET updated_at = ? WHERE id = ?")
                        .bind(&[d1_i64(now), d1_str(&room_id)])?,
                ])
                .await?;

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
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                require_chat_admin(&user)?;

                let existing_room = db
                    .prepare("SELECT * FROM chat_rooms WHERE id = ? LIMIT 1")
                    .bind(&[d1_str(&room_id)])?
                    .first::<ChatRoomRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Chat room not found".to_string()))?;

                if existing_room.room_type == "quick_drop" {
                    return Err(AppError::BadRequest(
                        "Cannot add members to Quick Drop room".to_string(),
                    ));
                }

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
                if user.role != "admin" && !is_room_member(&db, &room_id, &user.uid).await? {
                    return Err(AppError::Forbidden(
                        "Forbidden: not a member of this chat room".to_string(),
                    ));
                }

                if method == Method::Get {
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

                    let msg_res = if let Some(ts) = before_ts {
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
                        let placeholders = vec!["?"; msg_ids.len()].join(",");
                        let binds: Vec<_> = msg_ids.iter().map(|s| d1_str(s)).collect();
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

                    let message_id = generate_id();
                    let now = now_ms();
                    let sender_name = user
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
                let user = authenticate(req, env, true, true, false).await?;
                require_feature_permission(&user, FeaturePermission::Chat)?;
                if user.role != "admin" && !is_room_member(&db, &room_id, &user.uid).await? {
                    return Err(AppError::Forbidden(
                        "Forbidden: not a member of this chat room".to_string(),
                    ));
                }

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
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Chat)?;
            require_chat_admin(&user)?;

            let existing_room = db
                .prepare("SELECT * FROM chat_rooms WHERE id = ? LIMIT 1")
                .bind(&[d1_str(&room_id)])?
                .first::<ChatRoomRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Chat room not found".to_string()))?;

            if existing_room.room_type == "quick_drop" {
                return Err(AppError::BadRequest(
                    "Cannot rename or delete Quick Drop room".to_string(),
                ));
            }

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
            must_change_password: false,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn require_chat_admin_enforces_admin_role() {
        assert!(require_chat_admin(&mk_user("admin")).is_ok());
        let err = require_chat_admin(&mk_user("user")).unwrap_err();
        assert_eq!(err.status(), 403);
    }
}
