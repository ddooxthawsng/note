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

pub(crate) async fn load_bindings_for_overview(
    db: &D1Database,
    uid: &str,
) -> Result<Vec<Value>, AppError> {
    let enriched = db
        .prepare(
            "SELECT b.id, b.machine_id AS machineId, b.alias, b.revision_id AS revisionId,
             COALESCE(bm.dirty_count, 0) AS dirtyCount,
             COALESCE(bm.cli_ready, 1) AS cliReady,
             COALESCE(bm.presets_json, '[\"unit\"]') AS presetsJson
             FROM aw_bindings b
             JOIN aw_machines m ON m.id=b.machine_id
             LEFT JOIN aw_binding_meta bm ON bm.binding_id=b.id
             WHERE b.owner=? AND m.revoked_at IS NULL
             ORDER BY b.alias",
        )
        .bind(&[d1_str(uid)])?
        .all()
        .await;
    if let Ok(res) = enriched {
        let mut rows: Vec<Value> = res.results()?;
        let mut prefs_map = std::collections::BTreeMap::<String, (String, String)>::new();
        if let Ok(bound) = db
            .prepare("SELECT binding_id, workspace_mode, branch FROM aw_binding_prefs WHERE owner=?")
            .bind(&[d1_str(uid)])
        {
            if let Ok(pres) = bound.all().await {
                let p_rows: Vec<Value> = pres.results().unwrap_or_default();
                for pr in p_rows {
                    if let Some(bid) = pr["binding_id"].as_str() {
                        let mode = pr["workspace_mode"].as_str().unwrap_or("isolated-clone").to_string();
                        let branch = pr["branch"].as_str().unwrap_or("").to_string();
                        prefs_map.insert(bid.to_string(), (mode, branch));
                    }
                }
            }
        }
        for row in &mut rows {
            let presets: Value = row
                .get("presetsJson")
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_else(|| json!(["unit"]));
            let cli_ready = row.get("cliReady").and_then(|v| v.as_i64()).unwrap_or(1) != 0;
            let bid = row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let (ws_mode, branch) = prefs_map
                .remove(&bid)
                .unwrap_or_else(|| ("isolated-clone".to_string(), String::new()));
            if let Some(obj) = row.as_object_mut() {
                obj.remove("presetsJson");
                obj.insert("presets".into(), presets);
                obj.insert("cliReady".into(), Value::Bool(cli_ready));
                obj.insert("workspaceMode".into(), Value::String(ws_mode));
                obj.insert("branch".into(), Value::String(branch));
            }
        }
        return Ok(rows);
    }
    let rows: Vec<Value> = db
        .prepare(
            "SELECT b.id, b.machine_id AS machineId, b.alias, b.revision_id AS revisionId
             FROM aw_bindings b
             JOIN aw_machines m ON m.id=b.machine_id
             WHERE b.owner=? AND m.revoked_at IS NULL
             ORDER BY b.alias",
        )
        .bind(&[d1_str(uid)])?
        .all()
        .await?
        .results()?;
    Ok(rows)
}

pub(crate) async fn load_runs_for_overview(
    db: &D1Database,
    uid: &str,
) -> Result<Vec<Value>, AppError> {
    let enriched = db
        .prepare(
            "SELECT r.id, r.machine_id AS machineId, r.binding_id AS bindingId, r.goal, r.phase,
             r.workflow, r.seq, r.stop, r.created_at AS createdAt, r.updated_at AS updatedAt,
             m.alias AS machine, b.alias AS project,
             s.team_id AS teamId, s.team_version AS teamVersion,
             s.workflow_id AS workflowId, s.workflow_version AS workflowVersion,
             s.step_id AS stepId, s.attempt AS attempt, s.max_reworks AS maxReworks,
             s.parent_run_id AS parentRunId, s.source_checkpoint_id AS sourceCheckpointId,
             s.source_task_id AS sourceTaskId, s.checkpoint_req_id AS checkpointReqId,
             s.manifest_json AS manifestJson,
             s.timeline_json AS timelineJson
             FROM aw_runs r
             JOIN aw_machines m ON m.id=r.machine_id
             JOIN aw_bindings b ON b.id=r.binding_id
             LEFT JOIN aw_run_specs s ON s.run_id=r.id
             WHERE r.owner=?
             ORDER BY r.updated_at DESC LIMIT 60",
        )
        .bind(&[d1_str(uid)])?
        .all()
        .await;
    if let Ok(res) = enriched {
        let mut rows: Vec<Value> = res.results()?;
        for row in &mut rows {
            let timeline: Value = row
                .get("timelineJson")
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_else(|| json!([]));
            let ws_mode = row
                .get("manifestJson")
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str::<Value>(s).ok())
                .and_then(|m| m.get("workspaceMode").and_then(|v| v.as_str()).map(String::from))
                .unwrap_or_else(|| "isolated-clone".to_string());
            if let Some(obj) = row.as_object_mut() {
                obj.remove("timelineJson");
                obj.remove("manifestJson");
                obj.insert("timeline".into(), timeline);
                obj.insert("workspaceMode".into(), Value::String(ws_mode));
            }
        }
        return Ok(rows);
    }
    let rows: Vec<Value> = db
        .prepare(
            "SELECT r.id, r.machine_id AS machineId, r.binding_id AS bindingId, r.goal, r.phase,
             r.workflow, r.seq, r.stop, r.created_at AS createdAt, r.updated_at AS updatedAt,
             m.alias AS machine, b.alias AS project
             FROM aw_runs r
             JOIN aw_machines m ON m.id=r.machine_id
             JOIN aw_bindings b ON b.id=r.binding_id
             WHERE r.owner=?
             ORDER BY r.updated_at DESC LIMIT 60",
        )
        .bind(&[d1_str(uid)])?
        .all()
        .await?
        .results()?;
    Ok(rows)
}

pub(crate) async fn load_recent_checkpoints(
    db: &D1Database,
    uid: &str,
) -> Result<Vec<Value>, AppError> {
    let Ok(bound) = db
        .prepare(
            "SELECT id, run_id AS runId, machine_id AS machineId, binding_id AS bindingId,
             kind, label, step_id AS stepId, attempt, changed_files AS changedFiles,
             additions, deletions, tests_passed AS testsPassed, tests_total AS testsTotal,
             review_verdict AS reviewVerdict, digest, pinned, availability, created_at AS createdAt
             FROM aw_checkpoints
             WHERE owner=?
             ORDER BY created_at ASC LIMIT 240",
        )
        .bind(&[d1_str(uid)])
    else {
        return Ok(vec![]);
    };
    let Ok(res) = bound.all().await else {
        return Ok(vec![]);
    };
    let mut rows: Vec<Value> = res.results().unwrap_or_default();
    for r in &mut rows {
        let pinned = r.get("pinned").and_then(|v| v.as_i64()).unwrap_or(0) != 0;
        if let Some(obj) = r.as_object_mut() {
            obj.insert("pinned".into(), Value::Bool(pinned));
        }
    }
    Ok(rows)
}

pub(crate) async fn list_run_checkpoints(db: &D1Database, uid: &str, run_id: &str) -> Reply {
    let rows: Vec<Value> = db
        .prepare(
            "SELECT id, run_id AS runId, machine_id AS machineId, binding_id AS bindingId,
             kind, label, step_id AS stepId, attempt, changed_files AS changedFiles,
             additions, deletions, tests_passed AS testsPassed, tests_total AS testsTotal,
             review_verdict AS reviewVerdict, digest, pinned, availability, created_at AS createdAt
             FROM aw_checkpoints
             WHERE owner=? AND run_id=?
             ORDER BY created_at ASC",
        )
        .bind(&[d1_str(uid), d1_str(run_id)])?
        .all()
        .await?
        .results()?;
    json_response(&json!({"checkpoints": rows}), 200)
}

pub(crate) async fn request_manual_checkpoint(
    env: &Env,
    db: &D1Database,
    uid: &str,
    run_id: &str,
    req: &mut Request,
) -> Reply {
    let body: ManualCheckpointBody = read_json_body(req).await?;
    if !valid_id(&body.client_request_id) {
        return Err(invalid());
    }
    let row = db
        .prepare(
            "SELECT r.phase, r.machine_id AS machineId, s.checkpoint_req_id AS reqId
             FROM aw_runs r
             JOIN aw_run_specs s ON s.run_id=r.id
             WHERE r.owner=? AND r.id=?",
        )
        .bind(&[d1_str(uid), d1_str(run_id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    let phase = row["phase"].as_str().unwrap_or("");
    if !matches!(phase, "preflight" | "running" | "waiting_approval" | "blocked") {
        return Err(conflict_msg("Chỉ lưu mốc thủ công khi Run đang hoạt động."));
    }
    if let Some(existing) = row.get("reqId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        return json_response(&json!({"checkpointReqId": existing}), 200);
    }
    db.prepare(
        "UPDATE aw_run_specs SET checkpoint_req_id=?
         WHERE owner=? AND run_id=? AND (checkpoint_req_id IS NULL OR checkpoint_req_id='')",
    )
    .bind(&[d1_str(&body.client_request_id), d1_str(uid), d1_str(run_id)])?
    .run()
    .await?;
    let current = db
        .prepare("SELECT checkpoint_req_id AS reqId FROM aw_run_specs WHERE owner=? AND run_id=?")
        .bind(&[d1_str(uid), d1_str(run_id)])?
        .first::<Value>(None)
        .await?
        .and_then(|r| r["reqId"].as_str().map(String::from))
        .unwrap_or(body.client_request_id);
    let _ = hub(env, uid, "workspace-wake", row["machineId"].as_str()).await;
    notify(env, uid).await;
    json_response(&json!({"checkpointReqId": current}), 200)
}

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
}

pub(crate) fn html_to_plain_excerpt(html: &str, max_chars: usize) -> String {
    let mut with_breaks = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(lt) = rest.find('<') {
        with_breaks.push_str(&rest[..lt]);
        let after_lt = &rest[lt + 1..];
        let Some(gt) = after_lt.find('>') else {
            break;
        };
        let tag_raw = after_lt[..gt].trim();
        let tag_lower = tag_raw.to_ascii_lowercase();
        let tag_name = tag_lower
            .trim_start_matches('/')
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_end_matches('/');
        let is_closing = tag_lower.starts_with('/');
        if tag_name == "br" {
            with_breaks.push('\n');
        } else if !is_closing && tag_name == "li" {
            with_breaks.push_str("- ");
        } else if is_closing
            && matches!(
                tag_name,
                "p" | "li" | "div" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "blockquote" | "pre"
            )
        {
            with_breaks.push('\n');
        }
        rest = &after_lt[gt + 1..];
    }
    with_breaks.push_str(rest);

    let decoded = decode_html_entities(&with_breaks);
    let mut lines_out: Vec<&str> = Vec::new();
    let mut blank_run = 0usize;
    for line in decoded.lines() {
        let trimmed = line.trim_end();
        if trimmed.trim().is_empty() {
            blank_run += 1;
            if blank_run <= 1 && !lines_out.is_empty() {
                lines_out.push("");
            }
        } else {
            blank_run = 0;
            lines_out.push(trimmed);
        }
    }
    let joined = lines_out.join("\n");
    let trimmed = joined.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let mut s: String = trimmed.chars().take(max_chars).collect();
        s.push_str("\n...(truncated)");
        s
    }
}

pub(crate) async fn create_run(env: &Env, db: &D1Database, uid: &str, req: &mut Request) -> Reply {
    let body: CreateRunBody = read_json_body(req).await?;
    let goal = body.goal.trim();
    if body.schema_version != 1
        || !valid_id(&body.client_request_id)
        || !valid_id(&body.binding_id)
        || goal.is_empty()
        || goal.chars().count() > 500
    {
        return Err(invalid());
    }

    let is_v2 = body.team.is_some() || body.workflow.is_some() || body.input.is_some();
    if is_v2 && (body.team.is_none() || body.workflow.is_none() || body.input.is_none()) {
        return Err(invalid_msg("Cần đủ team, workflow và input cho Run mới."));
    }

    let (revision_id, parent_run_id, source_checkpoint_id) = match (&body.input, &body.revision_id) {
        (Some(RunInput::RegisteredRevision { revision_id }), _) => {
            if !valid_id(revision_id) {
                return Err(invalid());
            }
            (revision_id.clone(), None, None)
        }
        (
            Some(RunInput::Checkpoint {
                parent_run_id,
                source_checkpoint_id,
            }),
            _,
        ) => {
            if !valid_id(parent_run_id) || !valid_id(source_checkpoint_id) {
                return Err(invalid());
            }
            let cp = db
                .prepare(
                    "SELECT c.id, c.binding_id AS bindingId, c.availability, r.revision_id AS revisionId
                     FROM aw_checkpoints c
                     JOIN aw_runs r ON r.id=c.run_id
                     WHERE c.owner=? AND c.id=? AND c.run_id=?",
                )
                .bind(&[d1_str(uid), d1_str(source_checkpoint_id), d1_str(parent_run_id)])?
                .first::<Value>(None)
                .await?
                .ok_or_else(missing)?;
            if cp["bindingId"].as_str() != Some(body.binding_id.as_str())
                || cp["availability"].as_str() != Some("ready")
            {
                return Err(conflict_msg("Mốc khôi phục không còn khả dụng trên binding này."));
            }
            let rev = cp["revisionId"].as_str().ok_or_else(missing)?.to_string();
            (rev, Some(parent_run_id.clone()), Some(source_checkpoint_id.clone()))
        }
        (None, Some(rev)) => {
            if !valid_id(rev) {
                return Err(invalid());
            }
            (rev.clone(), None, None)
        }
        (None, None) => return Err(invalid()),
    };

    let params = [d1_str(uid), d1_str(&body.client_request_id)];
    let lookup = db
        .prepare(
            "SELECT id, goal, binding_id, revision_id, workflow FROM aw_runs WHERE owner=? AND request_id=?",
        )
        .bind(&params)?;
    let expected_wf = match &body.workflow {
        Some(wf) => format!("{}:v{}", wf.id, wf.version),
        None => "mock-review-v1".to_string(),
    };
    let replay = |row: Value| {
        if row["goal"] != goal
            || row["binding_id"] != body.binding_id
            || row["revision_id"] != revision_id
            || row["workflow"] != expected_wf
        {
            return Err(conflict());
        }
        json_response(&json!({"id": row["id"]}), 200)
    };
    if let Some(row) = lookup.first::<Value>(None).await? {
        return replay(row);
    }

    if let Some(task_id) = body.task_id.as_deref() {
        if !valid_id(task_id) {
            return Err(invalid_msg("taskId không hợp lệ."));
        }
        let task_exists = db
            .prepare("SELECT id FROM tasks WHERE id=? AND user_id=?")
            .bind(&[d1_str(task_id), d1_str(uid)])?
            .first::<Value>(None)
            .await?;
        if task_exists.is_none() {
            return Err(missing());
        }
    }

    if let Some(note_id) = body.note_id.as_deref() {
        if !valid_id(note_id) {
            return Err(invalid_msg("noteId không hợp lệ."));
        }
        let note_exists = db
            .prepare("SELECT id FROM notes WHERE id=? AND user_id=? AND is_deleted=0")
            .bind(&[d1_str(note_id), d1_str(uid)])?
            .first::<Value>(None)
            .await?;
        if note_exists.is_none() {
            return Err(missing());
        }
    }

    let binding = db
        .prepare(
            "SELECT b.machine_id, m.generation, b.revision_id
             FROM aw_bindings b
             JOIN aw_machines m ON m.id=b.machine_id
             WHERE b.owner=? AND b.id=? AND m.revoked_at IS NULL",
        )
        .bind(&[d1_str(uid), d1_str(&body.binding_id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    if source_checkpoint_id.is_none() && binding["revision_id"].as_str() != Some(&revision_id) {
        return Err(missing());
    }
    let mid = binding["machine_id"].as_str().ok_or_else(missing)?;
    let machine_gen = binding["generation"].as_i64().unwrap_or(1);

    let resolved_manifest = if let (Some(team_ref), Some(wf_ref)) = (&body.team, &body.workflow) {
        if !valid_slug(&team_ref.id)
            || team_ref.version < 1
            || !valid_slug(&wf_ref.id)
            || wf_ref.version < 1
        {
            return Err(invalid());
        }
        let mut manifest = resolve_run_manifest(
            db,
            uid,
            &team_ref.id,
            team_ref.version,
            &wf_ref.id,
            wf_ref.version,
        )
        .await?;
        let effective_mode = if source_checkpoint_id.is_some() {
            "isolated-clone".to_string()
        } else if let Some(req_mode) = body.workspace_mode.as_deref() {
            if !valid_workspace_mode(req_mode) {
                return Err(invalid_msg(
                    "Chế độ thư mục không hợp lệ (chỉ hỗ trợ direct, worktree, isolated-clone).",
                ));
            }
            req_mode.to_string()
        } else if let Ok(bound) = db
            .prepare("SELECT workspace_mode FROM aw_binding_prefs WHERE binding_id=? AND owner=?")
            .bind(&[d1_str(&body.binding_id), d1_str(uid)])
        {
            bound
                .first::<Value>(None)
                .await
                .ok()
                .flatten()
                .and_then(|r| r["workspace_mode"].as_str().map(String::from))
                .filter(|m| valid_workspace_mode(m))
                .unwrap_or_else(|| "isolated-clone".to_string())
        } else {
            "isolated-clone".to_string()
        };
        manifest.workspace_mode = effective_mode;
        if let Some(note_id) = body.note_id.as_deref() {
            manifest.source_note_id = Some(note_id.to_string());
        }
        if let Some(req_preset) = body.test_preset.as_deref() {
            if !valid_slug(req_preset) {
                return Err(invalid_msg("Test preset không hợp lệ."));
            }
            let mut has_test_step = false;
            for step in &mut manifest.steps {
                if step.kind == "test" {
                    step.preset_id = Some(req_preset.to_string());
                    has_test_step = true;
                }
            }
            if has_test_step {
                manifest.test_presets = vec![req_preset.to_string()];
            }
        }
        let caps_opt = super::capabilities::load_machine_capabilities(db, uid, mid).await;
        if !manifest.test_presets.is_empty() {
            let mut presets: Vec<String> = db
                .prepare("SELECT presets_json FROM aw_binding_meta WHERE binding_id=? AND owner=?")
                .bind(&[d1_str(&body.binding_id), d1_str(uid)])?
                .first::<Value>(None)
                .await?
                .and_then(|r| r["presets_json"].as_str().map(String::from))
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_else(|| vec!["unit".to_string()]);
            if let Some(caps) = &caps_opt {
                for p in &caps.presets {
                    if !presets.contains(p) {
                        presets.push(p.clone());
                    }
                }
            }
            for req_preset in &manifest.test_presets {
                if !presets.contains(req_preset) {
                    return Err(invalid_msg(&format!(
                        "Máy đích thiếu test preset '{req_preset}' đã đăng ký."
                    )));
                }
            }
        }
        if let Some(caps) = caps_opt {
            for role in &manifest.roles {
                if role.cli == "sim" {
                    continue;
                }
                let prov = caps.providers.iter().find(|p| p.id == role.cli);
                let Some(prov) = prov.filter(|p| p.ready) else {
                    return Err(invalid_msg(&format!(
                        "Máy đích chưa sẵn sàng CLI provider '{}'. Hãy chạy: node workspace-agent.mjs provider add {} ...",
                        role.cli, role.cli
                    )));
                };
                if manifest.has_write_step
                    && role.effective_access == "workspace-write"
                    && !prov.supports_write
                {
                    return Err(AppError::Forbidden(format!(
                        "CLI provider '{}' trên máy đích đang ở chế độ chỉ đọc.",
                        role.cli
                    )));
                }
            }
            let has_real_writer = manifest.has_write_step
                && manifest
                    .roles
                    .iter()
                    .any(|r| r.effective_access == "workspace-write" && r.cli != "sim");
            if has_real_writer && !caps.write_enabled_bindings.contains(&body.binding_id) {
                return Err(AppError::Forbidden(
                    "Dự án này chưa bật quyền ghi CLI thật cục bộ. Hãy chạy lại: node workspace-agent.mjs bind <alias> <repo> --allow-write"
                        .into(),
                ));
            }
        }
        Some(manifest)
    } else {
        None
    };

    if !online(env, uid).await?.iter().any(|id| id == mid) {
        return Err(AppError::Conflict("Máy đang ngoại tuyến.".into()));
    }
    expire_all(db, uid).await?;

    let id = generate_id();
    let now = now_ms();
    let inserted = db
        .prepare(
            "INSERT INTO aw_runs(id, owner, machine_id, binding_id, revision_id, request_id,
             goal, generation, workflow, phase, created_at, updated_at)
             SELECT ?, b.owner, b.machine_id, b.id, ?, ?, ?, ?, ?, 'queued', ?, ?
             FROM aw_bindings b
             JOIN aw_machines m ON m.id=b.machine_id
             WHERE b.owner=? AND b.id=? AND m.revoked_at IS NULL
             ON CONFLICT DO NOTHING
             RETURNING id",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&revision_id),
            d1_str(&body.client_request_id),
            d1_str(goal),
            d1_i64(machine_gen),
            d1_str(&expected_wf),
            d1_i64(now),
            d1_i64(now),
            d1_str(uid),
            d1_str(&body.binding_id),
        ])?
        .first::<Value>(None)
        .await?;
    if inserted.is_none() {
        if let Some(row) = lookup.first::<Value>(None).await? {
            return replay(row);
        }
        return Err(AppError::Conflict(
            "Máy đang bận hoặc dự án đã thay đổi.".into(),
        ));
    }

    if let Some(manifest) = resolved_manifest {
        let manifest_json = serde_json::to_string(&manifest)?;
        let initial_timeline = json!([{
            "ts": now,
            "stepId": "queued",
            "role": "system",
            "attempt": 1,
            "status": "queued",
            "summary": "Đã gửi yêu cầu tới máy"
        }])
        .to_string();
        db.prepare(
            "INSERT INTO aw_run_specs(
                run_id, owner, parent_run_id, source_checkpoint_id, source_task_id,
                team_id, team_version, workflow_id, workflow_version, step_id, attempt,
                max_reworks, manifest_json, timeline_json
             ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 'preflight', 1, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(uid),
            opt_d1_str(parent_run_id.as_deref()),
            opt_d1_str(source_checkpoint_id.as_deref()),
            opt_d1_str(body.task_id.as_deref()),
            d1_str(&manifest.team_id),
            d1_i64(manifest.team_version),
            d1_str(&manifest.workflow_id),
            d1_i64(manifest.workflow_version),
            d1_i64(manifest.max_reworks),
            d1_str(&manifest_json),
            d1_str(&initial_timeline),
        ])?
        .run()
        .await?;
        record_audit(
            db,
            uid,
            &id,
            None,
            "owner",
            uid,
            "run_created",
            &body.client_request_id,
            &json!({"team": manifest.team_id, "teamVersion": manifest.team_version, "workflow": manifest.workflow_id, "parentRunId": parent_run_id}),
            now,
        )
        .await;
    }

    super::capabilities::bump_metric(db, uid, "runs_created", now).await;
    let _ = hub(env, uid, "workspace-wake", Some(mid)).await;
    notify(env, uid).await;
    json_response(&json!({"id": id}), 201)
}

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

pub(crate) async fn machine_bind(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
) -> Reply {
    let body: RegisterBinding = read_json_body(req).await?;
    let name = alias(&body.alias)?;
    if !valid_id(&body.revision_id) {
        return Err(invalid());
    }
    let dirty_count = body.dirty_count.unwrap_or(0);
    if !(0..=100_000).contains(&dirty_count) {
        return Err(invalid());
    }
    let presets = body.presets.unwrap_or_else(|| vec!["unit".to_string()]);
    if presets.len() > 8 || presets.iter().any(|p| !valid_slug(p)) {
        return Err(invalid_msg("Danh sách test preset không hợp lệ."));
    }
    let workspace_mode = body.workspace_mode.as_deref().unwrap_or("isolated-clone");
    if !valid_workspace_mode(workspace_mode) {
        return Err(invalid_msg(
            "Chế độ thư mục không hợp lệ (direct | worktree | isolated-clone).",
        ));
    }
    let branch = body.branch.as_deref().unwrap_or("").trim();
    if !valid_branch_label(branch) {
        return Err(invalid_msg("Tên nhánh Git không hợp lệ."));
    }
    let upsert_sql = format!(
        "INSERT INTO aw_bindings(id, owner, machine_id, alias, revision_id)
         SELECT ?, owner, id, ?, ?
         FROM aw_machines
         WHERE id=? AND owner=? AND revoked_at IS NULL
         ON CONFLICT(machine_id, alias) DO UPDATE
         SET revision_id=excluded.revision_id
         WHERE NOT EXISTS (
             SELECT 1 FROM aw_runs
             WHERE binding_id=aw_bindings.id AND phase IN {ACTIVE_PHASES_SQL})
         RETURNING id"
    );
    let result = db
        .prepare(upsert_sql)
        .bind(&[
            d1_str(&generate_id()),
            d1_str(name),
            d1_str(&body.revision_id),
            d1_str(&m.id),
            d1_str(&m.owner),
        ])?
        .first::<Value>(None)
        .await?
        .ok_or_else(conflict)?;
    if let Some(binding_id) = result["id"].as_str() {
        let presets_json = serde_json::to_string(&presets)?;
        let cli_ready = i64::from(body.cli_ready.unwrap_or(true));
        if let Ok(bound) = db
            .prepare(
                "INSERT INTO aw_binding_meta(binding_id, owner, dirty_count, cli_ready, presets_json, updated_at)
                 VALUES(?, ?, ?, ?, ?, ?)
                 ON CONFLICT(binding_id) DO UPDATE SET
                   dirty_count=excluded.dirty_count,
                   cli_ready=excluded.cli_ready,
                   presets_json=excluded.presets_json,
                   updated_at=excluded.updated_at",
            )
            .bind(&[
                d1_str(binding_id),
                d1_str(&m.owner),
                d1_i64(dirty_count),
                d1_i64(cli_ready),
                d1_str(&presets_json),
                d1_i64(now_ms()),
            ])
        {
            let _ = bound.run().await;
        }
        if let Ok(bound) = db
            .prepare(
                "INSERT INTO aw_binding_prefs(binding_id, owner, workspace_mode, branch, updated_at)
                 VALUES(?, ?, ?, ?, ?)
                 ON CONFLICT(binding_id) DO UPDATE SET
                   workspace_mode=excluded.workspace_mode,
                   branch=excluded.branch,
                   updated_at=excluded.updated_at",
            )
            .bind(&[
                d1_str(binding_id),
                d1_str(&m.owner),
                d1_str(workspace_mode),
                d1_str(branch),
                d1_i64(now_ms()),
            ])
        {
            let _ = bound.run().await;
        }
    }
    notify(env, &m.owner).await;
    json_response(&result, 200)
}

pub(crate) async fn machine_inbox(db: &D1Database, m: &Machine) -> Reply {
    let sql = format!(
        "SELECT id, binding_id AS bindingId, revision_id AS revisionId,
         schema_version AS schemaVersion, workflow, phase, seq, stop,
         goal, created_at AS createdAt
         FROM aw_runs
         WHERE owner=? AND machine_id=? AND phase IN {ACTIVE_PHASES_SQL}
         AND (phase!='queued' OR created_at>?)"
    );
    let Some(mut run) = db
        .prepare(sql)
        .bind(&[d1_str(&m.owner), d1_str(&m.id), d1_i64(now_ms() - TTL)])?
        .first::<Value>(None)
        .await?
    else {
        return json_response(&json!({"run": null}), 200);
    };

    // Keep exact 8-field contract for M1 mock-review-v1 runs.
    if run["workflow"].as_str() == Some("mock-review-v1") {
        if let Some(obj) = run.as_object_mut() {
            obj.remove("goal");
            obj.remove("createdAt");
        }
        return json_response(&json!({"run": run}), 200);
    }

    let run_id = run["id"].as_str().unwrap_or("").to_string();
    let spec_row = db
        .prepare(
            "SELECT step_id AS stepId, attempt, max_reworks AS maxReworks,
             parent_run_id AS parentRunId, source_checkpoint_id AS sourceCheckpointId,
             source_task_id AS sourceTaskId, checkpoint_req_id AS checkpointReqId,
             manifest_json AS manifestJson
             FROM aw_run_specs WHERE owner=? AND run_id=?",
        )
        .bind(&[d1_str(&m.owner), d1_str(&run_id)])?
        .first::<Value>(None)
        .await?;
    let mut source_task_id: Option<String> = None;
    let mut source_note_id: Option<String> = None;
    if let Some(s) = spec_row {
        let manifest: Value = s["manifestJson"]
            .as_str()
            .and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or(Value::Null);
        source_task_id = s["sourceTaskId"]
            .as_str()
            .filter(|v| !v.is_empty())
            .map(String::from);
        source_note_id = manifest["sourceNoteId"]
            .as_str()
            .filter(|v| !v.is_empty())
            .map(String::from);
        let spec_obj = json!({
            "stepId": s["stepId"],
            "attempt": s["attempt"],
            "maxReworks": s["maxReworks"],
            "parentRunId": s["parentRunId"],
            "sourceCheckpointId": s["sourceCheckpointId"],
            "sourceTaskId": s["sourceTaskId"],
            "checkpointReqId": s["checkpointReqId"],
            "manifest": manifest,
        });
        if let Some(obj) = run.as_object_mut() {
            obj.insert("spec".into(), spec_obj);
        }
    }

    let mut task_ctx: Option<Value> = None;
    let mut linked_note_from_task: Option<String> = None;
    if let Some(ref tid) = source_task_id {
        if let Ok(bound) = db
            .prepare(
                "SELECT id, title, description, subtasks_json AS subtasksJson, linked_note_id AS linkedNoteId
                 FROM tasks WHERE id=? AND user_id=?",
            )
            .bind(&[d1_str(tid), d1_str(&m.owner)])
        {
            if let Ok(Some(trow)) = bound.first::<Value>(None).await {
                linked_note_from_task = trow["linkedNoteId"]
                    .as_str()
                    .filter(|v| !v.is_empty())
                    .map(String::from);
                let subtasks: Vec<Value> = trow["subtasksJson"]
                    .as_str()
                    .and_then(|raw| serde_json::from_str::<Vec<Value>>(raw).ok())
                    .unwrap_or_default()
                    .into_iter()
                    .take(30)
                    .map(|st| {
                        json!({
                            "title": st["title"].as_str().unwrap_or(""),
                            "done": st["done"].as_bool().unwrap_or(false),
                        })
                    })
                    .collect();
                let desc = html_to_plain_excerpt(trow["description"].as_str().unwrap_or(""), 2000);
                task_ctx = Some(json!({
                    "id": trow["id"],
                    "title": trow["title"].as_str().unwrap_or(""),
                    "description": desc,
                    "subtasks": subtasks,
                }));
            }
        }
    }

    let effective_note_id = source_note_id.or(linked_note_from_task);
    let mut note_ctx: Option<Value> = None;
    if let Some(ref nid) = effective_note_id {
        if let Ok(bound) = db
            .prepare(
                "SELECT id, title, content FROM notes WHERE id=? AND user_id=? AND is_deleted=0",
            )
            .bind(&[d1_str(nid), d1_str(&m.owner)])
        {
            if let Ok(Some(nrow)) = bound.first::<Value>(None).await {
                let excerpt = html_to_plain_excerpt(nrow["content"].as_str().unwrap_or(""), 6000);
                note_ctx = Some(json!({
                    "id": nrow["id"],
                    "title": nrow["title"].as_str().unwrap_or(""),
                    "excerpt": excerpt,
                }));
            }
        }
    }

    if task_ctx.is_some() || note_ctx.is_some() {
        if let Some(obj) = run.as_object_mut() {
            obj.insert(
                "context".into(),
                json!({
                    "task": task_ctx,
                    "note": note_ctx,
                }),
            );
        }
    }
    let approval_row = db
        .prepare(
            "SELECT id, action_id AS actionId, action_kind AS actionKind, step_id AS stepId,
             attempt, checkpoint_id AS checkpointId, checkpoint_digest AS checkpointDigest,
             status, version, expires_at AS expiresAt, reason_code AS reasonCode
             FROM aw_approvals
             WHERE owner=? AND run_id=?
             ORDER BY created_at DESC LIMIT 1",
        )
        .bind(&[d1_str(&m.owner), d1_str(&run_id)])?
        .first::<Value>(None)
        .await?;
    if let Some(obj) = run.as_object_mut() {
        obj.insert("activeApproval".into(), approval_row.unwrap_or(Value::Null));
    }
    json_response(&json!({"run": run}), 200)
}

pub(crate) async fn machine_claim_run(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    id: &str,
) -> Reply {
    let body: ClaimBody = read_json_body(req).await?;
    if !valid_id(&body.claim_id) {
        return Err(invalid());
    }
    let hash = sha256_hex(&body.claim_id);
    let now = now_ms();
    let row = db
        .prepare(
            "UPDATE aw_runs
             SET claim_hash=?, phase='preflight', seq=1, updated_at=?
             WHERE owner=? AND machine_id=? AND id=? AND stop=0 AND phase='queued'
             AND created_at>?
             AND EXISTS (
                 SELECT 1 FROM aw_machines
                 WHERE id=aw_runs.machine_id AND revoked_at IS NULL AND generation=aw_runs.generation)
             RETURNING phase, seq",
        )
        .bind(&[
            d1_str(&hash),
            d1_i64(now),
            d1_str(&m.owner),
            d1_str(&m.id),
            d1_str(id),
            d1_i64(now - TTL),
        ])?
        .first::<Value>(None)
        .await?;
    let result = if let Some(row) = row {
        row
    } else {
        let check_sql = format!(
            "SELECT phase, seq FROM aw_runs
             WHERE owner=? AND machine_id=? AND id=? AND claim_hash=? AND phase IN {ACTIVE_PHASES_SQL}"
        );
        let row = db
            .prepare(check_sql)
            .bind(&[d1_str(&m.owner), d1_str(&m.id), d1_str(id), d1_str(&hash)])?
            .first::<Value>(None)
            .await?
            .ok_or_else(conflict)?;
        return json_response(&row, 200);
    };
    notify(env, &m.owner).await;
    json_response(&result, 200)
}

pub(crate) async fn machine_post_event(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    id: &str,
) -> Reply {
    let body: ProgressBody = read_json_body(req).await?;
    if !valid_id(&body.claim_id) || body.seq < 2 {
        return Err(invalid());
    }
    let args = [
        d1_str(&m.owner),
        d1_str(&m.id),
        d1_str(id),
        d1_str(&sha256_hex(&body.claim_id)),
    ];
    let row = db
        .prepare(
            "SELECT workflow, binding_id, phase, seq, stop
             FROM aw_runs
             WHERE owner=? AND machine_id=? AND id=? AND claim_hash=?",
        )
        .bind(&args)?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    let wf = row["workflow"].as_str().unwrap_or("");
    let binding_id = row["binding_id"].as_str().unwrap_or("").to_string();
    let is_v1 = wf == "mock-review-v1";
    if is_v1 && body.seq > 4 {
        return Err(invalid());
    }
    if !is_v1 && body.seq > 500 {
        return Err(invalid());
    }

    let seq = row["seq"].as_i64().ok_or_else(conflict)?;
    if seq == body.seq && row["phase"] == body.phase {
        return json_response(&json!({"phase": row["phase"], "seq": seq}), 200);
    }
    let stop = row["stop"].as_i64().ok_or_else(conflict)?;
    let from = row["phase"].as_str().ok_or_else(conflict)?;
    let transition_ok = if is_v1 {
        allows_v1(from, &body.phase, stop != 0)
    } else {
        allows_v2(from, &body.phase, stop != 0)
    };
    if seq + 1 != body.seq || !transition_ok {
        return Err(conflict());
    }

    if let Some(cp) = &body.checkpoint {
        if !valid_id(&cp.id)
            || !matches!(cp.kind.as_str(), "C0" | "C1" | "C2" | "manual")
            || !valid_slug(&cp.step_id)
            || cp.attempt < 1
            || cp.changed_files < 0
            || cp.additions < 0
            || cp.deletions < 0
            || cp.digest.len() < 16
            || cp.digest.len() > 128
            || cp.label.chars().count() > 80
        {
            return Err(invalid_msg("Dữ liệu checkpoint không hợp lệ."));
        }
        if let Some(v) = cp.review_verdict.as_deref() {
            if !matches!(v, "pass" | "changes_requested") {
                return Err(invalid_msg("Kết quả review không hợp lệ."));
            }
        }
    }
    if let Some(e) = &body.entry {
        if !valid_slug(&e.step_id)
            || e.role.chars().count() > 40
            || e.status.chars().count() > 32
            || e.summary.chars().count() > 240
        {
            return Err(invalid_msg("Dòng timeline không hợp lệ."));
        }
    }

    let now = now_ms();
    let active_sql = if is_v1 {
        "('preflight','planning','reviewing')"
    } else {
        ACTIVE_PHASES_SQL
    };
    let update_sql = format!(
        "UPDATE aw_runs
         SET phase=?, seq=seq+1, updated_at=?
         WHERE owner=? AND machine_id=? AND id=? AND claim_hash=? AND seq=? AND stop=?
         AND phase IN {active_sql}
         AND EXISTS (
             SELECT 1 FROM aw_machines
             WHERE id=aw_runs.machine_id AND revoked_at IS NULL AND generation=aw_runs.generation)
         RETURNING phase, seq"
    );
    let updated = db
        .prepare(update_sql)
        .bind(&[
            d1_str(&body.phase),
            d1_i64(now),
            args[0].clone(),
            args[1].clone(),
            args[2].clone(),
            args[3].clone(),
            d1_i64(seq),
            d1_i64(stop),
        ])?
        .first::<Value>(None)
        .await?
        .ok_or_else(conflict)?;

    if !is_v1 {
        if let Some(spec) = db
            .prepare("SELECT step_id, attempt, checkpoint_req_id, timeline_json FROM aw_run_specs WHERE owner=? AND run_id=?")
            .bind(&[d1_str(&m.owner), d1_str(id)])?
            .first::<Value>(None)
            .await?
        {
            let next_step = body
                .step_id
                .as_deref()
                .filter(|s| valid_slug(s))
                .unwrap_or_else(|| spec["step_id"].as_str().unwrap_or("preflight"));
            let next_attempt = body.attempt.filter(|&a| a >= 1).unwrap_or_else(|| spec["attempt"].as_i64().unwrap_or(1));
            let mut timeline: Vec<Value> = spec["timeline_json"]
                .as_str()
                .and_then(|raw| serde_json::from_str(raw).ok())
                .unwrap_or_default();
            if let Some(entry) = body.entry {
                if let Ok(val) = serde_json::to_value(entry) {
                    timeline.push(val);
                    if timeline.len() > 64 {
                        let drop_n = timeline.len() - 64;
                        timeline.drain(0..drop_n);
                    }
                }
            }
            let timeline_json = serde_json::to_string(&timeline)?;
            let next_req_id = match (
                spec["checkpoint_req_id"].as_str(),
                body.fulfilled_checkpoint_req_id.as_deref(),
            ) {
                (Some(cur), Some(done)) if cur == done => None,
                (cur, _) => cur.map(String::from),
            };
            db.prepare(
                "UPDATE aw_run_specs SET step_id=?, attempt=?, checkpoint_req_id=?, timeline_json=?
                 WHERE owner=? AND run_id=?",
            )
            .bind(&[
                d1_str(next_step),
                d1_i64(next_attempt),
                opt_d1_str(next_req_id.as_deref()),
                d1_str(&timeline_json),
                d1_str(&m.owner),
                d1_str(id),
            ])?
            .run()
            .await?;
        }
        if let Some(cp) = body.checkpoint {
            db.prepare(
                "INSERT OR IGNORE INTO aw_checkpoints(
                    id, owner, run_id, machine_id, binding_id, kind, label, step_id, attempt,
                    changed_files, additions, deletions, tests_passed, tests_total, review_verdict,
                    digest, pinned, availability, created_at
                 ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ready', ?)",
            )
            .bind(&[
                d1_str(&cp.id),
                d1_str(&m.owner),
                d1_str(id),
                d1_str(&m.id),
                d1_str(&binding_id),
                d1_str(&cp.kind),
                d1_str(&cp.label),
                d1_str(&cp.step_id),
                d1_i64(cp.attempt),
                d1_i64(cp.changed_files),
                d1_i64(cp.additions),
                d1_i64(cp.deletions),
                opt_d1_i64(cp.tests_passed),
                opt_d1_i64(cp.tests_total),
                opt_d1_str(cp.review_verdict.as_deref()),
                d1_str(&cp.digest),
                d1_i64(now),
            ])?
            .run()
            .await?;
        }
    }

    super::capabilities::bump_metric(db, &m.owner, "events_processed", now).await;
    match body.phase.as_str() {
        "succeeded" => super::capabilities::bump_metric(db, &m.owner, "runs_succeeded", now).await,
        "failed" => super::capabilities::bump_metric(db, &m.owner, "runs_failed", now).await,
        "blocked" => super::capabilities::bump_metric(db, &m.owner, "runs_blocked", now).await,
        _ => {}
    }

    notify(env, &m.owner).await;
    json_response(&updated, 200)
}

pub(crate) async fn machine_update_checkpoint_state(
    req: &mut Request,
    env: &Env,
    db: &D1Database,
    m: &Machine,
    cp_id: &str,
) -> Reply {
    let body: CheckpointStateBody = read_json_body(req).await?;
    let row = db
        .prepare("SELECT pinned, availability FROM aw_checkpoints WHERE owner=? AND machine_id=? AND id=?")
        .bind(&[d1_str(&m.owner), d1_str(&m.id), d1_str(cp_id)])?
        .first::<Value>(None)
        .await?
        .ok_or_else(missing)?;
    let next_pinned = body
        .pinned
        .map(i64::from)
        .unwrap_or_else(|| row["pinned"].as_i64().unwrap_or(0));
    let next_avail = match body.availability.as_deref() {
        Some("ready") => "ready",
        Some("unavailable") => "unavailable",
        Some(_) => return Err(invalid()),
        None => row["availability"].as_str().unwrap_or("ready"),
    };
    db.prepare(
        "UPDATE aw_checkpoints SET pinned=?, availability=? WHERE owner=? AND machine_id=? AND id=?",
    )
    .bind(&[
        d1_i64(next_pinned),
        d1_str(next_avail),
        d1_str(&m.owner),
        d1_str(&m.id),
        d1_str(cp_id),
    ])?
    .run()
    .await?;
    notify(env, &m.owner).await;
    json_response(&json!({"id": cp_id, "pinned": next_pinned != 0, "availability": next_avail}), 200)
}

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
