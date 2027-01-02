use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use worker::{D1Database, Env};

use super::{hub, invalid_msg, notify, record_audit, valid_slug, Machine, Reply, ACTIVE_PHASES_SQL};
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, json_response, now_ms, read_json_body};

pub(crate) const ALLOWED_PROVIDER_KINDS: &[&str] = &[
    "codex-stdio",
    "claude-cli",
    "gemini-cli",
    "generic-cli",
    "sim",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProviderCapability {
    pub id: String,
    pub kind: String,
    pub ready: bool,
    #[serde(default)]
    pub supports_write: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RegisterCapabilitiesBody {
    agent_version: String,
    #[serde(default)]
    providers: Vec<ProviderCapability>,
    #[serde(default)]
    presets: Vec<String>,
    #[serde(default)]
    write_enabled_bindings: Vec<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct MachineCapabilitiesView {
    pub providers: Vec<ProviderCapability>,
    pub presets: Vec<String>,
    pub write_enabled_bindings: BTreeSet<String>,
}

/// Pure integer conversion from Unix epoch milliseconds to UTC `YYYY-MM-DD`
/// using Howard Hinnant's civil-from-days algorithm (no JS Date dependency).
pub(crate) fn civil_from_days_utc(ms: i64) -> String {
    let total_days = ms.div_euclid(86_400_000);
    let z = total_days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; // [0, 399]
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = doy - (153 * mp + 2) / 5 + 1; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 }; // [1, 12]
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}")
}

fn valid_agent_version(s: &str) -> bool {
    let t = s.trim();
    !t.is_empty() && t.len() <= 32 && !t.chars().any(|c| c.is_control())
}

pub(crate) async fn machine_register_capabilities(
    req: &mut worker::Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
) -> Reply {
    let body: RegisterCapabilitiesBody = read_json_body(req).await?;
    let agent_version = body.agent_version.trim();
    if !valid_agent_version(agent_version) {
        return Err(invalid_msg("Phiên bản agent không hợp lệ."));
    }
    if body.providers.len() > 32 {
        return Err(invalid_msg("Tối đa 32 CLI provider cho mỗi máy."));
    }
    let mut seen_providers = BTreeSet::new();
    for p in &body.providers {
        if !valid_slug(&p.id)
            || !ALLOWED_PROVIDER_KINDS.contains(&p.kind.as_str())
            || !seen_providers.insert(p.id.as_str())
        {
            return Err(invalid_msg("Cấu hình CLI provider không hợp lệ."));
        }
    }
    if body.presets.len() > 16 || body.presets.iter().any(|p| !valid_slug(p)) {
        return Err(invalid_msg("Danh sách test preset không hợp lệ (tối đa 16)."));
    }
    if body.write_enabled_bindings.len() > 64 {
        return Err(invalid_msg("Quá nhiều binding bật quyền ghi (tối đa 64)."));
    }

    // Filter writeEnabledBindings strictly to bindings owned by this (owner, machine_id).
    let owned_bindings: Vec<Value> = db
        .prepare("SELECT id FROM aw_bindings WHERE owner=? AND machine_id=?")
        .bind(&[d1_str(&m.owner), d1_str(&m.id)])?
        .all()
        .await?
        .results()
        .unwrap_or_default();
    let owned_set: BTreeSet<String> = owned_bindings
        .iter()
        .filter_map(|r| r["id"].as_str().map(String::from))
        .collect();
    let filtered_write_bindings: Vec<String> = body
        .write_enabled_bindings
        .into_iter()
        .filter(|id| owned_set.contains(id))
        .collect();

    let providers_json = serde_json::to_string(&body.providers)?;
    let presets_json = serde_json::to_string(&body.presets)?;
    let write_json = serde_json::to_string(&filtered_write_bindings)?;
    let now = now_ms();

    if let Ok(bound) = db
        .prepare(
            "INSERT INTO aw_machine_capabilities(
                machine_id, owner, agent_version, providers_json, presets_json,
                write_enabled_bindings_json, updated_at
             ) VALUES(?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(machine_id) DO UPDATE SET
                owner=excluded.owner,
                agent_version=excluded.agent_version,
                providers_json=excluded.providers_json,
                presets_json=excluded.presets_json,
                write_enabled_bindings_json=excluded.write_enabled_bindings_json,
                updated_at=excluded.updated_at",
        )
        .bind(&[
            d1_str(&m.id),
            d1_str(&m.owner),
            d1_str(agent_version),
            d1_str(&providers_json),
            d1_str(&presets_json),
            d1_str(&write_json),
            d1_i64(now),
        ])
    {
        let _ = bound.run().await;
    }

    notify(env, &m.owner).await;
    json_response(
        &json!({
            "machineId": m.id,
            "agentVersion": agent_version,
            "providers": body.providers,
            "presets": body.presets,
            "writeEnabledBindings": filtered_write_bindings,
            "updatedAt": now,
        }),
        200,
    )
}

pub(crate) async fn load_capabilities_for_overview(
    db: &D1Database,
    uid: &str,
) -> Result<Vec<Value>, AppError> {
    let Ok(bound) = db
        .prepare(
            "SELECT machine_id AS machineId, agent_version AS agentVersion,
             providers_json AS providersJson, presets_json AS presetsJson,
             write_enabled_bindings_json AS writeEnabledBindingsJson,
             updated_at AS updatedAt
             FROM aw_machine_capabilities
             WHERE owner=?",
        )
        .bind(&[d1_str(uid)])
    else {
        return Ok(vec![]);
    };
    let Ok(res) = bound.all().await else {
        return Ok(vec![]);
    };
    let rows: Vec<Value> = res.results().unwrap_or_default();
    let mut out = Vec::with_capacity(rows.len());
    for mut row in rows {
        let providers: Value = row
            .get("providersJson")
            .and_then(|v| v.as_str())
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| json!([]));
        let presets: Value = row
            .get("presetsJson")
            .and_then(|v| v.as_str())
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| json!(["unit"]));
        let write_bindings: Value = row
            .get("writeEnabledBindingsJson")
            .and_then(|v| v.as_str())
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| json!([]));
        if let Some(obj) = row.as_object_mut() {
            obj.remove("providersJson");
            obj.remove("presetsJson");
            obj.remove("writeEnabledBindingsJson");
            obj.insert("providers".into(), providers);
            obj.insert("presets".into(), presets);
            obj.insert("writeEnabledBindings".into(), write_bindings);
        }
        out.push(row);
    }
    Ok(out)
}

pub(crate) async fn load_machine_capabilities(
    db: &D1Database,
    uid: &str,
    machine_id: &str,
) -> Option<MachineCapabilitiesView> {
    let bound = db
        .prepare(
            "SELECT providers_json, presets_json, write_enabled_bindings_json
             FROM aw_machine_capabilities
             WHERE owner=? AND machine_id=?",
        )
        .bind(&[d1_str(uid), d1_str(machine_id)])
        .ok()?;
    let row = bound.first::<Value>(None).await.ok()??;
    let providers: Vec<ProviderCapability> = row
        .get("providers_json")
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let presets: Vec<String> = row
        .get("presets_json")
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let write_vec: Vec<String> = row
        .get("write_enabled_bindings_json")
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    Some(MachineCapabilitiesView {
        providers,
        presets,
        write_enabled_bindings: write_vec.into_iter().collect(),
    })
}

pub(crate) async fn bump_metric(db: &D1Database, owner: &str, field: &str, now: i64) {
    let column = match field {
        "runs_created" => "runs_created",
        "runs_succeeded" => "runs_succeeded",
        "runs_failed" => "runs_failed",
        "runs_blocked" => "runs_blocked",
        "approvals_decided" => "approvals_decided",
        "events_processed" => "events_processed",
        _ => return,
    };
    let day = civil_from_days_utc(now);
    let sql = format!(
        "INSERT INTO aw_metrics_daily(owner, day, {column}, updated_at)
         VALUES(?, ?, 1, ?)
         ON CONFLICT(owner, day) DO UPDATE SET
           {column} = {column} + 1,
           updated_at = excluded.updated_at"
    );
    if let Ok(bound) = db
        .prepare(sql)
        .bind(&[d1_str(owner), d1_str(&day), d1_i64(now)])
    {
        let _ = bound.run().await;
    }
}

pub(crate) async fn load_metrics_summary(db: &D1Database, uid: &str) -> Value {
    let since_day = civil_from_days_utc(now_ms() - 29 * 86_400_000);
    let empty_totals = json!({
        "runsCreated": 0,
        "runsSucceeded": 0,
        "runsFailed": 0,
        "runsBlocked": 0,
        "approvalsDecided": 0,
        "eventsProcessed": 0,
    });
    let quota_budget = json!({
        "workerDailyTarget": 5000,
        "d1WritesDailyTarget": 5000,
    });
    let Ok(bound) = db
        .prepare(
            "SELECT day,
             runs_created AS runsCreated,
             runs_succeeded AS runsSucceeded,
             runs_failed AS runsFailed,
             runs_blocked AS runsBlocked,
             approvals_decided AS approvalsDecided,
             events_processed AS eventsProcessed
             FROM aw_metrics_daily
             WHERE owner=? AND day>=?
             ORDER BY day ASC
             LIMIT 30",
        )
        .bind(&[d1_str(uid), d1_str(&since_day)])
    else {
        return json!({
            "days": [],
            "totals": empty_totals,
            "quotaBudget": quota_budget,
        });
    };
    let Ok(res) = bound.all().await else {
        return json!({
            "days": [],
            "totals": empty_totals,
            "quotaBudget": quota_budget,
        });
    };
    let days: Vec<Value> = res.results().unwrap_or_default();
    let mut runs_created = 0i64;
    let mut runs_succeeded = 0i64;
    let mut runs_failed = 0i64;
    let mut runs_blocked = 0i64;
    let mut approvals_decided = 0i64;
    let mut events_processed = 0i64;
    for d in &days {
        runs_created += d["runsCreated"].as_i64().unwrap_or(0);
        runs_succeeded += d["runsSucceeded"].as_i64().unwrap_or(0);
        runs_failed += d["runsFailed"].as_i64().unwrap_or(0);
        runs_blocked += d["runsBlocked"].as_i64().unwrap_or(0);
        approvals_decided += d["approvalsDecided"].as_i64().unwrap_or(0);
        events_processed += d["eventsProcessed"].as_i64().unwrap_or(0);
    }
    json!({
        "days": days,
        "totals": {
            "runsCreated": runs_created,
            "runsSucceeded": runs_succeeded,
            "runsFailed": runs_failed,
            "runsBlocked": runs_blocked,
            "approvalsDecided": approvals_decided,
            "eventsProcessed": events_processed,
        },
        "quotaBudget": quota_budget,
    })
}

pub(crate) async fn get_metrics(db: &D1Database, uid: &str) -> Reply {
    let summary = load_metrics_summary(db, uid).await;
    json_response(&summary, 200)
}

pub(crate) async fn emergency_stop(env: &Env, db: &D1Database, uid: &str) -> Reply {
    let now = now_ms();
    let sql = format!(
        "UPDATE aw_runs
         SET stop=1, updated_at=?,
         phase=CASE WHEN phase IN ('queued','waiting_approval') THEN 'cancelled' ELSE phase END
         WHERE owner=? AND phase IN {ACTIVE_PHASES_SQL}
         RETURNING id"
    );
    let cancelled_rows: Vec<Value> = db
        .prepare(sql)
        .bind(&[d1_i64(now), d1_str(uid)])?
        .all()
        .await?
        .results()
        .unwrap_or_default();
    let cancelled_runs = cancelled_rows.len();

    if let Ok(bound) = db
        .prepare(
            "UPDATE aw_approvals
             SET status='cancelled', version=version+1, updated_at=?
             WHERE owner=? AND status IN ('pending','approved')",
        )
        .bind(&[d1_i64(now), d1_str(uid)])
    {
        let _ = bound.run().await;
    }

    let machines: Vec<Value> = db
        .prepare(
            "SELECT id FROM aw_machines
             WHERE owner=? AND token_hash IS NOT NULL AND revoked_at IS NULL",
        )
        .bind(&[d1_str(uid)])?
        .all()
        .await?
        .results()
        .unwrap_or_default();
    for m in &machines {
        if let Some(mid) = m["id"].as_str() {
            let _ = hub(env, uid, "workspace-wake", Some(mid)).await;
        }
    }

    record_audit(
        db,
        uid,
        "emergency-stop",
        None,
        "owner",
        uid,
        "emergency_stop",
        &format!("estop-{uid}-{now}"),
        &json!({ "cancelledRuns": cancelled_runs }),
        now,
    )
    .await;
    notify(env, uid).await;
    json_response(&json!({ "ok": true, "cancelledRuns": cancelled_runs }), 200)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_civil_from_days_utc() {
        assert_eq!(civil_from_days_utc(0), "1970-01-01");
        assert_eq!(civil_from_days_utc(1_709_164_800_000), "2024-02-29"); // leap day
        assert_eq!(civil_from_days_utc(1_709_251_200_000), "2024-03-01");
        assert_eq!(civil_from_days_utc(1_798_761_600_000), "2027-01-01");
    }

    #[test]
    fn test_valid_agent_version() {
        assert!(valid_agent_version("m5"));
        assert!(valid_agent_version("1.5.0-rc1"));
        assert!(!valid_agent_version(""));
        assert!(!valid_agent_version("bad\nver"));
        assert!(!valid_agent_version(&"x".repeat(33)));
    }
}
