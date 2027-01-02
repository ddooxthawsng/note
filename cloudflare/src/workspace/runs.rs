use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use worker::{D1Database, Env, Request};

use super::definitions::resolve_run_manifest;
use super::{
    alias, conflict, conflict_msg, expire_all, hub, invalid, invalid_msg, missing, notify, online,
    record_audit, valid_id, valid_slug, Machine, Reply, ACTIVE_PHASES_SQL, TTL,
};
use crate::crypto::sha256_hex;
use crate::domain::generate_id;
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, json_response, now_ms, read_json_body};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RegisterBinding {
    alias: String,
    revision_id: String,
    #[serde(default)]
    dirty_count: Option<i64>,
    #[serde(default)]
    cli_ready: Option<bool>,
    #[serde(default)]
    presets: Option<Vec<String>>,
    #[serde(default)]
    workspace_mode: Option<String>,
    #[serde(default)]
    branch: Option<String>,
}

fn valid_workspace_mode(s: &str) -> bool {
    matches!(s, "direct" | "worktree" | "isolated-clone")
}

fn valid_branch_label(s: &str) -> bool {
    let t = s.trim();
    t.len() <= 80 && !t.chars().any(|c| c.is_control())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DefRef {
    id: String,
    version: i64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum RunInput {
    RegisteredRevision {
        #[serde(rename = "revisionId")]
        revision_id: String,
    },
    Checkpoint {
        #[serde(rename = "parentRunId")]
        parent_run_id: String,
        #[serde(rename = "sourceCheckpointId")]
        source_checkpoint_id: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateRunBody {
    schema_version: u8,
    client_request_id: String,
    binding_id: String,
    #[serde(default)]
    revision_id: Option<String>,
    goal: String,
    #[serde(default)]
    task_id: Option<String>,
    #[serde(default)]
    note_id: Option<String>,
    #[serde(default)]
    team: Option<DefRef>,
    #[serde(default)]
    workflow: Option<DefRef>,
    #[serde(default)]
    input: Option<RunInput>,
    #[serde(default)]
    workspace_mode: Option<String>,
    #[serde(default)]
    test_preset: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ClaimBody {
    claim_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TimelineEntry {
    ts: i64,
    step_id: String,
    role: String,
    attempt: i64,
    status: String,
    summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CheckpointReport {
    id: String,
    kind: String,
    #[serde(default)]
    label: String,
    step_id: String,
    attempt: i64,
    changed_files: i64,
    additions: i64,
    deletions: i64,
    #[serde(default)]
    tests_passed: Option<i64>,
    #[serde(default)]
    tests_total: Option<i64>,
    #[serde(default)]
    review_verdict: Option<String>,
    digest: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProgressBody {
    claim_id: String,
    seq: i64,
    phase: String,
    #[serde(default)]
    step_id: Option<String>,
    #[serde(default)]
    attempt: Option<i64>,
    #[serde(default)]
    entry: Option<TimelineEntry>,
    #[serde(default)]
    checkpoint: Option<CheckpointReport>,
    #[serde(default)]
    fulfilled_checkpoint_req_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ManualCheckpointBody {
    client_request_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CheckpointStateBody {
    #[serde(default)]
    pinned: Option<bool>,
    #[serde(default)]
    availability: Option<String>,
}

pub fn allows_v1(from: &str, to: &str, stop: bool) -> bool {
    if !matches!(from, "preflight" | "planning" | "reviewing") {
        return false;
    }
    if stop {
        return to == "cancelled";
    }
    matches!(
        (from, to),
        ("preflight", "planning")
            | ("planning", "reviewing")
            | ("reviewing", "succeeded")
            | (_, "failed" | "cancelled")
    )
}

pub fn allows_v2(from: &str, to: &str, stop: bool) -> bool {
    if !matches!(
        from,
        "preflight" | "planning" | "reviewing" | "running" | "waiting_approval" | "blocked" | "stopping"
    ) {
        return false;
    }
    if stop {
        return matches!(to, "stopping" | "cancelled" | "blocked");
    }
    matches!(
        (from, to),
        ("preflight", "running" | "waiting_approval" | "blocked" | "failed" | "cancelled")
            | ("running", "running" | "waiting_approval" | "blocked" | "stopping" | "succeeded" | "failed" | "cancelled")
            | ("waiting_approval", "running" | "blocked" | "stopping" | "cancelled" | "failed")
            | ("blocked", "preflight" | "waiting_approval" | "cancelled" | "failed")
            | ("stopping", "cancelled" | "blocked" | "failed")
    )
}

fn opt_d1_str(val: Option<&str>) -> worker::wasm_bindgen::JsValue {
    match val {
        Some(s) => d1_str(s),
        None => worker::wasm_bindgen::JsValue::NULL,
    }
}

fn opt_d1_i64(val: Option<i64>) -> worker::wasm_bindgen::JsValue {
    match val {
        Some(n) => d1_i64(n),
        None => worker::wasm_bindgen::JsValue::NULL,
    }
}

mod overview;
pub(crate) use overview::*;


mod creation;
pub(crate) use creation::*;

pub(crate) async fn stop_run(env: &Env, db: &D1Database, uid: &str, id: &str) -> Reply {
    let now = now_ms();
    let sql = format!(
        "UPDATE aw_runs
         SET stop=1, updated_at=?,
         phase=CASE WHEN phase IN ('queued','waiting_approval') THEN 'cancelled' ELSE phase END
         WHERE owner=? AND id=? AND phase IN {ACTIVE_PHASES_SQL}
         RETURNING machine_id, phase"
    );
    let row = db
        .prepare(sql)
        .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(conflict)?;
    if let Ok(bound) = db
        .prepare(
            "UPDATE aw_approvals
             SET status='cancelled', version=version+1, updated_at=?
             WHERE owner=? AND run_id=? AND status IN ('pending','approved')",
        )
        .bind(&[d1_i64(now), d1_str(uid), d1_str(id)])
    {
        let _ = bound.run().await;
    }
    let _ = hub(env, uid, "workspace-wake", row["machine_id"].as_str()).await;
    notify(env, uid).await;
    json_response(&json!({"ok": true, "phase": row["phase"]}), 200)
}

pub(crate) async fn delete_binding(env: &Env, db: &D1Database, uid: &str, id: &str) -> Reply {
    if !valid_id(id) {
        return Err(invalid());
    }
    let active_sql = format!(
        "SELECT id FROM aw_runs WHERE owner=? AND binding_id=? AND phase IN {ACTIVE_PHASES_SQL} LIMIT 1"
    );
    let busy = db
        .prepare(active_sql)
        .bind(&[d1_str(uid), d1_str(id)])?
        .first::<Value>(None)
        .await?;
    if busy.is_some() {
        return Err(conflict_msg(
            "Không thể gỡ dự án đang có phiên chạy hoạt động.",
        ));
    }

    if let Ok(bound) = db
        .prepare("DELETE FROM aw_binding_meta WHERE owner=? AND binding_id=?")
        .bind(&[d1_str(uid), d1_str(id)])
    {
        let _ = bound.run().await;
    }
    if let Ok(bound) = db
        .prepare("DELETE FROM aw_binding_prefs WHERE owner=? AND binding_id=?")
        .bind(&[d1_str(uid), d1_str(id)])
    {
        let _ = bound.run().await;
    }

    let deleted = db
        .prepare("DELETE FROM aw_bindings WHERE owner=? AND id=? RETURNING machine_id")
        .bind(&[d1_str(uid), d1_str(id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;

    if let Some(mid) = deleted["machine_id"].as_str() {
        if let Ok(bound) = db
            .prepare(
                "SELECT write_enabled_bindings_json FROM aw_machine_capabilities
                 WHERE owner=? AND machine_id=?",
            )
            .bind(&[d1_str(uid), d1_str(mid)])
        {
            if let Ok(Some(row)) = bound.first::<Value>(None).await {
                if let Some(raw) = row["write_enabled_bindings_json"].as_str() {
                    if let Ok(list) = serde_json::from_str::<Vec<String>>(raw) {
                        let filtered: Vec<String> = list.into_iter().filter(|b| b != id).collect();
                        if let Ok(json_str) = serde_json::to_string(&filtered) {
                            if let Ok(upd) = db
                                .prepare(
                                    "UPDATE aw_machine_capabilities
                                     SET write_enabled_bindings_json=?, updated_at=?
                                     WHERE owner=? AND machine_id=?",
                                )
                                .bind(&[
                                    d1_str(&json_str),
                                    d1_i64(now_ms()),
                                    d1_str(uid),
                                    d1_str(mid),
                                ])
                            {
                                let _ = upd.run().await;
                            }
                        }
                    }
                }
            }
        }
    }

    let now = now_ms();
    record_audit(
        db,
        uid,
        id,
        None,
        "owner",
        uid,
        "binding_deleted",
        &format!("del-bind-{id}-{now}"),
        &json!({ "bindingId": id }),
        now,
    )
    .await;
    notify(env, uid).await;
    json_response(&json!({ "ok": true }), 200)
}

mod machine;
pub(crate) use machine::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_create_accepts_test_preset_note_id_and_rejects_untrusted_fields() {
        let mut payload = json!({
            "schemaVersion": 1, "clientRequestId": "request-12345",
            "bindingId": "project-1", "revisionId": "revision-1", "goal": "Review",
            "testPreset": "node-check",
            "noteId": "note-spec-123"
        });
        let parsed = serde_json::from_value::<CreateRunBody>(payload.clone()).expect("accepts testPreset and noteId");
        assert_eq!(parsed.test_preset.as_deref(), Some("node-check"));
        assert_eq!(parsed.note_id.as_deref(), Some("note-spec-123"));
        payload["command"] = json!("unexpected");
        assert!(serde_json::from_value::<CreateRunBody>(payload).is_err());
        assert!(serde_json::from_value::<ProgressBody>(json!({
            "seq": 2, "phase": "planning", "claimId": "test", "stdout": "private"
        }))
        .is_err());
    }

    #[test]
    fn test_html_to_plain_excerpt_strips_tags_and_respects_utf8_limit() {
        let html = "<h2>Đặc tả &amp; Yêu cầu</h2><p>Dòng 1<br/>Dòng 2</p><ul><li>Kiểm tra RBAC</li><li>Không rò secret</li></ul>";
        let plain = html_to_plain_excerpt(html, 200);
        assert!(plain.contains("Đặc tả & Yêu cầu"));
        assert!(plain.contains("Dòng 1\nDòng 2"));
        assert!(plain.contains("- Kiểm tra RBAC"));
        assert!(plain.contains("- Không rò secret"));
        assert!(!plain.contains('<'));
        let short = html_to_plain_excerpt("<p>Xin chào thế giới tiếng Việt</p>", 10);
        assert!(short.starts_with("Xin chào t"));
        assert!(short.ends_with("...(truncated)"));
    }

    #[test]
    fn test_ordered_transitions_v1_and_v2() {
        assert!(allows_v1("preflight", "planning", false));
        assert!(allows_v1("planning", "reviewing", false));
        assert!(allows_v1("reviewing", "succeeded", false));
        assert!(!allows_v1("preflight", "succeeded", false));
        assert!(!allows_v1("reviewing", "succeeded", true));
        assert!(allows_v1("reviewing", "cancelled", true));

        assert!(allows_v2("preflight", "waiting_approval", false));
        assert!(allows_v2("waiting_approval", "running", false));
        assert!(allows_v2("running", "succeeded", false));
        assert!(!allows_v2("running", "succeeded", true));
        assert!(allows_v2("running", "stopping", true));
        assert!(allows_v2("stopping", "cancelled", true));
        assert!(allows_v2("blocked", "preflight", false));
    }
}
