use super::*;

fn access_rank(s: &str) -> Option<u8> {
    match s {
        "none" => Some(0),
        "read" => Some(1),
        "workspace-write" => Some(2),
        _ => None,
    }
}

fn min_access<'a>(a: &'a str, b: &'a str) -> Option<&'a str> {
    let ra = access_rank(a)?;
    let rb = access_rank(b)?;
    Some(if ra <= rb { a } else { b })
}

fn validate_area_label(s: &str) -> bool {
    let trimmed = s.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 80
        && !trimmed.contains("..")
        && !trimmed.starts_with('/')
        && !trimmed.starts_with('\\')
        && !trimmed.contains(':')
        && !trimmed.chars().any(|c| c.is_control() || c == '\\')
}

fn validate_model_name(s: &str) -> bool {
    let trimmed = s.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 80
        && !trimmed
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '/' | '\\' | ':'))
}

pub fn validate_agent_spec(spec: &AgentSpec) -> Result<(), AppError> {
    if !valid_slug(&spec.cli) {
        return Err(invalid_msg(
            "CLI provider phải là kebab-case slug hợp lệ (vd: sim, codex, claude, gemini, aider).",
        ));
    }
    if let Some(model) = spec.model.as_deref() {
        if !validate_model_name(model) {
            return Err(invalid_msg(
                "Tên model không hợp lệ (tối đa 80 ký tự, không khoảng trắng hay /\\:).",
            ));
        }
    }
    if !matches!(spec.max_access.as_str(), "read" | "workspace-write") {
        return Err(invalid_msg("Quyền Agent không hợp lệ."));
    }
    if spec.prompt_summary.chars().count() > 500 {
        return Err(invalid_msg("Tóm tắt prompt tối đa 500 ký tự."));
    }
    if spec.skills.len() > 8 || spec.skills.iter().any(|s| !valid_slug(s)) {
        return Err(invalid_msg("Danh sách skills không hợp lệ (tối đa 8 slug)."));
    }
    if spec.allowed_areas.len() > 12 || spec.allowed_areas.iter().any(|a| !validate_area_label(a)) {
        return Err(invalid_msg("Phạm vi thư mục tương đối không hợp lệ."));
    }
    Ok(())
}

pub fn validate_team_spec(spec: &TeamSpec) -> Result<(), AppError> {
    if !valid_slug(&spec.lead) || spec.members.is_empty() || spec.members.len() > 8 {
        return Err(invalid_msg("Team phải có 1–8 thành viên và lead hợp lệ."));
    }
    let mut seen_roles = BTreeSet::new();
    for m in &spec.members {
        if !valid_slug(&m.role) || !valid_slug(&m.agent_id) || m.agent_version < 1 {
            return Err(invalid_msg("Vai trò hoặc phiên bản Agent không hợp lệ."));
        }
        if !matches!(m.max_access.as_str(), "read" | "workspace-write") {
            return Err(invalid_msg("Quyền thành viên Team không hợp lệ."));
        }
        if !seen_roles.insert(m.role.clone()) {
            return Err(invalid_msg("Team có vai trò bị trùng."));
        }
    }
    if !seen_roles.contains(&spec.lead) {
        return Err(invalid_msg("Lead phải là một thành viên trong Team."));
    }
    Ok(())
}

fn validate_optional_short_text(s: &str, max_chars: usize) -> bool {
    s.chars().count() <= max_chars
        && !s.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
}

pub fn validate_workflow_spec(spec: &WorkflowSpec) -> Result<(), AppError> {
    if let Some(desc) = spec.description.as_deref() {
        if !validate_optional_short_text(desc, 240) {
            return Err(invalid_msg(
                "Mô tả workflow tối đa 240 ký tự và không chứa ký tự điều khiển.",
            ));
        }
    }
    if !(0..=2).contains(&spec.max_reworks) {
        return Err(invalid_msg("Số lần sửa lại (maxReworks) phải từ 0 đến 2."));
    }
    if !(5..=120).contains(&spec.max_active_minutes) {
        return Err(invalid_msg("Thời gian hoạt động tối đa phải từ 5 đến 120 phút."));
    }
    if spec.steps.is_empty() || spec.steps.len() > 12 {
        return Err(invalid_msg("Workflow phải có 1–12 bước."));
    }

    let mut seen_ids = BTreeSet::new();
    let mut idx_by_id = BTreeMap::new();
    for (idx, step) in spec.steps.iter().enumerate() {
        if !valid_slug(&step.id) {
            return Err(invalid_msg("ID bước workflow không hợp lệ."));
        }
        if let Some(ins) = step.instruction.as_deref() {
            if !validate_optional_short_text(ins, 240) {
                return Err(invalid_msg(
                    "Hướng dẫn từng bước workflow tối đa 240 ký tự và không chứa ký tự điều khiển.",
                ));
            }
        }
        if !seen_ids.insert(step.id.clone()) {
            return Err(invalid_msg("ID bước workflow bị trùng."));
        }
        if !matches!(step.kind.as_str(), "agent" | "approval" | "test" | "exportPatch") {
            return Err(invalid_msg("Loại bước workflow không được hỗ trợ ở v1."));
        }
        if step.kind == "agent" && !step.role.as_deref().is_some_and(valid_slug) {
            return Err(invalid_msg("Bước agent cần role hợp lệ."));
        }
        if step.kind == "approval"
            && !matches!(step.action.as_deref(), Some("edit_workspace" | "export_patch"))
        {
            return Err(invalid_msg("Cổng duyệt chỉ hỗ trợ edit_workspace hoặc export_patch."));
        }
        if step.kind == "test" && !step.preset_id.as_deref().is_some_and(valid_slug) {
            return Err(invalid_msg("Bước test cần presetId hợp lệ."));
        }
        if step.kind == "exportPatch" {
            if idx == 0
                || spec.steps[idx - 1].kind != "approval"
                || spec.steps[idx - 1].action.as_deref() != Some("export_patch")
            {
                return Err(invalid_msg(
                    "Bước exportPatch bắt buộc đứng ngay sau cổng duyệt export_patch.",
                ));
            }
        }
        idx_by_id.insert(step.id.clone(), idx);
    }

    // Validate retry targets strictly point backwards to an existing agent step.
    for (idx, step) in spec.steps.iter().enumerate() {
        for target in [step.on_fail.as_deref(), step.on_reject.as_deref()]
            .into_iter()
            .flatten()
        {
            let Some(&target_idx) = idx_by_id.get(target) else {
                return Err(invalid_msg("Đích thử lại không tồn tại trong workflow."));
            };
            if target_idx >= idx || spec.steps[target_idx].kind != "agent" {
                return Err(invalid_msg(
                    "Đích thử lại phải quay về bước agent đứng trước (tránh vòng lặp).",
                ));
            }
        }
    }

    Ok(())
}

pub fn validate_bundle(
    team_id: &str,
    team_version: i64,
    team: &TeamSpec,
    agents: &BTreeMap<(String, i64), AgentSpec>,
    workflow_id: &str,
    workflow_version: i64,
    workflow: &WorkflowSpec,
) -> Result<ResolvedManifest, AppError> {
    validate_team_spec(team)?;
    validate_workflow_spec(workflow)?;

    let member_by_role: BTreeMap<&str, &TeamMemberSpec> = team
        .members
        .iter()
        .map(|m| (m.role.as_str(), m))
        .collect();

    let mut roles = Vec::new();
    let mut role_access = BTreeMap::new();
    for m in &team.members {
        let Some(agent) = agents.get(&(m.agent_id.clone(), m.agent_version)) else {
            return Err(invalid_msg("Thiếu phiên bản Agent đã xuất bản trong Team."));
        };
        validate_agent_spec(agent)?;
        let effective = min_access(&m.max_access, &agent.max_access)
            .ok_or_else(|| invalid_msg("Quyền hiệu lực không hợp lệ."))?;
        role_access.insert(m.role.as_str(), effective);
        roles.push(ResolvedRole {
            role: m.role.clone(),
            agent_id: m.agent_id.clone(),
            agent_version: m.agent_version,
            cli: agent.cli.clone(),
            model: agent.model.as_deref().map(|s| s.trim().to_string()),
            effective_access: effective.to_string(),
            prompt_summary: agent.prompt_summary.clone(),
            skills: agent.skills.clone(),
            allowed_areas: agent.allowed_areas.clone(),
        });
    }

    let mut edit_approval_seen = false;
    let mut write_step_idx: Option<usize> = None;
    let mut write_agent_id: Option<&str> = None;
    let mut test_after_write = false;
    let mut export_approval_after_write = false;
    let mut test_presets = BTreeSet::new();

    for (idx, step) in workflow.steps.iter().enumerate() {
        match step.kind.as_str() {
            "approval" => {
                if step.action.as_deref() == Some("edit_workspace") {
                    edit_approval_seen = true;
                } else if step.action.as_deref() == Some("export_patch") && write_step_idx.is_some()
                {
                    export_approval_after_write = true;
                }
            }
            "agent" => {
                let role = step.role.as_deref().unwrap_or("");
                let Some(member) = member_by_role.get(role) else {
                    return Err(invalid_msg("Team thiếu thành viên đảm nhiệm bước trong workflow."));
                };
                let eff = role_access.get(role).copied().unwrap_or("none");
                if eff == "workspace-write" {
                    if !edit_approval_seen {
                        return Err(invalid_msg(
                            "Bước ghi workspace bắt buộc đứng sau cổng duyệt edit_workspace.",
                        ));
                    }
                    if write_step_idx.is_some() {
                        return Err(invalid_msg(
                            "V1 chỉ cho phép một bước ghi workspace trong mỗi workflow.",
                        ));
                    }
                    write_step_idx = Some(idx);
                    write_agent_id = Some(member.agent_id.as_str());
                } else if let Some(w_idx) = write_step_idx {
                    if idx > w_idx && step.out.as_deref() == Some("verdict") {
                        if write_agent_id == Some(member.agent_id.as_str()) {
                            return Err(invalid_msg(
                                "Reviewer độc lập không được trùng Agent với Developer.",
                            ));
                        }
                    }
                }
            }
            "test" => {
                if let Some(pid) = step.preset_id.as_deref() {
                    test_presets.insert(pid.to_string());
                }
                if write_step_idx.is_some() {
                    test_after_write = true;
                }
            }
            "exportPatch" => {
                if write_step_idx.is_some() && !test_after_write {
                    return Err(invalid_msg(
                        "Bắt buộc có bước test sau khi sửa trước khi xuất patch.",
                    ));
                }
            }
            _ => {}
        }
    }

    if write_step_idx.is_some() && (!test_after_write || !export_approval_after_write) {
        return Err(invalid_msg(
            "Workflow có bước ghi bắt buộc kèm bước test và cổng duyệt export_patch.",
        ));
    }

    Ok(ResolvedManifest {
        team_id: team_id.to_string(),
        team_version,
        workflow_id: workflow_id.to_string(),
        workflow_version,
        description: workflow.description.clone(),
        max_reworks: workflow.max_reworks,
        max_active_minutes: workflow.max_active_minutes,
        roles,
        steps: workflow.steps.clone(),
        test_presets: test_presets.into_iter().collect(),
        has_write_step: write_step_idx.is_some(),
        workspace_mode: default_workspace_mode(),
        source_note_id: None,
    })
}
