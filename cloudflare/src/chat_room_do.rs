use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{
    durable_object, DurableObject, Env, Error, Method, Request, Response, Result, State, WebSocket,
    WebSocketIncomingMessage, WebSocketPair,
};

use crate::http::now_ms;

pub const MAX_WEB_SOCKETS_PER_USER: usize = 20;
pub const ACTIVE_BUILD_TTL_MS: i64 = 30 * 60 * 1000;
const ACTIVE_BUILDS_STORAGE_KEY: &str = "active_builds_v1";
const RATE_LIMIT_STORAGE_KEY: &str = "rate_limit_v1";
const MAX_WS_HUB_MSG_BYTES: usize = 1024 * 1024;
const MAX_WS_OTHER_MSG_BYTES: usize = 64 * 1024;
pub const WS_AUTO_PING_PAYLOAD: &str = r#"{"type":"ping"}"#;
pub const WS_AUTO_PONG_PAYLOAD: &str = r#"{"type":"pong"}"#;

fn truncate_str(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SocketAttachment {
    user_id: String,
    display_name: String,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    access_role: Option<String>,
    #[serde(default)]
    room_kind: Option<String>, // "build-hub" | "build-template" | None
    #[serde(default)]
    client_kind: Option<String>, // "web" | "agent" | None
    #[serde(default)]
    profile_id: Option<String>,
    #[serde(default)]
    machine_name: Option<String>,
    #[serde(default)]
    hostname: Option<String>,
    #[serde(default)]
    platform: Option<String>,
    #[serde(default)]
    agent_version: Option<String>,
    #[serde(default)]
    default_shell: Option<String>,
    #[serde(default)]
    detected_shells: Option<Vec<Value>>,
    #[serde(default)]
    active_runs: Option<i64>,
    #[serde(default)]
    connected_at: Option<i64>,
}

pub fn build_started_broadcast_payload(entry: &Value) -> Value {
    let mut payload = entry.clone();
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("type".to_string(), Value::String("build_started".to_string()));
    }
    payload
}

pub fn dedupe_online_agents(entries: &[(String, i64, Value)]) -> Vec<Value> {
    let mut by_profile: BTreeMap<String, (i64, Value)> = BTreeMap::new();
    for (profile_id, connected_at, val) in entries {
        match by_profile.get(profile_id) {
            Some((existing_ts, _)) if *existing_ts > *connected_at => continue,
            _ => {
                by_profile.insert(profile_id.clone(), (*connected_at, val.clone()));
            }
        }
    }
    by_profile.into_values().map(|(_, val)| val).collect()
}

pub fn build_offline_delivery_reply(msg_type: &str, data: &Value) -> Option<Value> {
    let req_id = data.get("reqId").cloned().unwrap_or(Value::Null);
    if !req_id.is_null() {
        return Some(serde_json::json!({
            "type": "rpc_result",
            "reqId": req_id,
            "ok": false,
            "code": "AGENT_OFFLINE",
            "error": "PC Agent đang Offline",
        }));
    }
    if matches!(msg_type, "build_run" | "build_exec") {
        if let Some(run_id) = data
            .get("runId")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            return Some(serde_json::json!({
                "type": "build_event",
                "originClientId": data.get("originClientId").cloned().unwrap_or(Value::Null),
                "profileId": data.get("targetProfileId").cloned().unwrap_or(Value::Null),
                "event": {
                    "type": "run_end",
                    "runId": run_id,
                    "ok": false,
                    "exitCode": 1,
                    "aborted": false,
                    "completedEnvs": [],
                    "durationMs": 0,
                    "error": "PC Agent đang Offline",
                },
            }));
        }
    }
    if matches!(msg_type, "k8s_logs_start" | "k8s_logs_stop") {
        if let Some(stream_id) = data
            .get("streamId")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            return Some(serde_json::json!({
                "type": "k8s_log_event",
                "event": {
                    "type": "log_error",
                    "streamId": stream_id,
                    "error": "PC Agent đang Offline",
                },
            }));
        }
    }
    None
}

pub fn prune_expired_active_builds(map: &mut BTreeMap<String, Value>, now: i64) -> bool {
    let before = map.len();
    map.retain(|_, val| {
        val.get("expiresAt")
            .and_then(|v| v.as_i64())
            .map(|exp| exp > now)
            .unwrap_or(false)
    });
    map.len() != before
}

pub fn select_web_sockets_to_evict(sockets: &[(usize, i64)], max_allowed: usize) -> Vec<usize> {
    if sockets.len() <= max_allowed {
        return Vec::new();
    }
    let mut sorted = sockets.to_vec();
    sorted.sort_by_key(|(idx, connected_at)| (*connected_at, *idx));
    let evict_count = sockets.len() - max_allowed;
    sorted.into_iter().take(evict_count).map(|(idx, _)| idx).collect()
}

const MAX_ACTIVE_BUILDS_PER_TEMPLATE: usize = 100;
const MAX_BUILD_KEY_LEN: usize = 128;

pub fn evaluate_sliding_window_rate_limit(
    timestamps: &mut Vec<i64>,
    now: i64,
    max_attempts: usize,
    window_ms: i64,
) -> (bool, usize, i64) {
    let safe_window = window_ms.max(1_000);
    let safe_max = max_attempts.max(1);
    timestamps.retain(|&ts| now.saturating_sub(ts) < safe_window);
    if timestamps.len() >= safe_max {
        let oldest = timestamps.iter().copied().min().unwrap_or(now);
        let retry_after_ms = safe_window.saturating_sub(now.saturating_sub(oldest)).max(0);
        return (false, 0, retry_after_ms);
    }
    timestamps.push(now);
    let remaining = safe_max.saturating_sub(timestamps.len());
    (true, remaining, 0)
}

pub fn can_mutate_build_template(access_role: Option<&str>) -> bool {
    matches!(access_role, Some("admin" | "owner" | "edit"))
}

pub fn should_forward_agent_event(sender_kind: Option<&str>, msg_type: &str) -> bool {
    matches!(
        msg_type,
        "build_event" | "rpc_result" | "agent_status" | "k8s_log_event"
    ) && sender_kind == Some("agent")
}

#[durable_object(websocket)]
pub struct ChatRoomDO {
    state: State,
    #[allow(dead_code)]
    env: Env,
}

impl DurableObject for ChatRoomDO {
    fn new(state: State, env: Env) -> Self {
        #[cfg(target_arch = "wasm32")]
        {
            if let Ok(pair) = worker::WebSocketRequestResponsePair::new(
                WS_AUTO_PING_PAYLOAD,
                WS_AUTO_PONG_PAYLOAD,
            ) {
                state.set_websocket_auto_response(&pair);
            }
        }
        Self { state, env }
    }

    async fn fetch(&self, mut req: Request) -> Result<Response> {
        let path = req.path();

        if path == "/rate-limit" && req.method() == Method::Post {
            let body = req.text().await.unwrap_or_default();
            let parsed = serde_json::from_str::<Value>(&body).unwrap_or(Value::Null);
            let max_attempts = parsed
                .get("maxAttempts")
                .and_then(|v| v.as_u64())
                .map(|v| (v as usize).clamp(1, 1000))
                .unwrap_or(10);
            let window_ms = parsed
                .get("windowMs")
                .and_then(|v| v.as_i64())
                .map(|v| v.clamp(1_000, 24 * 60 * 60 * 1000))
                .unwrap_or(5 * 60 * 1000);
            let now = now_ms();
            let mut timestamps: Vec<i64> = self
                .state
                .storage()
                .get(RATE_LIMIT_STORAGE_KEY)
                .await
                .ok()
                .flatten()
                .unwrap_or_default();
            let (allowed, remaining, retry_after_ms) =
                evaluate_sliding_window_rate_limit(&mut timestamps, now, max_attempts, window_ms);
            let _ = self
                .state
                .storage()
                .put(RATE_LIMIT_STORAGE_KEY, timestamps)
                .await;
            return Response::from_json(&serde_json::json!({
                "allowed": allowed,
                "remaining": remaining,
                "retryAfterMs": retry_after_ms,
            }));
        }

        if path == "/broadcast" && req.method() == Method::Post {
            let payload = req.text().await?;
            self.broadcast_raw(&payload, None);
            return Response::from_json(&serde_json::json!({ "ok": true }));
        }

        if path == "/online-agents" && req.method() == Method::Get {
            let agents = self.collect_online_agents(&[]);
            return Response::from_json(&serde_json::json!({ "agents": agents }));
        }

        if path == "/kick-all" && req.method() == Method::Post {
            let mut kicked = 0usize;
            for ws in self.state.get_websockets() {
                let _ = ws.close(Some(4001), Some("session_revoked"));
                kicked += 1;
            }
            return Response::from_json(&serde_json::json!({ "ok": true, "kicked": kicked }));
        }

        if path == "/kick-user" && req.method() == Method::Post {
            let body = req.text().await.unwrap_or_default();
            let parsed = serde_json::from_str::<Value>(&body).unwrap_or(Value::Null);
            let target_uid = parsed
                .get("uid")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let target_email = parsed
                .get("email")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty());
            let mut kicked = 0usize;
            for ws in self.state.get_websockets() {
                if let Ok(Some(meta)) = ws.deserialize_attachment::<SocketAttachment>() {
                    let uid_match = target_uid.map(|u| meta.user_id == u).unwrap_or(false);
                    let email_match = target_email
                        .as_deref()
                        .and_then(|e| meta.email.as_deref().map(|me| me.eq_ignore_ascii_case(e)))
                        .unwrap_or(false);
                    if uid_match || email_match {
                        let _ = ws.close(Some(4003), Some("access_revoked"));
                        kicked += 1;
                    }
                }
            }
            return Response::from_json(&serde_json::json!({ "ok": true, "kicked": kicked }));
        }

        if path == "/kick-agent" && req.method() == Method::Post {
            let body = req.text().await.unwrap_or_default();
            let parsed = serde_json::from_str::<Value>(&body).unwrap_or(Value::Null);
            let target_profile = parsed
                .get("profileId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let mut kicked_sockets: Vec<WebSocket> = Vec::new();
            if let Some(pid) = target_profile {
                for ws in self.state.get_websockets() {
                    if let Ok(Some(meta)) = ws.deserialize_attachment::<SocketAttachment>() {
                        if meta.client_kind.as_deref() == Some("agent")
                            && meta.profile_id.as_deref() == Some(pid)
                        {
                            let _ = ws.close(Some(4001), Some("token_revoked"));
                            kicked_sockets.push(ws);
                        }
                    }
                }
                if !kicked_sockets.is_empty() {
                    let kicked_refs: Vec<&WebSocket> = kicked_sockets.iter().collect();
                    self.broadcast_agents_online(&kicked_refs);
                }
            }
            return Response::from_json(&serde_json::json!({ "ok": true, "kicked": kicked_sockets.len() }));
        }

        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);

        if is_ws {
            let hdr = |name: &str| -> Option<String> {
                req.headers()
                    .get(name)
                    .ok()
                    .flatten()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            };

            let user_id = hdr("X-User-Id").unwrap_or_else(|| "anonymous".to_string());
            let display_name = hdr("X-User-Name").unwrap_or_else(|| "User".to_string());
            let email = hdr("X-User-Email");
            let role = hdr("X-User-Role");
            let access_role = hdr("X-Access-Role");
            let room_kind = hdr("X-Room-Kind");
            let client_kind = hdr("X-Client-Kind");
            let profile_id = hdr("X-Profile-Id");
            let machine_name = hdr("X-Machine-Name");
            let hostname = hdr("X-Hostname");
            let platform = hdr("X-Platform");
            let agent_version = hdr("X-Agent-Version");
            let default_shell = hdr("X-Default-Shell");
            let detected_shells = hdr("X-Detected-Shells")
                .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok());
            let connected_at = now_ms();

            // Deduplicate agent sockets & enforce web socket cap for build-hub rooms
            let mut replaced_sockets: Vec<WebSocket> = Vec::new();
            if room_kind.as_deref() == Some("build-hub") {
                if client_kind.as_deref() == Some("agent") {
                    if let Some(ref pid) = profile_id {
                        for existing in self.state.get_websockets() {
                            if let Ok(Some(meta)) = existing.deserialize_attachment::<SocketAttachment>() {
                                if meta.client_kind.as_deref() == Some("agent")
                                    && meta.profile_id.as_deref() == Some(pid.as_str())
                                {
                                    let _ = existing.close(Some(4002), Some("replaced_by_new_connection"));
                                    replaced_sockets.push(existing);
                                }
                            }
                        }
                    }
                } else if client_kind.as_deref() == Some("web") {
                    let all_ws = self.state.get_websockets();
                    let web_meta: Vec<(usize, i64)> = all_ws
                        .iter()
                        .enumerate()
                        .filter_map(|(i, s)| {
                            let meta = s.deserialize_attachment::<SocketAttachment>().ok().flatten()?;
                            if meta.client_kind.as_deref() == Some("web") {
                                Some((i, meta.connected_at.unwrap_or(0)))
                            } else {
                                None
                            }
                        })
                        .collect();
                    // Reserve 1 slot for the new socket
                    if web_meta.len() >= MAX_WEB_SOCKETS_PER_USER {
                        let to_evict = select_web_sockets_to_evict(&web_meta, MAX_WEB_SOCKETS_PER_USER - 1);
                        for idx in to_evict {
                            if let Some(old_ws) = all_ws.get(idx) {
                                let _ = old_ws.close(Some(1000), Some("too_many_connections"));
                            }
                        }
                    }
                }
            }

            let pair = WebSocketPair::new()?;
            self.state.accept_web_socket(&pair.server);
            let _ = pair.server.serialize_attachment(&SocketAttachment {
                user_id,
                display_name,
                email,
                role,
                access_role,
                room_kind: room_kind.clone(),
                client_kind: client_kind.clone(),
                profile_id,
                machine_name,
                hostname,
                platform,
                agent_version,
                default_shell,
                detected_shells,
                active_runs: Some(0),
                connected_at: Some(connected_at),
            });

            match room_kind.as_deref() {
                Some("build-hub") => {
                    if client_kind.as_deref() == Some("agent") {
                        let replaced_refs: Vec<&WebSocket> = replaced_sockets.iter().collect();
                        self.broadcast_agents_online(&replaced_refs);
                    } else {
                        let agents = self.collect_online_agents(&[]);
                        let snapshot = serde_json::json!({
                            "type": "agents_online",
                            "agents": agents,
                        })
                        .to_string();
                        let _ = pair.server.send_with_str(&snapshot);
                    }
                }
                Some("build-template") => {
                    let mut builds = self.load_active_builds().await;
                    if prune_expired_active_builds(&mut builds, now_ms()) {
                        self.save_active_builds(&builds).await;
                    }
                    let snapshot = serde_json::json!({
                        "type": "active_builds_snapshot",
                        "builds": builds.values().cloned().collect::<Vec<_>>(),
                    })
                    .to_string();
                    let _ = pair.server.send_with_str(&snapshot);
                }
                _ => {
                    self.broadcast_presence(None);
                }
            }

            return Response::from_websocket(pair.client);
        }

        Response::error("Not found", 404)
    }

    async fn websocket_message(
        &self,
        ws: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> Result<()> {
        let WebSocketIncomingMessage::String(text) = message else {
            return Ok(());
        };
        let meta = ws.deserialize_attachment::<SocketAttachment>().ok().flatten();
        let room_kind = meta.as_ref().and_then(|m| m.room_kind.as_deref());
        let sender_kind = meta.as_ref().and_then(|m| m.client_kind.as_deref());
        let max_bytes = if room_kind == Some("build-hub") {
            MAX_WS_HUB_MSG_BYTES
        } else {
            MAX_WS_OTHER_MSG_BYTES
        };
        if text.len() > max_bytes {
            return Ok(());
        }
        let Ok(data) = serde_json::from_str::<Value>(&text) else {
            return Ok(());
        };
        let Some(msg_type) = data.get("type").and_then(|v| v.as_str()) else {
            return Ok(());
        };

        if msg_type == "ping" {
            let pong = serde_json::json!({ "type": "pong", "ts": now_ms() }).to_string();
            let _ = ws.send_with_str(&pong);
            return Ok(());
        }

        if room_kind == Some("build-hub") {
            match msg_type {
                // Web -> Target Agent relay
                "build_run" | "build_exec" | "build_stop" | "check_paths" | "k8s_collect"
                | "k8s_set_image" | "run_attach" | "list_runs" | "k8s_list_pods"
                | "k8s_pod_events" | "k8s_logs_start" | "k8s_logs_stop" | "k8s_pod_http" => {
                    if sender_kind != Some("web") {
                        return Ok(());
                    }
                    let target_profile = data
                        .get("targetProfileId")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let mut delivered = false;
                    if let Some(pid) = target_profile {
                        for sock in self.state.get_websockets() {
                            if let Ok(Some(sm)) = sock.deserialize_attachment::<SocketAttachment>() {
                                if sm.client_kind.as_deref() == Some("agent")
                                    && sm.profile_id.as_deref() == Some(pid)
                                {
                                    if sock.send_with_str(&text).is_ok() {
                                        delivered = true;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                    if !delivered {
                        if let Some(reply) = build_offline_delivery_reply(msg_type, &data) {
                            let _ = ws.send_with_str(&reply.to_string());
                        }
                    }
                }
                // Agent -> All Web sockets relay (strictly blocks web spoofing)
                "build_event" | "rpc_result" | "agent_status" | "k8s_log_event" => {
                    if !should_forward_agent_event(sender_kind, msg_type) {
                        return Ok(());
                    }
                    let mut meta_changed = false;
                    if msg_type == "agent_status" {
                        if let Some(mut updated_meta) = meta.clone() {
                            if let Some(v) = data.get("hostname").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                                if updated_meta.hostname.as_deref() != Some(v) {
                                    updated_meta.hostname = Some(v.to_string());
                                    meta_changed = true;
                                }
                            }
                            if let Some(v) = data.get("platform").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                                if updated_meta.platform.as_deref() != Some(v) {
                                    updated_meta.platform = Some(v.to_string());
                                    meta_changed = true;
                                }
                            }
                            if let Some(v) = data.get("version").or_else(|| data.get("agentVersion")).and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                                if updated_meta.agent_version.as_deref() != Some(v) {
                                    updated_meta.agent_version = Some(v.to_string());
                                    meta_changed = true;
                                }
                            }
                            if let Some(v) = data.get("defaultShell").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                                if updated_meta.default_shell.as_deref() != Some(v) {
                                    updated_meta.default_shell = Some(v.to_string());
                                    meta_changed = true;
                                }
                            }
                            if let Some(arr) = data.get("detectedShells").and_then(|x| x.as_array()) {
                                if updated_meta.detected_shells.as_ref() != Some(arr) {
                                    updated_meta.detected_shells = Some(arr.clone());
                                    meta_changed = true;
                                }
                            }
                            if let Some(n) = data.get("activeRuns").and_then(|x| x.as_i64()) {
                                if updated_meta.active_runs != Some(n) {
                                    updated_meta.active_runs = Some(n);
                                    meta_changed = true;
                                }
                            }
                            if meta_changed {
                                let _ = ws.serialize_attachment(&updated_meta);
                            }
                        }
                    }
                    let enriched = match (meta.as_ref().and_then(|m| m.profile_id.as_deref()), data.as_object()) {
                        (Some(pid), Some(obj)) => {
                            let mut cloned = obj.clone();
                            cloned.insert("profileId".to_string(), Value::String(pid.to_string()));
                            Value::Object(cloned).to_string()
                        }
                        _ => text,
                    };
                    self.broadcast_to_kind(&enriched, "web");
                    if meta_changed {
                        self.broadcast_agents_online(&[]);
                    }
                }
                _ => {}
            }
            return Ok(());
        }

        if room_kind == Some("build-template") {
            let access_role = meta.as_ref().and_then(|m| m.access_role.as_deref());
            if !can_mutate_build_template(access_role) {
                return Ok(());
            }
            match msg_type {
                "build_started" => {
                    let project_id = data.get("projectId").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let env_id = data.get("envId").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if project_id.is_empty()
                        || env_id.is_empty()
                        || project_id.len() > MAX_BUILD_KEY_LEN
                        || env_id.len() > MAX_BUILD_KEY_LEN
                    {
                        return Ok(());
                    }
                    let now = now_ms();
                    let version_value = data
                        .get("versionValue")
                        .and_then(|v| v.as_str())
                        .map(|s| truncate_str(s.trim(), 64));
                    let machine_name = data
                        .get("machineName")
                        .and_then(|v| v.as_str())
                        .map(|s| truncate_str(s.trim(), 64));
                    let entry = serde_json::json!({
                        "projectId": project_id,
                        "envId": env_id,
                        "versionValue": version_value,
                        "machineName": machine_name,
                        "userName": meta.as_ref().map(|m| truncate_str(&m.display_name, 64)),
                        "userId": meta.as_ref().map(|m| m.user_id.as_str()),
                        "startedAt": now,
                        "expiresAt": now + ACTIVE_BUILD_TTL_MS,
                    });
                    let key = format!("{project_id}::{env_id}");
                    let mut builds = self.load_active_builds().await;
                    prune_expired_active_builds(&mut builds, now);
                    if !builds.contains_key(&key) && builds.len() >= MAX_ACTIVE_BUILDS_PER_TEMPLATE {
                        if let Some(oldest_key) = builds
                            .iter()
                            .min_by_key(|(_, v)| v.get("startedAt").and_then(|t| t.as_i64()).unwrap_or(0))
                            .map(|(k, _)| k.clone())
                        {
                            builds.remove(&oldest_key);
                        }
                    }
                    builds.insert(key, entry.clone());
                    self.save_active_builds(&builds).await;
                    let payload = build_started_broadcast_payload(&entry).to_string();
                    self.broadcast_raw(&payload, None);
                }
                "build_finished" => {
                    let project_id = data.get("projectId").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let env_id = data.get("envId").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if project_id.is_empty()
                        || env_id.is_empty()
                        || project_id.len() > MAX_BUILD_KEY_LEN
                        || env_id.len() > MAX_BUILD_KEY_LEN
                    {
                        return Ok(());
                    }
                    let key = format!("{project_id}::{env_id}");
                    let mut builds = self.load_active_builds().await;
                    prune_expired_active_builds(&mut builds, now_ms());
                    let can_remove = match builds.get(&key) {
                        Some(existing) => {
                            let owner_uid = existing.get("userId").and_then(|v| v.as_str());
                            let actor_uid = meta.as_ref().map(|m| m.user_id.as_str());
                            matches!(access_role, Some("admin" | "owner"))
                                || owner_uid.is_none()
                                || owner_uid == actor_uid
                        }
                        None => true,
                    };
                    if !can_remove {
                        return Ok(());
                    }
                    builds.remove(&key);
                    self.save_active_builds(&builds).await;
                    let out = serde_json::json!({
                        "type": "build_finished",
                        "projectId": project_id,
                        "envId": env_id,
                        "status": data.get("status").and_then(|v| v.as_str()).map(|s| truncate_str(s, 32)),
                        "userId": meta.as_ref().map(|m| m.user_id.as_str()),
                        "userName": meta.as_ref().map(|m| truncate_str(&m.display_name, 64)),
                    });
                    self.broadcast_raw(&out.to_string(), None);
                }
                "k8s_synced" | "template_version_updated" => {
                    let mut out = data.clone();
                    if let (Some(obj), Some(ref m)) = (out.as_object_mut(), &meta) {
                        obj.insert("userId".to_string(), Value::String(m.user_id.clone()));
                        obj.insert("userName".to_string(), Value::String(m.display_name.clone()));
                    }
                    self.broadcast_raw(&out.to_string(), None);
                }
                _ => {}
            }
            return Ok(());
        }

        // Legacy chat / note-live handling
        match msg_type {
            "typing" => {
                let payload = serde_json::json!({
                    "type": "typing",
                    "userId": meta.as_ref().map(|m| m.user_id.as_str()),
                    "displayName": meta.as_ref().map(|m| m.display_name.as_str()),
                    "ts": now_ms(),
                })
                .to_string();
                self.broadcast_raw(&payload, Some(&ws));
            }
            "editing" => {
                let active = data.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
                let field = data
                    .get("field")
                    .and_then(|v| v.as_str())
                    .filter(|s| *s == "title" || *s == "content");
                let payload = serde_json::json!({
                    "type": "editing",
                    "userId": meta.as_ref().map(|m| m.user_id.as_str()),
                    "displayName": meta.as_ref().map(|m| m.display_name.as_str()),
                    "email": meta.as_ref().and_then(|m| m.email.as_deref()),
                    "active": active,
                    "field": field,
                    "ts": now_ms(),
                })
                .to_string();
                self.broadcast_raw(&payload, Some(&ws));
            }
            _ => {}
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
        let meta = ws.deserialize_attachment::<SocketAttachment>().ok().flatten();
        let _ = ws.close(None, None::<&str>);
        self.on_socket_disconnected(&ws, meta.as_ref());
        Ok(())
    }

    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        let meta = ws.deserialize_attachment::<SocketAttachment>().ok().flatten();
        let _ = ws.close(None, None::<&str>);
        self.on_socket_disconnected(&ws, meta.as_ref());
        Ok(())
    }
}

impl ChatRoomDO {
    fn on_socket_disconnected(&self, ws: &WebSocket, meta: Option<&SocketAttachment>) {
        match meta.and_then(|m| m.room_kind.as_deref()) {
            Some("build-hub") => {
                let kind = meta.and_then(|m| m.client_kind.as_deref());
                if kind == Some("agent") {
                    self.broadcast_agents_online(&[ws]);
                } else if kind == Some("web") {
                    let remaining_web = self
                        .state
                        .get_websockets()
                        .into_iter()
                        .filter(|s| {
                            if s == ws {
                                return false;
                            }
                            s.deserialize_attachment::<SocketAttachment>()
                                .ok()
                                .flatten()
                                .and_then(|m| m.client_kind)
                                .as_deref()
                                == Some("web")
                        })
                        .count();
                    if remaining_web == 0 {
                        let payload = serde_json::json!({ "type": "web_clients_empty" }).to_string();
                        self.broadcast_to_kind(&payload, "agent");
                    }
                }
            }
            Some("build-template") => {}
            _ => {
                self.broadcast_presence(Some(ws));
            }
        }
    }

    async fn load_active_builds(&self) -> BTreeMap<String, Value> {
        self.state
            .storage()
            .get::<BTreeMap<String, Value>>(ACTIVE_BUILDS_STORAGE_KEY)
            .await
            .ok()
            .flatten()
            .unwrap_or_default()
    }

    async fn save_active_builds(&self, map: &BTreeMap<String, Value>) {
        let _ = self.state.storage().put(ACTIVE_BUILDS_STORAGE_KEY, map).await;
    }

    fn collect_online_agents(&self, exclude: &[&WebSocket]) -> Vec<Value> {
        let mut entries: Vec<(String, i64, Value)> = Vec::new();
        for ws in self.state.get_websockets() {
            if exclude.iter().any(|ex| *ex == &ws) {
                continue;
            }
            if let Ok(Some(meta)) = ws.deserialize_attachment::<SocketAttachment>() {
                if meta.client_kind.as_deref() != Some("agent") {
                    continue;
                }
                let Some(profile_id) = meta.profile_id.filter(|s| !s.is_empty()) else {
                    continue;
                };
                let connected_at = meta.connected_at.unwrap_or(0);
                entries.push((
                    profile_id.clone(),
                    connected_at,
                    serde_json::json!({
                        "profileId": profile_id,
                        "machineName": meta.machine_name.unwrap_or(meta.display_name),
                        "hostname": meta.hostname,
                        "platform": meta.platform,
                        "agentVersion": meta.agent_version,
                        "defaultShell": meta.default_shell,
                        "detectedShells": meta.detected_shells.unwrap_or_default(),
                        "activeRuns": meta.active_runs.unwrap_or(0),
                        "connectedAt": connected_at,
                    }),
                ));
            }
        }
        dedupe_online_agents(&entries)
    }

    fn broadcast_agents_online(&self, exclude: &[&WebSocket]) {
        let agents = self.collect_online_agents(exclude);
        let payload = serde_json::json!({
            "type": "agents_online",
            "agents": agents,
        })
        .to_string();
        self.broadcast_to_kind(&payload, "web");
    }

    fn broadcast_to_kind(&self, payload: &str, target_kind: &str) {
        for ws in self.state.get_websockets() {
            if let Ok(Some(meta)) = ws.deserialize_attachment::<SocketAttachment>() {
                if meta.client_kind.as_deref() == Some(target_kind) {
                    let _ = ws.send_with_str(payload);
                }
            }
        }
    }

    fn broadcast_presence(&self, exclude: Option<&WebSocket>) {
        let sockets = self.state.get_websockets();
        let mut online_users: BTreeMap<String, (String, Option<String>, Option<String>)> =
            BTreeMap::new();
        for s in sockets {
            if exclude.is_some_and(|ex| ex == &s) {
                continue;
            }
            if let Ok(Some(meta)) = s.deserialize_attachment::<SocketAttachment>() {
                if !meta.user_id.is_empty() {
                    online_users.insert(
                        meta.user_id,
                        (meta.display_name, meta.email, meta.role),
                    );
                }
            }
        }
        let online_ids: Vec<&str> = online_users.keys().map(|k| k.as_str()).collect();
        let peers: Vec<Value> = online_users
            .iter()
            .map(|(uid, (display_name, email, role))| {
                serde_json::json!({
                    "userId": uid,
                    "displayName": display_name,
                    "email": email,
                    "role": role,
                })
            })
            .collect();
        let payload = serde_json::json!({
            "type": "presence",
            "onlineUserIds": online_ids,
            "peers": peers,
            "count": online_users.len(),
        })
        .to_string();
        self.broadcast_raw(&payload, None);
    }

    fn broadcast_raw(&self, payload: &str, exclude: Option<&WebSocket>) {
        for ws in self.state.get_websockets() {
            if exclude.is_some_and(|ex| ex == &ws) {
                continue;
            }
            let _ = ws.send_with_str(payload);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_prune_expired_active_builds_removes_stale_entries_only() {
        let mut map = BTreeMap::new();
        map.insert(
            "p1::sit".to_string(),
            serde_json::json!({ "projectId": "p1", "envId": "sit", "expiresAt": 999 }),
        );
        map.insert(
            "p2::uat".to_string(),
            serde_json::json!({ "projectId": "p2", "envId": "uat", "expiresAt": 1001 }),
        );
        let changed = prune_expired_active_builds(&mut map, 1000);
        assert!(changed);
        assert!(!map.contains_key("p1::sit"));
        assert!(map.contains_key("p2::uat"));
    }

    #[test]
    fn test_select_web_sockets_to_evict_caps_at_twenty() {
        let sockets: Vec<(usize, i64)> = (0..25).map(|i| (i, (i as i64) * 10)).collect();
        let evicted = select_web_sockets_to_evict(&sockets, MAX_WEB_SOCKETS_PER_USER);
        assert_eq!(evicted, vec![0, 1, 2, 3, 4]);
    }

    #[test]
    fn test_should_forward_agent_event_blocks_web_spoofing() {
        assert!(should_forward_agent_event(Some("agent"), "build_event"));
        assert!(should_forward_agent_event(Some("agent"), "rpc_result"));
        assert!(should_forward_agent_event(Some("agent"), "agent_status"));
        assert!(should_forward_agent_event(Some("agent"), "k8s_log_event"));
        assert!(!should_forward_agent_event(Some("web"), "build_event"));
        assert!(!should_forward_agent_event(Some("web"), "k8s_log_event"));
        assert!(!should_forward_agent_event(None, "rpc_result"));
        assert!(!should_forward_agent_event(None, "k8s_log_event"));
        assert!(!should_forward_agent_event(Some("agent"), "build_run"));
    }

    #[test]
    fn test_can_mutate_build_template_blocks_viewers() {
        assert!(can_mutate_build_template(Some("admin")));
        assert!(can_mutate_build_template(Some("owner")));
        assert!(can_mutate_build_template(Some("edit")));
        assert!(!can_mutate_build_template(Some("view")));
        assert!(!can_mutate_build_template(Some("none")));
        assert!(!can_mutate_build_template(None));
    }

    #[test]
    fn test_build_started_broadcast_payload_includes_type() {
        let entry = serde_json::json!({
            "projectId": "p1",
            "envId": "sit",
            "versionValue": "1.0.5",
            "startedAt": 1000,
        });
        let payload = build_started_broadcast_payload(&entry);
        assert_eq!(payload.get("type").and_then(|v| v.as_str()), Some("build_started"));
        assert_eq!(payload.get("projectId").and_then(|v| v.as_str()), Some("p1"));
        assert_eq!(payload.get("envId").and_then(|v| v.as_str()), Some("sit"));
        assert!(entry.get("type").is_none());
    }

    #[test]
    fn test_dedupe_online_agents_keeps_newest_connected_at() {
        let entries = vec![
            (
                "prof_a".to_string(),
                200,
                serde_json::json!({ "profileId": "prof_a", "connectedAt": 200, "machineName": "new" }),
            ),
            (
                "prof_a".to_string(),
                100,
                serde_json::json!({ "profileId": "prof_a", "connectedAt": 100, "machineName": "old" }),
            ),
            (
                "prof_b".to_string(),
                150,
                serde_json::json!({ "profileId": "prof_b", "connectedAt": 150, "machineName": "b" }),
            ),
        ];
        let deduped = dedupe_online_agents(&entries);
        assert_eq!(deduped.len(), 2);
        assert_eq!(deduped[0].get("machineName").and_then(|v| v.as_str()), Some("new"));
        assert_eq!(deduped[1].get("machineName").and_then(|v| v.as_str()), Some("b"));
    }

    #[test]
    fn test_build_offline_delivery_reply_handles_rpc_build_and_logs() {
        let rpc = build_offline_delivery_reply(
            "check_paths",
            &serde_json::json!({ "reqId": "r1", "targetProfileId": "p1" }),
        )
        .expect("rpc reply");
        assert_eq!(rpc.get("type").and_then(|v| v.as_str()), Some("rpc_result"));
        assert_eq!(rpc.get("code").and_then(|v| v.as_str()), Some("AGENT_OFFLINE"));

        let run = build_offline_delivery_reply(
            "build_run",
            &serde_json::json!({ "runId": "run-1", "originClientId": "tab-1", "targetProfileId": "p1" }),
        )
        .expect("build_run reply");
        assert_eq!(run.get("type").and_then(|v| v.as_str()), Some("build_event"));
        assert_eq!(run.get("originClientId").and_then(|v| v.as_str()), Some("tab-1"));
        assert_eq!(run.pointer("/event/type").and_then(|v| v.as_str()), Some("run_end"));
        assert_eq!(run.pointer("/event/runId").and_then(|v| v.as_str()), Some("run-1"));
        assert_eq!(run.pointer("/event/ok").and_then(|v| v.as_bool()), Some(false));

        let exec = build_offline_delivery_reply(
            "build_exec",
            &serde_json::json!({ "runId": "exec-1", "targetProfileId": "p1" }),
        )
        .expect("build_exec reply");
        assert_eq!(exec.pointer("/event/error").and_then(|v| v.as_str()), Some("PC Agent đang Offline"));

        let log_err = build_offline_delivery_reply(
            "k8s_logs_start",
            &serde_json::json!({ "streamId": "s1" }),
        )
        .expect("log reply");
        assert_eq!(log_err.get("type").and_then(|v| v.as_str()), Some("k8s_log_event"));
        assert_eq!(log_err.pointer("/event/type").and_then(|v| v.as_str()), Some("log_error"));

        let pod_http_err = build_offline_delivery_reply(
            "k8s_pod_http",
            &serde_json::json!({ "reqId": "req-pod-1", "targetProfileId": "p1" }),
        )
        .expect("pod http rpc reply");
        assert_eq!(pod_http_err.get("type").and_then(|v| v.as_str()), Some("rpc_result"));
        assert_eq!(pod_http_err.get("code").and_then(|v| v.as_str()), Some("AGENT_OFFLINE"));

        assert!(build_offline_delivery_reply("build_stop", &serde_json::json!({ "runId": "r1" })).is_none());
    }

    #[test]
    fn test_max_ws_hub_msg_bytes_is_one_mb() {
        assert_eq!(MAX_WS_HUB_MSG_BYTES, 1024 * 1024);
    }

    #[test]
    fn test_evaluate_sliding_window_rate_limit() {
        let mut ts = Vec::new();
        assert_eq!(evaluate_sliding_window_rate_limit(&mut ts, 10_000, 2, 60_000), (true, 1, 0));
        assert_eq!(evaluate_sliding_window_rate_limit(&mut ts, 20_000, 2, 60_000), (true, 0, 0));
        let (allowed, rem, retry) = evaluate_sliding_window_rate_limit(&mut ts, 30_000, 2, 60_000);
        assert!(!allowed);
        assert_eq!(rem, 0);
        assert_eq!(retry, 40_000);
        // After oldest expires, next attempt succeeds
        assert_eq!(evaluate_sliding_window_rate_limit(&mut ts, 70_001, 2, 60_000), (true, 0, 0));
    }

    #[test]
    fn test_ws_auto_response_literals_match_canonical_ping_pong() {
        assert_eq!(WS_AUTO_PING_PAYLOAD, r#"{"type":"ping"}"#);
        assert_eq!(WS_AUTO_PONG_PAYLOAD, r#"{"type":"pong"}"#);
        let ping_json: Value = serde_json::from_str(WS_AUTO_PING_PAYLOAD).expect("valid ping json");
        let pong_json: Value = serde_json::from_str(WS_AUTO_PONG_PAYLOAD).expect("valid pong json");
        assert_eq!(ping_json.get("type").and_then(|v| v.as_str()), Some("ping"));
        assert_eq!(pong_json.get("type").and_then(|v| v.as_str()), Some("pong"));
    }
}
