use serde::Deserialize;
use serde_json::{json, Value};
use worker::{D1Database, Env, Request};

use super::{
    conflict, conflict_msg, expire_all, gone_msg, hub, invalid, invalid_msg, missing, notify,
    record_audit, valid_id, valid_slug, Machine, Reply, APPROVAL_TTL_MS,
};
use crate::auth::{check_rate_limit_distributed, extract_bearer_token, fetch_user_by_uid, get_jwt_secret};
use crate::crypto::{sha256_hex, verify_jwt, verify_password_async};
use crate::domain::generate_id;
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, json_response, now_ms, now_secs, read_json_body};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateApprovalBody {
    claim_id: String,
    seq: i64,
    action_kind: String,
    action_id: String,
    step_id: String,
    attempt: i64,
    checkpoint_id: String,
    checkpoint_digest: String,
    scope: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DecisionBody {
    decision: String,
    expected_version: i64,
    action_id: String,
    client_request_id: String,
    #[serde(default)]
    reason_code: Option<String>,
    #[serde(default)]
    password: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MachineApprovalClaimBody {
    claim_id: String,
    action_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MachineApprovalResultBody {
    claim_id: String,
    action_id: String,
    outcome: String,
}

async fn user_needs_reauth(req: &Request, env: &Env, db: &D1Database, uid: &str) -> bool {
    let Ok(secret) = get_jwt_secret(env) else {
        return false;
    };
    let Some(token) = extract_bearer_token(req, false) else {
        return false;
    };
    let Some(claims) = verify_jwt(&token, &secret) else {
        return false;
    };
    if now_secs().saturating_sub(claims.iat) <= 300 {
        return false;
    }
    let Ok(Some(user_row)) = fetch_user_by_uid(db, uid).await else {
        return false;
    };
    user_row
        .password_hash
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty())
        && user_row
            .password_salt
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
}

fn enrich_approval_row(mut row: Value, needs_reauth_for_write: bool) -> Value {
    let scope: Value = row
        .get("scopeJson")
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_else(|| json!({}));
    let is_write = row.get("actionKind").and_then(|v| v.as_str()) == Some("edit_workspace");
    if let Some(obj) = row.as_object_mut() {
        obj.remove("scopeJson");
        obj.insert("scope".into(), scope);
        obj.insert(
            "requiresReauth".into(),
            Value::Bool(is_write && needs_reauth_for_write),
        );
    }
    row
}

pub(crate) async fn load_approvals_for_user(
    req: &Request,
    env: &Env,
    db: &D1Database,
    uid: &str,
    _now: i64,
) -> Result<Vec<Value>, AppError> {
    let Ok(bound) = db
        .prepare(
            "SELECT a.id, a.run_id AS runId, a.machine_id AS machineId,
             a.binding_id AS bindingId, a.step_id AS stepId, a.attempt,
             a.action_kind AS actionKind, a.action_id AS actionId,
             a.checkpoint_id AS checkpointId, a.checkpoint_digest AS checkpointDigest,
             a.scope_json AS scopeJson, a.status, a.reason_code AS reasonCode,
             a.version, a.expires_at AS expiresAt, a.decided_at AS decidedAt,
             a.claimed_at AS claimedAt, a.completed_at AS completedAt,
             a.created_at AS createdAt, a.updated_at AS updatedAt,
             m.alias AS machine, b.alias AS project, r.goal AS runGoal, r.workflow
             FROM aw_approvals a
             JOIN aw_runs r ON r.id=a.run_id
             JOIN aw_machines m ON m.id=a.machine_id
             JOIN aw_bindings b ON b.id=a.binding_id
             WHERE a.owner=?
             ORDER BY CASE WHEN a.status='pending' THEN 0 ELSE 1 END, a.updated_at DESC
             LIMIT 60",
        )
        .bind(&[d1_str(uid)])
    else {
        return Ok(vec![]);
    };
    let Ok(res) = bound.all().await else {
        return Ok(vec![]);
    };
    let rows: Vec<Value> = res.results().unwrap_or_default();
    let needs_reauth = if rows
        .iter()
        .any(|r| r["status"] == "pending" && r["actionKind"] == "edit_workspace")
    {
        user_needs_reauth(req, env, db, uid).await
    } else {
        false
    };
    Ok(rows
        .into_iter()
        .map(|r| enrich_approval_row(r, needs_reauth))
        .collect())
}

pub(crate) async fn get_approval(
    req: &Request,
    env: &Env,
    db: &D1Database,
    uid: &str,
    id: &str,
) -> Reply {
    expire_all(db, uid).await?;
    let row = db
        .prepare(
            "SELECT a.id, a.run_id AS runId, a.machine_id AS machineId,
             a.binding_id AS bindingId, a.step_id AS stepId, a.attempt,
             a.action_kind AS actionKind, a.action_id AS actionId,
             a.checkpoint_id AS checkpointId, a.checkpoint_digest AS checkpointDigest,
             a.scope_json AS scopeJson, a.status, a.reason_code AS reasonCode,
             a.version, a.expires_at AS expiresAt, a.decided_at AS decidedAt,
             a.claimed_at AS claimedAt, a.completed_at AS completedAt,
             a.created_at AS createdAt, a.updated_at AS updatedAt,
             m.alias AS machine, b.alias AS project, r.goal AS runGoal, r.workflow
             FROM aw_approvals a
             JOIN aw_runs r ON r.id=a.run_id
             JOIN aw_machines m ON m.id=a.machine_id
             JOIN aw_bindings b ON b.id=a.binding_id
             WHERE a.owner=? AND a.id=?",
        )
        .bind(&[d1_str(uid), d1_str(id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    let needs_reauth = row["status"] == "pending"
        && row["actionKind"] == "edit_workspace"
        && user_needs_reauth(req, env, db, uid).await;
    json_response(
        &json!({
            "approval": enrich_approval_row(row, needs_reauth),
            "serverNow": now_ms(),
        }),
        200,
    )
}

pub(crate) async fn machine_create_approval(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    run_id: &str,
) -> Reply {
    let body: CreateApprovalBody = read_json_body(req).await?;
    if !valid_id(&body.claim_id)
        || !valid_id(&body.action_id)
        || !valid_id(&body.checkpoint_id)
        || !valid_slug(&body.step_id)
        || body.attempt < 1
        || body.seq < 2
        || !matches!(body.action_kind.as_str(), "edit_workspace" | "export_patch")
        || body.checkpoint_digest.len() < 16
        || body.checkpoint_digest.len() > 128
    {
        return Err(invalid_msg("Yêu cầu duyệt từ máy không hợp lệ."));
    }
    let scope_json = serde_json::to_string(&body.scope)?;
    if scope_json.len() > 4096 {
        return Err(invalid_msg("Phạm vi duyệt vượt quá 4 KiB."));
    }

    if let Some(existing) = db
        .prepare("SELECT id, status, version, expires_at AS expiresAt FROM aw_approvals WHERE owner=? AND action_id=?")
        .bind(&[d1_str(&m.owner), d1_str(&body.action_id)])?
        .first::<Value>(None)
        .await?
    {
        return json_response(&existing, 200);
    }

    let claim_hash = sha256_hex(&body.claim_id);
    let run = db
        .prepare(
            "SELECT binding_id, phase, seq, stop, generation
             FROM aw_runs
             WHERE owner=? AND machine_id=? AND id=? AND claim_hash=?",
        )
        .bind(&[
            d1_str(&m.owner),
            d1_str(&m.id),
            d1_str(run_id),
            d1_str(&claim_hash),
        ])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    if run["stop"].as_i64().unwrap_or(0) != 0 {
        return Err(conflict_msg("Run đã nhận lệnh dừng."));
    }
    let current_seq = run["seq"].as_i64().unwrap_or(0);
    if current_seq + 1 != body.seq {
        return Err(conflict_msg("Thứ tự sự kiện không khớp."));
    }
    let binding_id = run["binding_id"].as_str().unwrap_or("");
    let machine_gen = run["generation"].as_i64().unwrap_or(m.generation);

    // Ensure checkpoint exists, is ready, and matches digest.
    let cp = db
        .prepare(
            "SELECT digest, availability FROM aw_checkpoints WHERE owner=? AND run_id=? AND id=?",
        )
        .bind(&[d1_str(&m.owner), d1_str(run_id), d1_str(&body.checkpoint_id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(|| conflict_msg("Chưa có checkpoint hợp lệ để mở cổng duyệt."))?;
    if cp["availability"].as_str() != Some("ready")
        || cp["digest"].as_str() != Some(&body.checkpoint_digest)
    {
        return Err(conflict_msg("Digest checkpoint không khớp."));
    }

    let now = now_ms();
    let expires_at = now + APPROVAL_TTL_MS;
    let id = generate_id();
    let advanced = db
        .prepare(
            "UPDATE aw_runs SET phase='waiting_approval', seq=seq+1, updated_at=?
             WHERE owner=? AND machine_id=? AND id=? AND claim_hash=? AND seq=? AND stop=0
             AND EXISTS (SELECT 1 FROM aw_machines WHERE id=aw_runs.machine_id AND revoked_at IS NULL AND generation=aw_runs.generation)
             RETURNING seq",
        )
        .bind(&[
            d1_i64(now),
            d1_str(&m.owner),
            d1_str(&m.id),
            d1_str(run_id),
            d1_str(&claim_hash),
            d1_i64(current_seq),
        ])?
        .first::<Value>(None)
        .await?;
    if advanced.is_none() {
        return Err(conflict_msg("Không thể chuyển Run sang chờ duyệt."));
    }

    db.prepare(
        "INSERT INTO aw_approvals(
            id, owner, run_id, machine_id, machine_generation, binding_id, step_id, attempt,
            action_kind, action_id, checkpoint_id, checkpoint_digest, scope_json,
            status, version, expires_at, created_at, updated_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?, ?)",
    )
    .bind(&[
        d1_str(&id),
        d1_str(&m.owner),
        d1_str(run_id),
        d1_str(&m.id),
        d1_i64(machine_gen),
        d1_str(binding_id),
        d1_str(&body.step_id),
        d1_i64(body.attempt),
        d1_str(&body.action_kind),
        d1_str(&body.action_id),
        d1_str(&body.checkpoint_id),
        d1_str(&body.checkpoint_digest),
        d1_str(&scope_json),
        d1_i64(expires_at),
        d1_i64(now),
        d1_i64(now),
    ])?
    .run()
    .await?;

    let _ = db
        .prepare("UPDATE aw_run_specs SET step_id=?, attempt=? WHERE owner=? AND run_id=?")
        .bind(&[
            d1_str(&body.step_id),
            d1_i64(body.attempt),
            d1_str(&m.owner),
            d1_str(run_id),
        ])?
        .run()
        .await;

    record_audit(
        db,
        &m.owner,
        run_id,
        Some(&id),
        "machine",
        &m.id,
        "approval_requested",
        &body.action_id,
        &json!({"actionKind": body.action_kind, "checkpointId": body.checkpoint_id}),
        now,
    )
    .await;
    notify(env, &m.owner).await;
    json_response(
        &json!({"id": id, "status": "pending", "version": 1, "expiresAt": expires_at, "seq": body.seq}),
        201,
    )
}

pub(crate) async fn decide_approval(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    uid: &str,
    id: &str,
) -> Reply {
    let body: DecisionBody = read_json_body(req).await?;
    let next_status = match body.decision.as_str() {
        "approve" => "approved",
        "request_changes" => "changes_requested",
        "reject" => "rejected",
        _ => return Err(invalid_msg("Quyết định duyệt không hợp lệ.")),
    };
    if !valid_id(&body.action_id) || !valid_id(&body.client_request_id) || body.expected_version < 1
    {
        return Err(invalid());
    }
    if let Some(reason) = body.reason_code.as_deref() {
        if reason.chars().count() > 240 {
            return Err(invalid_msg("Lý do phản hồi tối đa 240 ký tự."));
        }
    }

    let now = now_ms();
    let row = db
        .prepare(
            "SELECT id, owner, run_id, machine_id, machine_generation, action_kind, action_id,
             checkpoint_id, checkpoint_digest, status, decision_request_id, version, expires_at
             FROM aw_approvals WHERE owner=? AND id=?",
        )
        .bind(&[d1_str(uid), d1_str(id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;

    // Idempotency check BEFORE status conflict check.
    if row["decision_request_id"].as_str() == Some(&body.client_request_id) {
        if row["action_id"].as_str() == Some(&body.action_id)
            && row["status"].as_str() == Some(next_status)
        {
            return json_response(
                &json!({"id": id, "status": next_status, "version": row["version"]}),
                200,
            );
        }
        return Err(conflict_msg("Mã yêu cầu đã dùng cho quyết định khác."));
    }

    let status = row["status"].as_str().unwrap_or("");
    let expires_at = row["expires_at"].as_i64().unwrap_or(0);
    if status == "expired" || (status == "pending" && now >= expires_at) {
        if status == "pending" {
            let _ = db
                .prepare(
                    "UPDATE aw_approvals SET status='expired', version=version+1, updated_at=?
                     WHERE owner=? AND id=? AND status='pending'",
                )
                .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])?
                .run()
                .await;
        }
        return Err(gone_msg("Yêu cầu duyệt đã hết hạn 15 phút."));
    }

    if status != "pending"
        || row["version"].as_i64() != Some(body.expected_version)
        || row["action_id"].as_str() != Some(&body.action_id)
    {
        return Err(conflict_msg(
            "Yêu cầu duyệt đã được xử lý trên thiết bị khác hoặc đã thay đổi.",
        ));
    }

    let run_id = row["run_id"].as_str().unwrap_or("").to_string();
    let machine_id = row["machine_id"].as_str().unwrap_or("").to_string();
    let cp_id = row["checkpoint_id"].as_str().unwrap_or("");
    let expected_digest = row["checkpoint_digest"].as_str().unwrap_or("");
    let cp = db
        .prepare("SELECT digest, availability FROM aw_checkpoints WHERE owner=? AND run_id=? AND id=?")
        .bind(&[d1_str(uid), d1_str(&run_id), d1_str(cp_id)])?
        .first::<Value>(None)
        .await?;
    let cp_valid = cp
        .as_ref()
        .is_some_and(|c| c["availability"] == "ready" && c["digest"] == expected_digest);
    if !cp_valid {
        let _ = db
            .prepare(
                "UPDATE aw_approvals SET status='superseded', version=version+1, updated_at=?
                 WHERE owner=? AND id=? AND status='pending'",
            )
            .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])?
            .run()
            .await;
        notify(env, uid).await;
        return Err(conflict_msg(
            "Checkpoint đã thay đổi. Máy cần tạo yêu cầu duyệt mới.",
        ));
    }

    // Step-up password verification for A1 write grants when session JWT is older than 5 minutes.
    if next_status == "approved" && row["action_kind"].as_str() == Some("edit_workspace") {
        if user_needs_reauth(req, env, db, uid).await {
            check_rate_limit_distributed(env, &format!("workspace-reauth:{uid}"), 10, 60_000).await?;
            let pw = body.password.as_deref().unwrap_or("");
            let user_row = fetch_user_by_uid(db, uid).await?.ok_or_else(missing)?;
            let hash = user_row.password_hash.as_deref().unwrap_or("");
            let salt = user_row.password_salt.as_deref().unwrap_or("");
            if pw.is_empty() || !verify_password_async(pw, salt, hash).await {
                return Err(AppError::Unauthorized(
                    "REAUTH_REQUIRED: Vui lòng xác nhận mật khẩu để cấp quyền ghi.".into(),
                ));
            }
        }
    }

    let reason_val = match body.reason_code.as_deref() {
        Some(r) if !r.trim().is_empty() => d1_str(r.trim()),
        _ => worker::wasm_bindgen::JsValue::NULL,
    };
    let updated = db
        .prepare(
            "UPDATE aw_approvals
             SET status=?, reason_code=?, decision_request_id=?, version=version+1, decided_at=?, updated_at=?
             WHERE id=? AND owner=? AND status='pending' AND version=? AND action_id=? AND expires_at>?
             AND EXISTS (SELECT 1 FROM aw_runs WHERE id=aw_approvals.run_id AND stop=0 AND phase='waiting_approval')
             AND EXISTS (SELECT 1 FROM aw_machines WHERE id=aw_approvals.machine_id AND revoked_at IS NULL AND generation=aw_approvals.machine_generation)
             RETURNING id, version, status",
        )
        .bind(&[
            d1_str(next_status),
            reason_val,
            d1_str(&body.client_request_id),
            d1_i64(now),
            d1_i64(now),
            d1_str(id),
            d1_str(uid),
            d1_i64(body.expected_version),
            d1_str(&body.action_id),
            d1_i64(now),
        ])?
        .first::<Value>(None)
        .await?;

    let Some(winner) = updated else {
        // Re-read without writing any audit row for the losing race.
        let fresh = db
            .prepare("SELECT status, expires_at FROM aw_approvals WHERE owner=? AND id=?")
            .bind(&[d1_str(uid), d1_str(id)])?
            .first::<Value>(None)
            .await?;
        if fresh
            .as_ref()
            .is_some_and(|r| r["status"] == "expired" || now >= r["expires_at"].as_i64().unwrap_or(0))
        {
            return Err(gone_msg("Yêu cầu duyệt đã hết hạn 15 phút."));
        }
        return Err(conflict_msg(
            "Yêu cầu duyệt đã được xử lý trên thiết bị khác hoặc Run đã dừng.",
        ));
    };

    if next_status == "rejected" {
        let _ = db
            .prepare("UPDATE aw_runs SET stop=1, updated_at=? WHERE owner=? AND id=?")
            .bind(&[d1_i64(now), d1_str(uid), d1_str(&run_id)])?
            .run()
            .await;
    }

    let event_kind = format!("decision_{}", body.decision);
    record_audit(
        db,
        uid,
        &run_id,
        Some(id),
        "owner",
        uid,
        &event_kind,
        &body.client_request_id,
        &json!({"actionId": body.action_id, "status": next_status}),
        now,
    )
    .await;

    super::capabilities::bump_metric(db, uid, "approvals_decided", now).await;

    let _ = hub(env, uid, "workspace-wake", Some(&machine_id)).await;
    notify(env, uid).await;
    json_response(&winner, 200)
}

pub(crate) async fn machine_claim_approval(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    id: &str,
) -> Reply {
    let body: MachineApprovalClaimBody = read_json_body(req).await?;
    if !valid_id(&body.claim_id) || !valid_id(&body.action_id) {
        return Err(invalid());
    }
    let claim_hash = sha256_hex(&body.claim_id);
    let now = now_ms();
    let row = db
        .prepare(
            "SELECT a.run_id, a.action_id, a.checkpoint_id, a.checkpoint_digest, a.status,
             a.expires_at, a.machine_generation, r.stop, r.claim_hash
             FROM aw_approvals a
             JOIN aw_runs r ON r.id=a.run_id
             WHERE a.owner=? AND a.machine_id=? AND a.id=?",
        )
        .bind(&[d1_str(&m.owner), d1_str(&m.id), d1_str(id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    if row["claim_hash"].as_str() != Some(&claim_hash)
        || row["action_id"].as_str() != Some(&body.action_id)
    {
        return Err(conflict());
    }
    if row["status"].as_str() == Some("claimed") {
        return json_response(&json!({"id": id, "status": "claimed"}), 200);
    }
    if row["stop"].as_i64().unwrap_or(0) != 0 {
        return Err(conflict_msg("Run đã nhận lệnh dừng."));
    }
    if now >= row["expires_at"].as_i64().unwrap_or(0) {
        return Err(gone_msg("Quyết định duyệt đã hết hạn trước khi máy nhận."));
    }
    let run_id = row["run_id"].as_str().unwrap_or("");
    let cp_id = row["checkpoint_id"].as_str().unwrap_or("");
    let expected_digest = row["checkpoint_digest"].as_str().unwrap_or("");
    let cp = db
        .prepare("SELECT digest, availability FROM aw_checkpoints WHERE owner=? AND run_id=? AND id=?")
        .bind(&[d1_str(&m.owner), d1_str(run_id), d1_str(cp_id)])?
        .first::<Value>(None)
        .await?;
    if !cp
        .as_ref()
        .is_some_and(|c| c["availability"] == "ready" && c["digest"] == expected_digest)
    {
        let _ = db
            .prepare(
                "UPDATE aw_approvals SET status='superseded', version=version+1, updated_at=?
                 WHERE owner=? AND id=? AND status='approved'",
            )
            .bind(&[d1_i64(now), d1_str(&m.owner), d1_str(id)])?
            .run()
            .await;
        notify(env, &m.owner).await;
        return Err(conflict_msg("Checkpoint đã thay đổi, hủy quyền đã duyệt."));
    }

    let claimed = db
        .prepare(
            "UPDATE aw_approvals
             SET status='claimed', version=version+1, claimed_at=?, updated_at=?
             WHERE id=? AND owner=? AND machine_id=? AND status='approved' AND action_id=? AND expires_at>?
             AND EXISTS (SELECT 1 FROM aw_machines WHERE id=aw_approvals.machine_id AND revoked_at IS NULL AND generation=aw_approvals.machine_generation)
             AND EXISTS (SELECT 1 FROM aw_runs WHERE id=aw_approvals.run_id AND stop=0)
             RETURNING id, version, status",
        )
        .bind(&[
            d1_i64(now),
            d1_i64(now),
            d1_str(id),
            d1_str(&m.owner),
            d1_str(&m.id),
            d1_str(&body.action_id),
            d1_i64(now),
        ])?
        .first::<Value>(None)
        .await?
        .ok_or_else(conflict)?;
    record_audit(
        db,
        &m.owner,
        run_id,
        Some(id),
        "machine",
        &m.id,
        "approval_claimed",
        &body.action_id,
        &json!({}),
        now,
    )
    .await;
    notify(env, &m.owner).await;
    json_response(&claimed, 200)
}

pub(crate) async fn machine_report_approval_result(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    id: &str,
) -> Reply {
    let body: MachineApprovalResultBody = read_json_body(req).await?;
    if !valid_id(&body.claim_id) || !valid_id(&body.action_id) {
        return Err(invalid());
    }
    let next_status = match body.outcome.as_str() {
        "completed" => "completed",
        "superseded" => "superseded",
        "failed" => "superseded",
        _ => return Err(invalid()),
    };
    let claim_hash = sha256_hex(&body.claim_id);
    let row = db
        .prepare(
            "SELECT a.run_id, a.status, a.action_id, r.claim_hash
             FROM aw_approvals a
             JOIN aw_runs r ON r.id=a.run_id
             WHERE a.owner=? AND a.machine_id=? AND a.id=?",
        )
        .bind(&[d1_str(&m.owner), d1_str(&m.id), d1_str(id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    if row["claim_hash"].as_str() != Some(&claim_hash)
        || row["action_id"].as_str() != Some(&body.action_id)
    {
        return Err(conflict());
    }
    let cur = row["status"].as_str().unwrap_or("");
    if cur == next_status {
        return json_response(&json!({"id": id, "status": cur}), 200);
    }
    if cur != "claimed" {
        return Err(conflict());
    }
    let now = now_ms();
    let updated = db
        .prepare(
            "UPDATE aw_approvals
             SET status=?, version=version+1, completed_at=?, updated_at=?
             WHERE id=? AND owner=? AND machine_id=? AND status='claimed' AND action_id=?
             RETURNING id, version, status",
        )
        .bind(&[
            d1_str(next_status),
            d1_i64(now),
            d1_i64(now),
            d1_str(id),
            d1_str(&m.owner),
            d1_str(&m.id),
            d1_str(&body.action_id),
        ])?
        .first::<Value>(None)
        .await?
        .ok_or_else(conflict)?;
    let run_id = row["run_id"].as_str().unwrap_or("");
    let event_kind = format!("approval_{next_status}");
    record_audit(
        db,
        &m.owner,
        run_id,
        Some(id),
        "machine",
        &m.id,
        &event_kind,
        &body.action_id,
        &json!({"outcome": body.outcome}),
        now,
    )
    .await;
    notify(env, &m.owner).await;
    json_response(&updated, 200)
}
