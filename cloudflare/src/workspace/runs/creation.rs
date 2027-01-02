use super::*;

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
        let caps_opt = super::super::capabilities::load_machine_capabilities(db, uid, mid).await;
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

    super::super::capabilities::bump_metric(db, uid, "runs_created", now).await;
    let _ = hub(env, uid, "workspace-wake", Some(mid)).await;
    notify(env, uid).await;
    json_response(&json!({"id": id}), 201)
}
