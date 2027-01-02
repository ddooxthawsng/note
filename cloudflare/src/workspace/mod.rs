mod approvals;
mod capabilities;
mod definitions;
mod runs;

use crate::auth::{
    authenticate, check_rate_limit_distributed, client_ip, extract_bearer_token, load_user_uncached,
};
use crate::crypto::sha256_hex;
use crate::domain::{generate_id, require_feature_permission, FeaturePermission};
use crate::error::AppError;
use crate::http::{
    build_internal_ws_headers, d1_i64, d1_str, json_response, now_ms, read_json_body,
};
use serde::Deserialize;
use serde_json::{json, Value};
use worker::{D1Database, Env, Method, Request, RequestInit, Response};

pub(crate) const TTL: i64 = 300_000;
pub(crate) const APPROVAL_TTL_MS: i64 = 15 * 60_000;
pub(crate) const ACTIVE_PHASES_SQL: &str =
    "('queued','preflight','planning','reviewing','running','waiting_approval','blocked','stopping')";

pub(crate) type Reply = Result<Response, AppError>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pair {
    alias: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Enroll {
    code: String,
}

#[derive(Deserialize)]
pub(crate) struct Machine {
    pub id: String,
    pub owner: String,
    #[serde(default = "default_generation")]
    pub generation: i64,
}

fn default_generation() -> i64 {
    1
}

pub(crate) fn invalid() -> AppError {
    AppError::BadRequest("Dữ liệu Workspace không hợp lệ.".into())
}
pub(crate) fn invalid_msg(msg: &str) -> AppError {
    AppError::BadRequest(msg.to_string())
}
pub(crate) fn unauthorized() -> AppError {
    AppError::Unauthorized("Mã máy không hợp lệ hoặc đã hết hạn.".into())
}
pub(crate) fn conflict() -> AppError {
    AppError::Conflict("Trạng thái đã thay đổi. Hãy tải lại Workspace.".into())
}
pub(crate) fn conflict_msg(msg: &str) -> AppError {
    AppError::Conflict(msg.to_string())
}
pub(crate) fn gone_msg(msg: &str) -> AppError {
    AppError::Gone(msg.to_string())
}
pub(crate) fn missing() -> AppError {
    AppError::NotFound("Không tìm thấy tài nguyên Workspace.".into())
}

pub(crate) fn valid_id(s: &str) -> bool {
    (8..=80).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

pub(crate) fn valid_slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && !s.contains("--")
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !s.starts_with('-')
        && !s.ends_with('-')
}

pub(crate) fn alias(s: &str) -> Result<&str, AppError> {
    let s = s.trim();
    if s.is_empty()
        || s.chars().count() > 60
        || s.chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':'))
    {
        return Err(invalid());
    }
    Ok(s)
}

pub(crate) async fn authorize_owner(env: &Env, uid: &str) -> Result<(), AppError> {
    let user = load_user_uncached(env, uid)
        .await?
        .ok_or_else(unauthorized)?;
    if user.status != "approved" || user.must_change_password {
        return Err(unauthorized());
    }
    require_feature_permission(&user, FeaturePermission::AgentWorkspace)
}

pub(crate) async fn notify(env: &Env, uid: &str) {
    crate::events::notify_users_by_uids(
        env,
        &[uid.to_owned()],
        &json!({"type":"workspace_changed"}),
    )
    .await;
}

pub(crate) async fn hub(env: &Env, uid: &str, path: &str, payload: Option<&str>) -> Reply {
    let stub = env
        .durable_object("CHAT_ROOM")?
        .get_by_name(&format!("workspace-hub:{uid}"))?;
    let mut init = RequestInit::new();
    if let Some(body) = payload {
        init.with_method(Method::Post);
        init.with_body(Some(worker::wasm_bindgen::JsValue::from_str(body)));
    }
    Ok(stub
        .fetch_with_request(Request::new_with_init(
            &format!("https://do/{path}"),
            &init,
        )?)
        .await?)
}

pub(crate) async fn record_audit(
    db: &D1Database,
    owner: &str,
    run_id: &str,
    approval_id: Option<&str>,
    actor_kind: &str,
    actor_id: &str,
    event_kind: &str,
    request_id: &str,
    detail: &Value,
    now: i64,
) {
    let detail_str = detail.to_string();
    let stmt = db.prepare(
        "INSERT OR IGNORE INTO aw_audit(id, owner, run_id, approval_id, actor_kind, actor_id, event_kind, request_id, detail_json, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    let approval_val = match approval_id {
        Some(a) => d1_str(a),
        None => worker::wasm_bindgen::JsValue::NULL,
    };
    if let Ok(bound) = stmt.bind(&[
        d1_str(&generate_id()),
        d1_str(owner),
        d1_str(run_id),
        approval_val,
        d1_str(actor_kind),
        d1_str(actor_id),
        d1_str(event_kind),
        d1_str(request_id),
        d1_str(&detail_str),
        d1_i64(now),
    ]) {
        let _ = bound.run().await;
    }
}

pub(crate) async fn revoke_user_access(env: &Env, db: &D1Database, uid: &str, now: i64) {
    let sql = format!(
        "UPDATE aw_runs SET stop=1, phase='cancelled', updated_at=? WHERE owner=? AND phase IN {ACTIVE_PHASES_SQL}"
    );
    if let Ok(bound) = db.prepare(sql).bind(&[d1_i64(now), d1_str(uid)]) {
        let _ = bound.run().await;
    }
    if let Ok(bound) = db
        .prepare(
            "UPDATE aw_approvals SET status='cancelled', version=version+1, updated_at=?
             WHERE owner=? AND status IN ('pending','approved')",
        )
        .bind(&[d1_i64(now), d1_str(uid)])
    {
        let _ = bound.run().await;
    }
    record_audit(
        db,
        uid,
        "account",
        None,
        "system",
        "access_revoked",
        "access_revoked",
        &format!("revoke-{uid}-{now}"),
        &json!({}),
        now,
    )
    .await;
    let _ = hub(env, uid, "kick-all", Some("{}")).await;
    notify(env, uid).await;
}

pub(crate) async fn online(env: &Env, uid: &str) -> Result<Vec<String>, AppError> {
    let mut resp = hub(env, uid, "online-agents", None).await?;
    let data = resp.json::<Value>().await?;
    Ok(data["agents"]
        .as_array()
        .ok_or_else(|| AppError::Internal("Invalid presence snapshot".into()))?
        .iter()
        .filter_map(|a| a["profileId"].as_str().map(String::from))
        .collect())
}

pub(crate) async fn expire_all(db: &D1Database, uid: &str) -> Result<(), AppError> {
    let now = now_ms();
    db.prepare(
        "UPDATE aw_runs
         SET phase='expired', updated_at=?
         WHERE owner=? AND phase='queued' AND created_at<=?",
    )
    .bind(&[d1_i64(now), d1_str(uid), d1_i64(now - TTL)])?
    .run()
    .await?;
    if let Ok(bound) = db
        .prepare(
            "UPDATE aw_approvals
             SET status='expired', version=version+1, updated_at=?
             WHERE owner=? AND status IN ('pending','approved') AND expires_at<=?",
        )
        .bind(&[d1_i64(now), d1_str(uid), d1_i64(now)])
    {
        let _ = bound.run().await;
    }
    Ok(())
}

async fn overview(req: &Request, env: &Env, db: &D1Database, uid: &str) -> Reply {
    expire_all(db, uid).await?;
    let now = now_ms();
    let machines: Vec<Value> = db
        .prepare(
            "SELECT id, alias, generation
             FROM aw_machines
             WHERE owner=? AND token_hash IS NOT NULL AND revoked_at IS NULL
             ORDER BY created_at DESC",
        )
        .bind(&[d1_str(uid)])?
        .all()
        .await?
        .results()?;
    let bindings = runs::load_bindings_for_overview(db, uid).await?;
    let runs_list = runs::load_runs_for_overview(db, uid).await?;
    let defs = definitions::load_all_definitions(db, uid).await?;
    let checkpoints = runs::load_recent_checkpoints(db, uid).await?;
    let approval_items = approvals::load_approvals_for_user(req, env, db, uid, now).await?;
    let caps = capabilities::load_capabilities_for_overview(db, uid).await?;
    let metrics = capabilities::load_metrics_summary(db, uid).await;
    let live = online(env, uid).await?;
    json_response(
        &json!({
            "machines": machines,
            "bindings": bindings,
            "runs": runs_list,
            "definitions": defs,
            "checkpoints": checkpoints,
            "approvals": approval_items,
            "capabilities": caps,
            "metrics": metrics,
            "online": live,
            "serverNow": now,
        }),
        200,
    )
}

async fn enroll(req: &mut Request, env: &Env, db: &D1Database) -> Reply {
    check_rate_limit_distributed(
        env,
        &format!("workspace-enroll:{}", client_ip(req)),
        12,
        60_000,
    )
    .await?;
    let body: Enroll = read_json_body(req).await?;
    if !valid_id(&body.code) {
        return Err(unauthorized());
    }
    let hash = d1_str(&sha256_hex(&body.code));
    let machine = db
        .prepare(
            "SELECT owner, id, generation
             FROM aw_machines
             WHERE pair_hash=? AND pair_until>? AND revoked_at IS NULL",
        )
        .bind(&[hash.clone(), d1_i64(now_ms())])?
        .first::<Machine>(None)
        .await?
        .ok_or_else(unauthorized)?;
    authorize_owner(env, &machine.owner).await?;
    let token = format!("aw_{}{}", generate_id(), generate_id());
    db.prepare(
        "UPDATE aw_machines
         SET pair_hash=NULL, token_hash=?
         WHERE id=? AND pair_hash=? AND pair_until>? AND revoked_at IS NULL
         RETURNING id",
    )
    .bind(&[
        d1_str(&sha256_hex(&token)),
        d1_str(&machine.id),
        hash,
        d1_i64(now_ms()),
    ])?
    .first::<Value>(None)
    .await?
    .ok_or_else(unauthorized)?;
    notify(env, &machine.owner).await;
    json_response(&json!({"machineId": machine.id, "token": token}), 201)
}

pub async fn handle(req: &mut Request, env: &Env, route: &str) -> Reply {
    let db = env.d1("DB")?;
    let method = req.method();
    if route == "machine/enroll" && method == Method::Post {
        return enroll(req, env, &db).await;
    }
    if let Some(rest) = route.strip_prefix("machine/") {
        let token = extract_bearer_token(req, false)
            .filter(|t| t.starts_with("aw_") && valid_id(t))
            .ok_or_else(unauthorized)?;
        let machine = db
            .prepare(
                "SELECT id, owner, generation FROM aw_machines WHERE token_hash=? AND revoked_at IS NULL",
            )
            .bind(&[d1_str(&sha256_hex(&token))])?
            .first::<Machine>(None)
            .await?
            .ok_or_else(unauthorized)?;
        authorize_owner(env, &machine.owner).await?;
        return machine_routes(req, env, &db, &machine, rest).await;
    }
    let user = authenticate(req, env, false, true, false).await?;
    require_feature_permission(&user, FeaturePermission::AgentWorkspace)?;
    let uid = &user.uid;
    let parts: Vec<_> = route.split('/').collect();
    match (method, parts.as_slice()) {
        (Method::Get, ["overview"]) => overview(req, env, &db, uid).await,
        (Method::Post, ["pairings"]) => {
            let body: Pair = read_json_body(req).await?;
            let name = alias(&body.alias)?;
            check_rate_limit_distributed(env, &format!("workspace-pair:{uid}"), 10, 60_000).await?;
            let now = now_ms();
            let code = generate_id();
            db.prepare(
                "DELETE FROM aw_machines WHERE owner=? AND pair_hash IS NOT NULL AND pair_until<=?",
            )
            .bind(&[d1_str(uid), d1_i64(now)])?
            .run()
            .await?;
            db.prepare(
                "INSERT INTO aw_machines(id, owner, alias, pair_hash, pair_until, created_at)
                 VALUES(?, ?, ?, ?, ?, ?)",
            )
            .bind(&[
                d1_str(&generate_id()),
                d1_str(uid),
                d1_str(name),
                d1_str(&sha256_hex(&code)),
                d1_i64(now + TTL),
                d1_i64(now),
            ])?
            .run()
            .await?;
            json_response(&json!({"code": code, "expiresAt": now + TTL}), 201)
        }
        (Method::Get, ["definitions"]) => {
            let defs = definitions::load_all_definitions(&db, uid).await?;
            json_response(&json!({"definitions": defs}), 200)
        }
        (Method::Post, ["definitions"]) => definitions::save_definition(env, &db, uid, req).await,
        (Method::Post, ["definitions", "publish"]) => {
            definitions::publish_definition(env, &db, uid, req).await
        }
        (Method::Post, ["runs"]) => runs::create_run(env, &db, uid, req).await,
        (Method::Post, ["runs", id, "stop"]) => runs::stop_run(env, &db, uid, id).await,
        (Method::Get, ["runs", id, "checkpoints"]) => {
            runs::list_run_checkpoints(&db, uid, id).await
        }
        (Method::Post, ["runs", id, "checkpoint-requests"]) => {
            runs::request_manual_checkpoint(env, &db, uid, id, req).await
        }
        (Method::Post, ["bindings", id, "delete"]) => {
            runs::delete_binding(env, &db, uid, id).await
        }
        (Method::Get, ["approvals"]) => {
            expire_all(&db, uid).await?;
            let now = now_ms();
            let items = approvals::load_approvals_for_user(req, env, &db, uid, now).await?;
            json_response(&json!({"approvals": items, "serverNow": now}), 200)
        }
        (Method::Get, ["approvals", id]) => approvals::get_approval(req, env, &db, uid, id).await,
        (Method::Post, ["approvals", id, "decision"]) => {
            approvals::decide_approval(req, env, &db, uid, id).await
        }
        (Method::Get, ["metrics"]) => capabilities::get_metrics(&db, uid).await,
        (Method::Post, ["emergency-stop"]) => capabilities::emergency_stop(env, &db, uid).await,
        (Method::Post, ["machines", id, "revoke"]) => {
            let now = now_ms();
            let cancel_runs_sql = format!(
                "UPDATE aw_runs SET stop=1, phase='cancelled', updated_at=?
                 WHERE owner=? AND machine_id=? AND phase IN {ACTIVE_PHASES_SQL}"
            );
            db.batch(vec![
                db.prepare(
                    "UPDATE aw_machines
                     SET revoked_at=?, token_hash=NULL, pair_hash=NULL, generation=generation+1
                     WHERE owner=? AND id=? AND revoked_at IS NULL",
                )
                .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])?,
                db.prepare(cancel_runs_sql)
                    .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])?,
            ])
            .await?;
            if let Ok(bound) = db
                .prepare(
                    "UPDATE aw_approvals
                     SET status='cancelled', version=version+1, updated_at=?
                     WHERE owner=? AND machine_id=? AND status IN ('pending','approved')",
                )
                .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])
            {
                let _ = bound.run().await;
            }
            record_audit(
                &db,
                uid,
                id,
                None,
                "owner",
                uid,
                "machine_revoked",
                &format!("revoke-{id}-{now}"),
                &json!({"machineId": id}),
                now,
            )
            .await;
            let _ = hub(
                env,
                uid,
                "kick-agent",
                Some(&json!({"profileId": id}).to_string()),
            )
            .await;
            notify(env, uid).await;
            json_response(&json!({"ok": true}), 200)
        }
        _ => Err(missing()),
    }
}

async fn machine_routes(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    route: &str,
) -> Reply {
    let uid = &m.owner;
    let mid = &m.id;
    let parts: Vec<_> = route.split('/').collect();
    match (req.method(), parts.as_slice()) {
        (Method::Get, ["ws"]) => {
            if !req
                .headers()
                .get("Upgrade")?
                .is_some_and(|v| v.eq_ignore_ascii_case("websocket"))
            {
                return Err(AppError::UpgradeRequired("WebSocket required".into()));
            }
            let headers = build_internal_ws_headers(
                req,
                &[
                    ("X-Room-Kind", "workspace-hub"),
                    ("X-Client-Kind", "agent"),
                    ("X-User-Id", uid),
                    ("X-Profile-Id", mid),
                ],
            )?;
            let stub = env
                .durable_object("CHAT_ROOM")?
                .get_by_name(&format!("workspace-hub:{uid}"))?;
            let mut init = RequestInit::new();
            init.with_headers(headers);
            let response = stub
                .fetch_with_request(Request::new_with_init("https://do/ws", &init)?)
                .await?;
            notify(env, uid).await;
            Ok(response)
        }
        (Method::Post, ["bindings"]) => runs::machine_bind(req, env, db, m).await,
        (Method::Post, ["capabilities"]) => {
            capabilities::machine_register_capabilities(req, env, db, m).await
        }
        (Method::Get, ["inbox"]) => runs::machine_inbox(db, m).await,
        (Method::Post, ["runs", id, "claim"]) => runs::machine_claim_run(req, env, db, m, id).await,
        (Method::Post, ["runs", id, "events"]) => {
            runs::machine_post_event(req, env, db, m, id).await
        }
        (Method::Post, ["runs", id, "approvals"]) => {
            approvals::machine_create_approval(req, env, db, m, id).await
        }
        (Method::Post, ["approvals", id, "claim"]) => {
            approvals::machine_claim_approval(req, env, db, m, id).await
        }
        (Method::Post, ["approvals", id, "result"]) => {
            approvals::machine_report_approval_result(req, env, db, m, id).await
        }
        (Method::Post, ["checkpoints", id, "state"]) => {
            runs::machine_update_checkpoint_state(req, env, db, m, id).await
        }
        _ => Err(missing()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_valid_slug_and_id_rules() {
        assert!(valid_slug("java-review"));
        assert!(valid_slug("unit"));
        assert!(valid_slug("analyze-only"));
        assert!(!valid_slug("Java-Review"));
        assert!(!valid_slug("java--review"));
        assert!(!valid_slug("-bad"));
        assert!(!valid_slug("bad/path"));
        assert!(valid_id("request-12345"));
        assert!(!valid_id("short"));
        assert!(!valid_id("../traversal"));
    }
}
