use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{
    durable_object, DurableObject, Env, Error, Method, Request, Response, Result, State, WebSocket,
    WebSocketIncomingMessage, WebSocketPair,
};

use crate::http::now_ms;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SocketAttachment {
    user_id: String,
    display_name: String,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    role: Option<String>,
}

#[durable_object(websocket)]
pub struct ChatRoomDO {
    state: State,
    #[allow(dead_code)]
    env: Env,
}

impl DurableObject for ChatRoomDO {
    fn new(state: State, env: Env) -> Self {
        Self { state, env }
    }

    async fn fetch(&self, mut req: Request) -> Result<Response> {
        if req.path() == "/broadcast" && req.method() == Method::Post {
            let payload = req.text().await?;
            self.broadcast_raw(&payload, None);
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
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let role = req
                .headers()
                .get("X-User-Role")?
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());

            let pair = WebSocketPair::new()?;
            self.state.accept_web_socket(&pair.server);
            let _ = pair.server.serialize_attachment(&SocketAttachment {
                user_id,
                display_name,
                email,
                role,
            });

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
        let WebSocketIncomingMessage::String(text) = message else {
            return Ok(());
        };
        let Ok(data) = serde_json::from_str::<Value>(&text) else {
            return Ok(());
        };
        match data.get("type").and_then(|v| v.as_str()) {
            Some("ping") => {
                let pong = serde_json::json!({ "type": "pong", "ts": now_ms() }).to_string();
                let _ = ws.send_with_str(&pong);
            }
            Some("typing") => {
                let meta = ws.deserialize_attachment::<SocketAttachment>().ok().flatten();
                let payload = serde_json::json!({
                    "type": "typing",
                    "userId": meta.as_ref().map(|m| m.user_id.as_str()),
                    "displayName": meta.as_ref().map(|m| m.display_name.as_str()),
                    "ts": now_ms(),
                })
                .to_string();
                self.broadcast_raw(&payload, Some(&ws));
            }
            Some("editing") => {
                let meta = ws.deserialize_attachment::<SocketAttachment>().ok().flatten();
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
        let _ = ws.close(None, None::<&str>);
        self.broadcast_presence();
        Ok(())
    }

    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        let _ = ws.close(None, None::<&str>);
        self.broadcast_presence();
        Ok(())
    }
}

impl ChatRoomDO {
    fn broadcast_presence(&self) {
        let sockets = self.state.get_websockets();
        let mut online_users: BTreeMap<String, (String, Option<String>, Option<String>)> =
            BTreeMap::new();
        for s in sockets {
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
