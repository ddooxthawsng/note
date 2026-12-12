use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{
    durable_object, DurableObject, Env, Error, Method, Request, Response, Result,
    SqlStorageValue, State, WebSocket, WebSocketIncomingMessage, WebSocketPair,
};

use crate::domain::{generate_id, resolve_access_role, AccessRole};
use crate::http::now_ms;

pub const MSG_SYNC_UPDATE: u8 = 1;
pub const MSG_SYNC_COMPLETE: u8 = 2;
pub const MSG_AWARENESS: u8 = 3;
pub const MSG_COMPACT: u8 = 4;
pub const MSG_SEED_UPDATE: u8 = 5;
pub const MSG_UPDATE_ACK: u8 = 6;
pub const MSG_COMPACT_NEEDED: u8 = 7;

pub const FLAG_NEEDS_SEED: u8 = 0x01;
pub const FLAG_IS_EMPTY: u8 = 0x02;
pub const FLAG_CAN_EDIT: u8 = 0x04;

pub const MAX_UPDATE_BYTES: usize = 512 * 1024;
pub const MAX_COMPACT_BYTES: usize = 1024 * 1024;
pub const MAX_AWARENESS_BYTES: usize = 16 * 1024;

pub const COMPACT_ROW_THRESHOLD: i64 = 40;
pub const COMPACT_TOTAL_BYTES_THRESHOLD: i64 = 128 * 1024;
pub const SEED_CLAIM_TTL_MS: i64 = 8_000;

#[derive(Debug, PartialEq, Eq)]
pub enum ClientBinaryFrame<'a> {
    Update(&'a [u8]),
    Awareness(&'a [u8]),
    Compact { base_seq: i64, payload: &'a [u8] },
    SeedUpdate(&'a [u8]),
}

pub fn encode_sync_update_frame(seq: i64, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(9 + data.len());
    out.push(MSG_SYNC_UPDATE);
    out.extend_from_slice(&seq.to_be_bytes());
    out.extend_from_slice(data);
    out
}

pub fn encode_sync_complete_frame(
    max_seq: i64,
    needs_seed: bool,
    is_empty: bool,
    can_edit: bool,
) -> Vec<u8> {
    let mut flags = 0u8;
    if needs_seed {
        flags |= FLAG_NEEDS_SEED;
    }
    if is_empty {
        flags |= FLAG_IS_EMPTY;
    }
    if can_edit {
        flags |= FLAG_CAN_EDIT;
    }
    let mut out = Vec::with_capacity(10);
    out.push(MSG_SYNC_COMPLETE);
    out.extend_from_slice(&max_seq.to_be_bytes());
    out.push(flags);
    out
}

pub fn encode_seq_frame(msg_type: u8, seq: i64) -> Vec<u8> {
    let mut out = Vec::with_capacity(9);
    out.push(msg_type);
    out.extend_from_slice(&seq.to_be_bytes());
    out
}

pub fn encode_awareness_frame(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + data.len());
    out.push(MSG_AWARENESS);
    out.extend_from_slice(data);
    out
}

pub fn parse_client_binary_frame(
    bytes: &[u8],
) -> std::result::Result<ClientBinaryFrame<'_>, &'static str> {
    let Some((&msg_type, rest)) = bytes.split_first() else {
        return Err("Empty binary frame");
    };
    match msg_type {
        MSG_SYNC_UPDATE => {
            if rest.is_empty() {
                return Err("Empty Yjs update");
            }
            if rest.len() > MAX_UPDATE_BYTES {
                return Err("Yjs update exceeds 512 KB limit");
            }
            Ok(ClientBinaryFrame::Update(rest))
        }
        MSG_AWARENESS => {
            if rest.is_empty() {
                return Err("Empty awareness frame");
            }
            if rest.len() > MAX_AWARENESS_BYTES {
                return Err("Awareness payload exceeds 16 KB limit");
            }
            Ok(ClientBinaryFrame::Awareness(rest))
        }
        MSG_COMPACT => {
            if rest.len() <= 8 {
                return Err("Malformed compact frame");
            }
            let (seq_bytes, payload) = rest.split_at(8);
            if payload.len() > MAX_COMPACT_BYTES {
                return Err("Compact snapshot exceeds 1 MB limit");
            }
            let base_seq = i64::from_be_bytes(seq_bytes.try_into().map_err(|_| "Bad base_seq")?);
            if base_seq <= 0 {
                return Err("Invalid compact base_seq");
            }
            Ok(ClientBinaryFrame::Compact { base_seq, payload })
        }
        MSG_SEED_UPDATE => {
            if rest.is_empty() {
                return Err("Empty seed update");
            }
            if rest.len() > MAX_COMPACT_BYTES {
                return Err("Seed update exceeds 1 MB limit");
            }
            Ok(ClientBinaryFrame::SeedUpdate(rest))
        }
        _ => Err("Unsupported binary message type"),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteSocketAttachment {
    socket_id: String,
    user_id: String,
    display_name: String,
    email: String,
    role: String,
    can_edit: bool,
    #[serde(default)]
    awareness_client_id: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncAclBody {
    owner_id: String,
    #[serde(default)]
    shared_with: Vec<String>,
    #[serde(default)]
    shared_permissions: BTreeMap<String, String>,
}

#[durable_object(websocket)]
pub struct NoteRoomDO {
    state: State,
    #[allow(dead_code)]
    env: Env,
}

impl DurableObject for NoteRoomDO {
    fn new(state: State, env: Env) -> Self {
        Self { state, env }
    }

    async fn fetch(&self, mut req: Request) -> Result<Response> {
        self.ensure_schema()?;

        if req.path() == "/broadcast-control" && req.method() == Method::Post {
            let text = req.text().await?;
            if let Ok(json) = serde_json::from_str::<Value>(&text) {
                let purge = json.get("purge").and_then(|v| v.as_bool()).unwrap_or(false);
                if purge {
                    let sql = self.state.storage().sql();
                    let _ = sql.exec("DELETE FROM y_updates", None);
                    let _ = sql.exec("DELETE FROM note_meta", None);
                }
                self.broadcast_text(&text, None);
                if json.get("type").and_then(|v| v.as_str()) == Some("note_deleted") {
                    for ws in self.state.get_websockets() {
                        let _ = ws.close(Some(1000), Some("Note deleted"));
                    }
                }
            }
            return Response::from_json(&serde_json::json!({ "ok": true }));
        }

        if req.path() == "/sync-acl" && req.method() == Method::Post {
            let body: SyncAclBody = req.json().await?;
            for ws in self.state.get_websockets() {
                let Ok(Some(mut meta)) = ws.deserialize_attachment::<NoteSocketAttachment>() else {
                    continue;
                };
                let access = resolve_access_role(
                    &body.owner_id,
                    &body.shared_with,
                    &body.shared_permissions,
                    Some(&meta.user_id),
                    Some(&meta.email),
                );
                match access {
                    AccessRole::None => {
                        let msg = serde_json::json!({
                            "type": "acl_changed",
                            "revoked": true,
                        })
                        .to_string();
                        let _ = ws.send_with_str(&msg);
                        let _ = ws.close(Some(4003), Some("Access revoked"));
                    }
                    AccessRole::Owner | AccessRole::Edit | AccessRole::View => {
                        let role_str = match access {
                            AccessRole::Owner => "owner",
                            AccessRole::Edit => "edit",
                            _ => "view",
                        };
                        let can_edit = matches!(access, AccessRole::Owner | AccessRole::Edit);
                        if meta.role != role_str || meta.can_edit != can_edit {
                            meta.role = role_str.to_string();
                            meta.can_edit = can_edit;
                            let _ = ws.serialize_attachment(&meta);
                            let msg = serde_json::json!({
                                "type": "acl_changed",
                                "revoked": false,
                                "role": role_str,
                                "canEdit": can_edit,
                            })
                            .to_string();
                            let _ = ws.send_with_str(&msg);
                        }
                    }
                }
            }
            self.broadcast_presence();
            return Response::from_json(&serde_json::json!({ "ok": true }));
        }

        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);

        if is_ws {
            let user_id = req
                .headers()
                .get("X-User-Id")?
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "anonymous".to_string());
            let display_name = req
                .headers()
                .get("X-User-Name")?
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "User".to_string());
            let email = req
                .headers()
                .get("X-User-Email")?
                .filter(|s| !s.is_empty())
                .unwrap_or_default();
            let role = req
                .headers()
                .get("X-Note-Role")?
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "view".to_string());
            let can_edit = role == "owner" || role == "edit";
            let socket_id = generate_id();

            let pair = WebSocketPair::new()?;
            self.state.accept_web_socket(&pair.server);
            let _ = pair.server.serialize_attachment(&NoteSocketAttachment {
                socket_id: socket_id.clone(),
                user_id,
                display_name,
                email,
                role,
                can_edit,
                awareness_client_id: None,
            });

            self.send_initial_sync(&pair.server, &socket_id, can_edit)?;

            let req_awareness = serde_json::json!({ "type": "awareness_request" }).to_string();
            self.broadcast_text(&req_awareness, Some(&pair.server));
            self.broadcast_presence();

            return Response::from_websocket(pair.client);
        }

        Response::error("Not found", 404)
    }

    async fn websocket_message(
        &self,
        ws: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> Result<()> {
        self.ensure_schema()?;

        match message {
            WebSocketIncomingMessage::String(text) => {
                let Ok(data) = serde_json::from_str::<Value>(&text) else {
                    return Ok(());
                };
                match data.get("type").and_then(|v| v.as_str()) {
                    Some("ping") => {
                        let pong = serde_json::json!({ "type": "pong", "ts": now_ms() }).to_string();
                        let _ = ws.send_with_str(&pong);
                    }
                    Some("hello") => {
                        if let Some(cid) = data.get("clientId").and_then(|v| v.as_u64()) {
                            if let Ok(Some(mut meta)) =
                                ws.deserialize_attachment::<NoteSocketAttachment>()
                            {
                                meta.awareness_client_id = u32::try_from(cid).ok();
                                let _ = ws.serialize_attachment(&meta);
                            }
                        }
                        let req_awareness =
                            serde_json::json!({ "type": "awareness_request" }).to_string();
                        self.broadcast_text(&req_awareness, Some(&ws));
                    }
                    _ => {}
                }
            }
            WebSocketIncomingMessage::Binary(bytes) => {
                let meta = ws.deserialize_attachment::<NoteSocketAttachment>().ok().flatten();
                let can_edit = meta.as_ref().is_some_and(|m| m.can_edit);

                let frame = match parse_client_binary_frame(&bytes) {
                    Ok(f) => f,
                    Err(msg) => {
                        self.send_error(&ws, msg);
                        return Ok(());
                    }
                };

                match frame {
                    ClientBinaryFrame::Awareness(payload) => {
                        let outbound = encode_awareness_frame(payload);
                        self.broadcast_bytes(&outbound, Some(&ws));
                    }
                    ClientBinaryFrame::Update(payload) => {
                        if !can_edit {
                            self.send_error(&ws, "Read-only access: cannot edit note");
                            return Ok(());
                        }
                        let seq = self.insert_y_update(payload)?;
                        self.clear_seed_claim();
                        let _ = ws.send_with_bytes(&encode_seq_frame(MSG_UPDATE_ACK, seq));
                        let outbound = encode_sync_update_frame(seq, payload);
                        self.broadcast_bytes(&outbound, Some(&ws));

                        let (count, total_bytes) = self.y_updates_stats()?;
                        if count >= COMPACT_ROW_THRESHOLD
                            || total_bytes >= COMPACT_TOTAL_BYTES_THRESHOLD
                        {
                            let _ =
                                ws.send_with_bytes(&encode_seq_frame(MSG_COMPACT_NEEDED, seq));
                        }
                    }
                    ClientBinaryFrame::SeedUpdate(payload) => {
                        if !can_edit {
                            self.send_error(&ws, "Read-only access: cannot seed note");
                            return Ok(());
                        }
                        let (count, _) = self.y_updates_stats()?;
                        if count == 0 {
                            let seq = self.insert_y_update(payload)?;
                            self.clear_seed_claim();
                            let _ = ws.send_with_bytes(&encode_seq_frame(MSG_UPDATE_ACK, seq));
                            let outbound = encode_sync_update_frame(seq, payload);
                            self.broadcast_bytes(&outbound, Some(&ws));
                        } else {
                            self.clear_seed_claim();
                            let socket_id = meta
                                .as_ref()
                                .map(|m| m.socket_id.as_str())
                                .unwrap_or_default();
                            self.send_initial_sync(&ws, socket_id, can_edit)?;
                        }
                    }
                    ClientBinaryFrame::Compact { base_seq, payload } => {
                        if !can_edit {
                            self.send_error(&ws, "Read-only access: cannot compact note");
                            return Ok(());
                        }
                        if let Some(new_seq) = self.compact_updates(base_seq, payload)? {
                            let _ =
                                ws.send_with_bytes(&encode_seq_frame(MSG_UPDATE_ACK, new_seq));
                        }
                    }
                }
            }
        }
        Ok(())
    }

    async fn websocket_close(
        &self,
        ws: WebSocket,
        _code: usize,
        _reason: String,
        _was_clean: bool,
    ) -> Result<()> {
        self.handle_disconnect(&ws);
        let _ = ws.close(None, None::<&str>);
        self.broadcast_presence();
        Ok(())
    }

    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        self.handle_disconnect(&ws);
        let _ = ws.close(None, None::<&str>);
        self.broadcast_presence();
        Ok(())
    }
}

impl NoteRoomDO {
    fn ensure_schema(&self) -> Result<()> {
        let sql = self.state.storage().sql();
        sql.exec(
            "CREATE TABLE IF NOT EXISTS y_updates (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                data BLOB NOT NULL,
                created_at INTEGER NOT NULL
            )",
            None,
        )?;
        sql.exec(
            "CREATE TABLE IF NOT EXISTS note_meta (
                key TEXT PRIMARY KEY,
                val TEXT NOT NULL
            )",
            None,
        )?;
        Ok(())
    }

    fn load_y_updates(&self) -> Result<Vec<(i64, Vec<u8>)>> {
        let sql = self.state.storage().sql();
        let cursor = sql.exec("SELECT seq, data FROM y_updates ORDER BY seq ASC", None)?;
        let mut updates = Vec::new();
        for row_res in cursor.raw() {
            let row = row_res?;
            let seq = match row.first() {
                Some(SqlStorageValue::Integer(v)) => *v,
                Some(SqlStorageValue::Float(v)) => *v as i64,
                _ => continue,
            };
            let data = match row.get(1) {
                Some(SqlStorageValue::Blob(b)) => b.clone(),
                _ => continue,
            };
            if !data.is_empty() {
                updates.push((seq, data));
            }
        }
        Ok(updates)
    }

    fn y_updates_stats(&self) -> Result<(i64, i64)> {
        let sql = self.state.storage().sql();
        let cursor = sql.exec(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(data)), 0) FROM y_updates",
            None,
        )?;
        if let Some(row_res) = cursor.raw().next() {
            let row = row_res?;
            let count = match row.first() {
                Some(SqlStorageValue::Integer(v)) => *v,
                Some(SqlStorageValue::Float(v)) => *v as i64,
                _ => 0,
            };
            let total_bytes = match row.get(1) {
                Some(SqlStorageValue::Integer(v)) => *v,
                Some(SqlStorageValue::Float(v)) => *v as i64,
                _ => 0,
            };
            return Ok((count, total_bytes));
        }
        Ok((0, 0))
    }

    fn insert_y_update(&self, payload: &[u8]) -> Result<i64> {
        let sql = self.state.storage().sql();
        let cursor = sql.exec(
            "INSERT INTO y_updates (data, created_at) VALUES (?, ?) RETURNING seq",
            Some(vec![
                SqlStorageValue::Blob(payload.to_vec()),
                SqlStorageValue::Integer(now_ms()),
            ]),
        )?;
        if let Some(row_res) = cursor.raw().next() {
            let row = row_res?;
            if let Some(SqlStorageValue::Integer(seq)) = row.first() {
                return Ok(*seq);
            }
            if let Some(SqlStorageValue::Float(seq)) = row.first() {
                return Ok(*seq as i64);
            }
        }
        Err(Error::RustError("Failed to obtain inserted y_updates seq".to_string()))
    }

    fn compact_updates(&self, base_seq: i64, payload: &[u8]) -> Result<Option<i64>> {
        let sql = self.state.storage().sql();
        let count_cursor = sql.exec(
            "SELECT COUNT(*) FROM y_updates WHERE seq <= ?",
            Some(vec![SqlStorageValue::Integer(base_seq)]),
        )?;
        let covered = count_cursor
            .raw()
            .next()
            .transpose()?
            .and_then(|row| match row.first() {
                Some(SqlStorageValue::Integer(v)) => Some(*v),
                Some(SqlStorageValue::Float(v)) => Some(*v as i64),
                _ => None,
            })
            .unwrap_or(0);
        if covered <= 0 {
            return Ok(None);
        }
        sql.exec(
            "DELETE FROM y_updates WHERE seq <= ?",
            Some(vec![SqlStorageValue::Integer(base_seq)]),
        )?;
        let new_seq = self.insert_y_update(payload)?;
        Ok(Some(new_seq))
    }

    fn get_seed_claim(&self) -> Option<(String, i64)> {
        let sql = self.state.storage().sql();
        let cursor = sql
            .exec("SELECT val FROM note_meta WHERE key = 'seed_claim' LIMIT 1", None)
            .ok()?;
        let row = cursor.raw().next()?.ok()?;
        let Some(SqlStorageValue::String(raw)) = row.first() else {
            return None;
        };
        let (sid, exp_str) = raw.split_once(':')?;
        let exp = exp_str.parse::<i64>().ok()?;
        Some((sid.to_string(), exp))
    }

    fn set_seed_claim(&self, socket_id: &str, expires_at: i64) {
        let sql = self.state.storage().sql();
        let val = format!("{socket_id}:{expires_at}");
        let _ = sql.exec(
            "INSERT OR REPLACE INTO note_meta (key, val) VALUES ('seed_claim', ?)",
            Some(vec![SqlStorageValue::String(val)]),
        );
    }

    fn clear_seed_claim(&self) {
        let sql = self.state.storage().sql();
        let _ = sql.exec("DELETE FROM note_meta WHERE key = 'seed_claim'", None);
    }

    fn try_claim_seed(&self, socket_id: &str) -> bool {
        if socket_id.is_empty() {
            return false;
        }
        let now = now_ms();
        if let Some((holder_id, expires_at)) = self.get_seed_claim() {
            let holder_alive = self.state.get_websockets().iter().any(|s| {
                s.deserialize_attachment::<NoteSocketAttachment>()
                    .ok()
                    .flatten()
                    .is_some_and(|m| m.socket_id == holder_id)
            });
            if holder_id != socket_id && expires_at > now && holder_alive {
                return false;
            }
        }
        self.set_seed_claim(socket_id, now + SEED_CLAIM_TTL_MS);
        true
    }

    fn send_initial_sync(&self, ws: &WebSocket, socket_id: &str, can_edit: bool) -> Result<()> {
        let updates = self.load_y_updates()?;
        let mut max_seq = 0i64;
        for (seq, data) in &updates {
            if *seq > max_seq {
                max_seq = *seq;
            }
            let _ = ws.send_with_bytes(&encode_sync_update_frame(*seq, data));
        }
        let is_empty = updates.is_empty();
        let needs_seed = is_empty && can_edit && self.try_claim_seed(socket_id);
        let _ = ws.send_with_bytes(&encode_sync_complete_frame(
            max_seq, needs_seed, is_empty, can_edit,
        ));
        Ok(())
    }

    fn handle_disconnect(&self, ws: &WebSocket) {
        let meta = ws.deserialize_attachment::<NoteSocketAttachment>().ok().flatten();
        if let Some(ref m) = meta {
            if let Some(client_id) = m.awareness_client_id {
                let left_msg = serde_json::json!({
                    "type": "peer_left",
                    "userId": m.user_id,
                    "clientId": client_id,
                })
                .to_string();
                self.broadcast_text(&left_msg, Some(ws));
            }

            if let Some((holder_id, _)) = self.get_seed_claim() {
                if holder_id == m.socket_id {
                    self.clear_seed_claim();
                    if let Ok((0, _)) = self.y_updates_stats() {
                        for other in self.state.get_websockets() {
                            if &other == ws {
                                continue;
                            }
                            if let Ok(Some(other_meta)) =
                                other.deserialize_attachment::<NoteSocketAttachment>()
                            {
                                if other_meta.can_edit {
                                    self.set_seed_claim(
                                        &other_meta.socket_id,
                                        now_ms() + SEED_CLAIM_TTL_MS,
                                    );
                                    let _ = other.send_with_bytes(&encode_sync_complete_frame(
                                        0, true, true, true,
                                    ));
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    fn send_error(&self, ws: &WebSocket, message: &str) {
        let msg = serde_json::json!({
            "type": "error",
            "message": message,
        })
        .to_string();
        let _ = ws.send_with_str(&msg);
    }

    fn broadcast_presence(&self) {
        let sockets = self.state.get_websockets();
        let mut users: BTreeMap<String, Value> = BTreeMap::new();
        for s in sockets {
            if let Ok(Some(meta)) = s.deserialize_attachment::<NoteSocketAttachment>() {
                if meta.user_id.is_empty() {
                    continue;
                }
                users
                    .entry(meta.user_id.clone())
                    .and_modify(|existing| {
                        let prev_edit = existing
                            .get("canEdit")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        if meta.can_edit && !prev_edit {
                            *existing = serde_json::json!({
                                "userId": meta.user_id,
                                "displayName": meta.display_name,
                                "email": meta.email,
                                "role": meta.role,
                                "canEdit": meta.can_edit,
                            });
                        }
                    })
                    .or_insert_with(|| {
                        serde_json::json!({
                            "userId": meta.user_id,
                            "displayName": meta.display_name,
                            "email": meta.email,
                            "role": meta.role,
                            "canEdit": meta.can_edit,
                        })
                    });
            }
        }
        let collaborators: Vec<Value> = users.into_values().collect();
        let payload = serde_json::json!({
            "type": "presence",
            "count": collaborators.len(),
            "collaborators": collaborators,
        })
        .to_string();
        self.broadcast_text(&payload, None);
    }

    fn broadcast_text(&self, payload: &str, exclude: Option<&WebSocket>) {
        for ws in self.state.get_websockets() {
            if exclude.is_some_and(|ex| ex == &ws) {
                continue;
            }
            let _ = ws.send_with_str(payload);
        }
    }

    fn broadcast_bytes(&self, payload: &[u8], exclude: Option<&WebSocket>) {
        for ws in self.state.get_websockets() {
            if exclude.is_some_and(|ex| ex == &ws) {
                continue;
            }
            let _ = ws.send_with_bytes(payload);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_update_frame_encodes_seq_and_payload() {
        let frame = encode_sync_update_frame(42, &[0xAA, 0xBB, 0xCC]);
        assert_eq!(frame[0], MSG_SYNC_UPDATE);
        assert_eq!(i64::from_be_bytes(frame[1..9].try_into().unwrap()), 42);
        assert_eq!(&frame[9..], &[0xAA, 0xBB, 0xCC]);
    }

    #[test]
    fn sync_complete_frame_encodes_flags() {
        let frame = encode_sync_complete_frame(17, true, false, true);
        assert_eq!(frame.len(), 10);
        assert_eq!(frame[0], MSG_SYNC_COMPLETE);
        assert_eq!(i64::from_be_bytes(frame[1..9].try_into().unwrap()), 17);
        assert_eq!(frame[9], FLAG_NEEDS_SEED | FLAG_CAN_EDIT);
    }

    #[test]
    fn seq_and_awareness_frames_round_trip() {
        let ack = encode_seq_frame(MSG_UPDATE_ACK, 99);
        assert_eq!(ack.len(), 9);
        assert_eq!(ack[0], MSG_UPDATE_ACK);
        assert_eq!(i64::from_be_bytes(ack[1..9].try_into().unwrap()), 99);

        let aw = encode_awareness_frame(&[1, 2, 3]);
        assert_eq!(aw, vec![MSG_AWARENESS, 1, 2, 3]);
    }

    #[test]
    fn parse_client_binary_frame_validates_types_and_limits() {
        assert_eq!(
            parse_client_binary_frame(&[MSG_SYNC_UPDATE, 1, 2]),
            Ok(ClientBinaryFrame::Update(&[1, 2]))
        );
        assert_eq!(
            parse_client_binary_frame(&[MSG_AWARENESS, 9, 8]),
            Ok(ClientBinaryFrame::Awareness(&[9, 8]))
        );
        assert_eq!(
            parse_client_binary_frame(&[MSG_SEED_UPDATE, 7]),
            Ok(ClientBinaryFrame::SeedUpdate(&[7]))
        );

        let mut compact = vec![MSG_COMPACT];
        compact.extend_from_slice(&12i64.to_be_bytes());
        compact.extend_from_slice(&[5, 6, 7]);
        assert_eq!(
            parse_client_binary_frame(&compact),
            Ok(ClientBinaryFrame::Compact {
                base_seq: 12,
                payload: &[5, 6, 7]
            })
        );

        assert!(parse_client_binary_frame(&[]).is_err());
        assert!(parse_client_binary_frame(&[MSG_SYNC_UPDATE]).is_err());
        assert!(parse_client_binary_frame(&[MSG_AWARENESS]).is_err());
        assert!(parse_client_binary_frame(&[MSG_COMPACT, 0, 0, 0, 0, 0, 0, 0, 1]).is_err());
        assert!(parse_client_binary_frame(&[MSG_COMPACT, 0, 0, 0, 0, 0, 0, 0, 0, 1]).is_err());
        assert!(parse_client_binary_frame(&[99, 1]).is_err());

        let mut oversized_update = vec![MSG_SYNC_UPDATE];
        oversized_update.resize(1 + MAX_UPDATE_BYTES + 1, 0x01);
        assert!(parse_client_binary_frame(&oversized_update).is_err());

        let mut oversized_awareness = vec![MSG_AWARENESS];
        oversized_awareness.resize(1 + MAX_AWARENESS_BYTES + 1, 0x01);
        assert!(parse_client_binary_frame(&oversized_awareness).is_err());
    }
}
