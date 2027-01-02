use super::*;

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
