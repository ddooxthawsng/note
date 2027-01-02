use super::*;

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

    super::super::capabilities::bump_metric(db, &m.owner, "events_processed", now).await;
    match body.phase.as_str() {
        "succeeded" => super::super::capabilities::bump_metric(db, &m.owner, "runs_succeeded", now).await,
        "failed" => super::super::capabilities::bump_metric(db, &m.owner, "runs_failed", now).await,
        "blocked" => super::super::capabilities::bump_metric(db, &m.owner, "runs_blocked", now).await,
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
