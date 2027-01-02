use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use worker::{D1Database, Env, Request};

use super::{conflict_msg, invalid_msg, missing, notify, valid_slug, Reply};
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, json_response, now_ms, read_json_body};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentSpec {
    pub cli: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub max_access: String,
    #[serde(default)]
    pub prompt_summary: String,
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub allowed_areas: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TeamMemberSpec {
    pub role: String,
    pub agent_id: String,
    pub agent_version: i64,
    pub max_access: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TeamSpec {
    pub lead: String,
    pub members: Vec<TeamMemberSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowStepSpec {
    pub id: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub out: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_fail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_reject: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instruction: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub max_reworks: i64,
    pub max_active_minutes: i64,
    pub steps: Vec<WorkflowStepSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedRole {
    pub role: String,
    pub agent_id: String,
    pub agent_version: i64,
    pub cli: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub effective_access: String,
    #[serde(default)]
    pub prompt_summary: String,
    pub skills: Vec<String>,
    pub allowed_areas: Vec<String>,
}

fn default_workspace_mode() -> String {
    "isolated-clone".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedManifest {
    pub team_id: String,
    pub team_version: i64,
    pub workflow_id: String,
    pub workflow_version: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub max_reworks: i64,
    pub max_active_minutes: i64,
    pub roles: Vec<ResolvedRole>,
    pub steps: Vec<WorkflowStepSpec>,
    pub test_presets: Vec<String>,
    pub has_write_step: bool,
    #[serde(default = "default_workspace_mode")]
    pub workspace_mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_note_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionView {
    pub kind: String,
    pub id: String,
    pub version: i64,
    pub name: String,
    pub state: String,
    pub built_in: bool,
    pub spec: Value,
    pub updated_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveDefinitionBody {
    kind: String,
    id: String,
    #[serde(default)]
    version: Option<i64>,
    name: String,
    spec: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PublishDefinitionBody {
    kind: String,
    id: String,
    version: i64,
}

#[derive(Deserialize)]
struct DefinitionRow {
    kind: String,
    def_id: String,
    version: i64,
    name: String,
    state: String,
    spec_json: String,
    updated_at: i64,
}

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

pub fn builtin_definitions() -> Vec<DefinitionView> {
    let items = vec![
        DefinitionView {
            kind: "agent".into(),
            id: "analyst".into(),
            version: 1,
            name: "Analyst".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "sim",
                "maxAccess": "read",
                "promptSummary": "Phân tích yêu cầu, lập kế hoạch phạm vi hẹp và xác định tiêu chí kiểm thử.",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "java-dev".into(),
            version: 1,
            name: "Java Developer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "sim",
                "maxAccess": "workspace-write",
                "promptSummary": "Thực hiện sửa đổi tối giản trong phạm vi đã duyệt và giữ nguyên quy ước repo.",
                "skills": ["karpathy-guidelines", "java-springboot"],
                "allowedAreas": ["src"]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "code-review".into(),
            version: 1,
            name: "Code Reviewer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "sim",
                "maxAccess": "read",
                "promptSummary": "Kiểm tra độc lập diff, bảo mật và bằng chứng test trước khi xuất patch.",
                "skills": ["security-review"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "codex-planner".into(),
            version: 1,
            name: "Codex Planner".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "codex",
                "maxAccess": "read",
                "promptSummary": "Phân tích repo cục bộ bằng Codex CLI (chỉ đọc) và lập kế hoạch thay đổi.",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "codex-dev".into(),
            version: 1,
            name: "Codex Developer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "codex",
                "maxAccess": "workspace-write",
                "promptSummary": "Thực hiện thay đổi bằng Codex CLI trong bản clone cách ly sau khi được duyệt A1.",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": ["src"]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "claude-reviewer".into(),
            version: 1,
            name: "Claude Reviewer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "claude",
                "maxAccess": "read",
                "promptSummary": "Đánh giá diff và rủi ro bảo mật độc lập bằng Claude CLI (chỉ đọc).",
                "skills": ["security-review"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "gemini-analyst".into(),
            version: 1,
            name: "Gemini Analyst".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "gemini",
                "maxAccess": "read",
                "promptSummary": "Phân tích kiến trúc và tiêu chí nghiệm thu bằng Gemini CLI (chỉ đọc).",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "team".into(),
            id: "analysis-only".into(),
            version: 1,
            name: "Chỉ phân tích".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "lead": "planner",
                "members": [
                    { "role": "planner", "agentId": "analyst", "agentVersion": 1, "maxAccess": "read" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "team".into(),
            id: "java-review".into(),
            version: 1,
            name: "Java Review".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "lead": "planner",
                "members": [
                    { "role": "planner", "agentId": "analyst", "agentVersion": 1, "maxAccess": "read" },
                    { "role": "developer", "agentId": "java-dev", "agentVersion": 1, "maxAccess": "workspace-write" },
                    { "role": "reviewer", "agentId": "code-review", "agentVersion": 1, "maxAccess": "read" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "analyze-only".into(),
            version: 1,
            name: "Phân tích & Lập kế hoạch".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Đọc repo, khoanh vùng file liên quan, đề xuất phương án tối giản và tiêu chí kiểm thử. Không sửa code.",
                "maxReworks": 0,
                "maxActiveMinutes": 30,
                "steps": [
                    {
                        "id": "plan",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Đọc mã nguồn liên quan, xác định phạm vi file tối thiểu, liệt kê rủi ro và tiêu chí kiểm thử. Tuyệt đối không sửa file."
                    }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "code-review-audit".into(),
            version: 1,
            name: "Rà soát Code & Diff (chỉ đọc)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Kiểm tra độc lập lỗi logic, edge-case, hiệu năng và quy ước trên repo hoặc thay đổi hiện tại. Chỉ đọc.",
                "maxReworks": 0,
                "maxActiveMinutes": 20,
                "steps": [
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "planner",
                        "out": "verdict",
                        "instruction": "Rà soát lỗi logic, edge-case, regression và tính dễ bảo trì trên mã nguồn/diff hiện tại. Xuất JSON {verdict, summary}."
                    }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "security-audit".into(),
            version: 1,
            name: "Kiểm toán Bảo mật (OWASP)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Quét bề mặt tấn công, phân quyền, xác thực, injection, rò rỉ secret và trust boundary. Chỉ đọc.",
                "maxReworks": 0,
                "maxActiveMinutes": 30,
                "steps": [
                    {
                        "id": "surface",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Lập bản đồ đầu vào (API/auth/DB/file/CLI) và xác định các điểm nhạy cảm cần kiểm toán bảo mật."
                    },
                    {
                        "id": "audit",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "instruction": "Kiểm tra độc lập OWASP: auth/RBAC, injection, path traversal, rò rỉ secret, race condition. Xuất JSON {verdict, summary}."
                    }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "feature".into(),
            version: 1,
            name: "Tính năng chuẩn (Spec-Driven)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Phân tích spec tối giản → duyệt A1 → triển khai gọn → chạy test → review độc lập → chốt A2.",
                "maxReworks": 2,
                "maxActiveMinutes": 60,
                "steps": [
                    {
                        "id": "plan",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Lập kế hoạch spec tối giản: file cần sửa, thay đổi hợp đồng (nếu có), và kế hoạch kiểm thử rõ ràng."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "edit",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Triển khai đúng theo kế hoạch đã duyệt, giữ diff nhỏ gọn, tái sử dụng helper sẵn có và không đụng ngoài phạm vi."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "edit" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "edit",
                        "instruction": "Đối chiếu diff với mục tiêu, bằng chứng test, quy ước và bảo mật. Chỉ pass khi không còn lỗi nghiêm trọng."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "bugfix".into(),
            version: 1,
            name: "Sửa lỗi gốc (Root-Cause Bugfix)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Truy nguyên nhân gốc trước → duyệt A1 → vá tối thiểu + regression test → review độc lập → chốt A2.",
                "maxReworks": 2,
                "maxActiveMinutes": 30,
                "steps": [
                    {
                        "id": "diagnose",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Truy nguyên nhân gốc (root cause), cách tái hiện lỗi và đề xuất bản vá tối thiểu kèm regression test."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "fix",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Vá đúng nguyên nhân gốc với thay đổi nhỏ nhất và bổ sung regression test ngăn lỗi tái diễn."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "fix" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "fix",
                        "instruction": "Xác nhận bản vá xử lý đúng nguyên nhân gốc, có regression test và không tạo tác dụng phụ."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "tdd-feature".into(),
            version: 1,
            name: "Phát triển hướng Test (TDD)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Lập kịch bản Red-Green-Refactor → duyệt A1 → viết test trước rồi cài đặt vừa đủ để pass → review → chốt A2.",
                "maxReworks": 2,
                "maxActiveMinutes": 60,
                "steps": [
                    {
                        "id": "test-spec",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Liệt kê các kịch bản test (happy path, edge-case, lỗi) theo chu trình Red-Green-Refactor trước khi code."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "tdd-impl",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Viết/cập nhật test thất bại trước (Red), sau đó viết mã tối thiểu để pass (Green) và dọn gọn (Refactor)."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "tdd-impl" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "tdd-impl",
                        "instruction": "Kiểm tra test phủ đủ edge-case, assert thực chất (không mock rỗng) và mã cài đặt tối giản."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "refactor-safe".into(),
            version: 1,
            name: "Tái cấu trúc an toàn (Refactor)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Lập bản đồ phụ thuộc trước khi tách/dọn code → duyệt A1 → tái cấu trúc giữ nguyên hành vi → test & review → chốt A2.",
                "maxReworks": 1,
                "maxActiveMinutes": 45,
                "steps": [
                    {
                        "id": "impact-map",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Lập bản đồ phụ thuộc và các caller bị ảnh hưởng. Xác định các bước refactor từng phần giữ nguyên hành vi."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "refactor",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Tái cấu trúc sạch, xóa trùng lặp/dead code, tuyệt đối không đổi hành vi hay hợp đồng API công khai."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "refactor" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "refactor",
                        "instruction": "Đảm bảo diff thuần refactor, không thay đổi hành vi ngoài ý muốn và test xanh."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
    ];
    items
}

pub(crate) async fn load_all_definitions(
    db: &D1Database,
    uid: &str,
) -> Result<Vec<DefinitionView>, AppError> {
    let mut out = builtin_definitions();
    let Ok(bound) = db
        .prepare(
            "SELECT kind, def_id, version, name, state, spec_json, updated_at
             FROM aw_definitions
             WHERE owner=?
             ORDER BY updated_at DESC",
        )
        .bind(&[d1_str(uid)])
    else {
        return Ok(out);
    };
    let Ok(res) = bound.all().await else {
        return Ok(out);
    };
    let rows: Vec<DefinitionRow> = res.results().unwrap_or_default();
    for r in rows {
        let spec: Value = serde_json::from_str(&r.spec_json).unwrap_or(Value::Null);
        out.push(DefinitionView {
            kind: r.kind,
            id: r.def_id,
            version: r.version,
            name: r.name,
            state: r.state,
            built_in: false,
            spec,
            updated_at: r.updated_at,
        });
    }
    Ok(out)
}

pub(crate) async fn find_published_definition(
    db: &D1Database,
    uid: &str,
    kind: &str,
    def_id: &str,
    version: i64,
) -> Result<DefinitionView, AppError> {
    if let Some(b) = builtin_definitions()
        .into_iter()
        .find(|d| d.kind == kind && d.id == def_id && d.version == version)
    {
        return Ok(b);
    }
    let row = db
        .prepare(
            "SELECT kind, def_id, version, name, state, spec_json, updated_at
             FROM aw_definitions
             WHERE owner=? AND kind=? AND def_id=? AND version=? AND state='published'",
        )
        .bind(&[d1_str(uid), d1_str(kind), d1_str(def_id), d1_i64(version)])?
        .first::<DefinitionRow>(None)
        .await?
        .ok_or_else(missing)?;
    let spec: Value = serde_json::from_str(&row.spec_json)?;
    Ok(DefinitionView {
        kind: row.kind,
        id: row.def_id,
        version: row.version,
        name: row.name,
        state: row.state,
        built_in: false,
        spec,
        updated_at: row.updated_at,
    })
}

pub(crate) async fn resolve_run_manifest(
    db: &D1Database,
    uid: &str,
    team_id: &str,
    team_version: i64,
    workflow_id: &str,
    workflow_version: i64,
) -> Result<ResolvedManifest, AppError> {
    let team_def = find_published_definition(db, uid, "team", team_id, team_version).await?;
    let team_spec: TeamSpec = serde_json::from_value(team_def.spec)
        .map_err(|_| invalid_msg("Cấu hình Team không hợp lệ."))?;
    let wf_def =
        find_published_definition(db, uid, "workflow", workflow_id, workflow_version).await?;
    let wf_spec: WorkflowSpec = serde_json::from_value(wf_def.spec)
        .map_err(|_| invalid_msg("Cấu hình Workflow không hợp lệ."))?;

    let mut agents = BTreeMap::new();
    for m in &team_spec.members {
        let key = (m.agent_id.clone(), m.agent_version);
        if !agents.contains_key(&key) {
            let a_def =
                find_published_definition(db, uid, "agent", &m.agent_id, m.agent_version).await?;
            let a_spec: AgentSpec = serde_json::from_value(a_def.spec)
                .map_err(|_| invalid_msg("Cấu hình Agent không hợp lệ."))?;
            agents.insert(key, a_spec);
        }
    }

    validate_bundle(
        team_id,
        team_version,
        &team_spec,
        &agents,
        workflow_id,
        workflow_version,
        &wf_spec,
    )
}

fn validate_spec_by_kind(kind: &str, spec: &Value) -> Result<(), AppError> {
    match kind {
        "agent" => {
            let parsed: AgentSpec = serde_json::from_value(spec.clone())
                .map_err(|_| invalid_msg("Schema Agent không hợp lệ."))?;
            validate_agent_spec(&parsed)
        }
        "team" => {
            let parsed: TeamSpec = serde_json::from_value(spec.clone())
                .map_err(|_| invalid_msg("Schema Team không hợp lệ."))?;
            validate_team_spec(&parsed)
        }
        "workflow" => {
            let parsed: WorkflowSpec = serde_json::from_value(spec.clone())
                .map_err(|_| invalid_msg("Schema Workflow không hợp lệ."))?;
            validate_workflow_spec(&parsed)
        }
        _ => Err(invalid_msg("Loại cấu hình không hợp lệ.")),
    }
}

pub(crate) async fn save_definition(
    env: &Env,
    db: &D1Database,
    uid: &str,
    req: &mut Request,
) -> Reply {
    let body: SaveDefinitionBody = read_json_body(req).await?;
    let name = body.name.trim();
    if !matches!(body.kind.as_str(), "agent" | "team" | "workflow")
        || !valid_slug(&body.id)
        || name.is_empty()
        || name.chars().count() > 60
    {
        return Err(invalid_msg("Tên, loại hoặc mã định danh cấu hình không hợp lệ."));
    }
    validate_spec_by_kind(&body.kind, &body.spec)?;
    let spec_json = serde_json::to_string(&body.spec)?;
    if spec_json.len() > 16_384 {
        return Err(invalid_msg("Cấu hình vượt quá 16 KiB."));
    }
    let now = now_ms();

    let version = if let Some(v) = body.version {
        if v < 1 {
            return Err(invalid_msg("Phiên bản phải >= 1."));
        }
        let existing = db
            .prepare(
                "SELECT state FROM aw_definitions WHERE owner=? AND kind=? AND def_id=? AND version=?",
            )
            .bind(&[d1_str(uid), d1_str(&body.kind), d1_str(&body.id), d1_i64(v)])?
            .first::<Value>(None)
            .await?;
        if let Some(row) = existing {
            if row["state"].as_str() != Some("draft") {
                return Err(conflict_msg(
                    "Phiên bản đã xuất bản là bất biến. Hãy tạo phiên bản mới.",
                ));
            }
            db.prepare(
                "UPDATE aw_definitions SET name=?, spec_json=?, updated_at=?
                 WHERE owner=? AND kind=? AND def_id=? AND version=? AND state='draft'",
            )
            .bind(&[
                d1_str(name),
                d1_str(&spec_json),
                d1_i64(now),
                d1_str(uid),
                d1_str(&body.kind),
                d1_str(&body.id),
                d1_i64(v),
            ])?
            .run()
            .await?;
            notify(env, uid).await;
            return json_response(
                &json!({"kind": body.kind, "id": body.id, "version": v, "state": "draft"}),
                200,
            );
        }
        v
    } else {
        let max_db = db
            .prepare(
                "SELECT COALESCE(MAX(version), 0) AS v FROM aw_definitions WHERE owner=? AND kind=? AND def_id=?",
            )
            .bind(&[d1_str(uid), d1_str(&body.kind), d1_str(&body.id)])?
            .first::<Value>(None)
            .await?
            .and_then(|r| r["v"].as_i64())
            .unwrap_or(0);
        let max_builtin = builtin_definitions()
            .into_iter()
            .filter(|d| d.kind == body.kind && d.id == body.id)
            .map(|d| d.version)
            .max()
            .unwrap_or(0);
        max_db.max(max_builtin) + 1
    };

    db.prepare(
        "INSERT INTO aw_definitions(owner, kind, def_id, version, name, state, spec_json, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, 'draft', ?, ?, ?)",
    )
    .bind(&[
        d1_str(uid),
        d1_str(&body.kind),
        d1_str(&body.id),
        d1_i64(version),
        d1_str(name),
        d1_str(&spec_json),
        d1_i64(now),
        d1_i64(now),
    ])?
    .run()
    .await?;
    notify(env, uid).await;
    json_response(
        &json!({"kind": body.kind, "id": body.id, "version": version, "state": "draft"}),
        201,
    )
}

pub(crate) async fn publish_definition(
    env: &Env,
    db: &D1Database,
    uid: &str,
    req: &mut Request,
) -> Reply {
    let body: PublishDefinitionBody = read_json_body(req).await?;
    if !matches!(body.kind.as_str(), "agent" | "team" | "workflow")
        || !valid_slug(&body.id)
        || body.version < 1
    {
        return Err(invalid_msg("Tham số xuất bản không hợp lệ."));
    }
    let row = db
        .prepare(
            "SELECT kind, def_id, version, name, state, spec_json, updated_at
             FROM aw_definitions
             WHERE owner=? AND kind=? AND def_id=? AND version=?",
        )
        .bind(&[
            d1_str(uid),
            d1_str(&body.kind),
            d1_str(&body.id),
            d1_i64(body.version),
        ])?
        .first::<DefinitionRow>(None)
        .await?
        .ok_or_else(missing)?;
    if row.state == "published" {
        return json_response(
            &json!({"kind": row.kind, "id": row.def_id, "version": row.version, "state": "published"}),
            200,
        );
    }
    let spec: Value = serde_json::from_str(&row.spec_json)?;
    validate_spec_by_kind(&row.kind, &spec)?;
    if row.kind == "team" {
        let team: TeamSpec = serde_json::from_value(spec)?;
        for m in &team.members {
            let _ = find_published_definition(db, uid, "agent", &m.agent_id, m.agent_version)
                .await
                .map_err(|_| {
                    invalid_msg("Team tham chiếu phiên bản Agent chưa được xuất bản.")
                })?;
        }
    }
    let now = now_ms();
    db.prepare(
        "UPDATE aw_definitions SET state='published', updated_at=?
         WHERE owner=? AND kind=? AND def_id=? AND version=? AND state='draft'
         RETURNING version",
    )
    .bind(&[
        d1_i64(now),
        d1_str(uid),
        d1_str(&body.kind),
        d1_str(&body.id),
        d1_i64(body.version),
    ])?
    .first::<Value>(None)
    .await?
    .ok_or_else(|| conflict_msg("Không thể xuất bản cấu hình đã thay đổi."))?;
    notify(env, uid).await;
    json_response(
        &json!({"kind": body.kind, "id": body.id, "version": body.version, "state": "published"}),
        200,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_agents() -> BTreeMap<(String, i64), AgentSpec> {
        let mut m = BTreeMap::new();
        m.insert(
            ("analyst".into(), 1),
            AgentSpec {
                cli: "sim".into(),
                model: None,
                max_access: "read".into(),
                prompt_summary: "plan".into(),
                skills: vec!["karpathy-guidelines".into()],
                allowed_areas: vec![],
            },
        );
        m.insert(
            ("dev".into(), 1),
            AgentSpec {
                cli: "codex".into(),
                model: Some("gpt-5-codex".into()),
                max_access: "workspace-write".into(),
                prompt_summary: "code".into(),
                skills: vec!["java-springboot".into()],
                allowed_areas: vec!["src".into()],
            },
        );
        m.insert(
            ("rev".into(), 1),
            AgentSpec {
                cli: "claude".into(),
                model: Some("sonnet".into()),
                max_access: "read".into(),
                prompt_summary: "review".into(),
                skills: vec!["security-review".into()],
                allowed_areas: vec![],
            },
        );
        m
    }

    fn feature_wf() -> WorkflowSpec {
        serde_json::from_value(json!({
            "maxReworks": 2,
            "maxActiveMinutes": 60,
            "steps": [
                { "id": "plan", "kind": "agent", "role": "planner", "out": "plan" },
                { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                { "id": "edit", "kind": "agent", "role": "developer", "out": "candidate" },
                { "id": "test", "kind": "test", "presetId": "unit", "onFail": "edit" },
                { "id": "review", "kind": "agent", "role": "reviewer", "out": "verdict", "onReject": "edit" },
                { "id": "accept", "kind": "approval", "action": "export_patch" },
                { "id": "export", "kind": "exportPatch" }
            ]
        }))
        .expect("valid fixture")
    }

    fn java_team() -> TeamSpec {
        TeamSpec {
            lead: "planner".into(),
            members: vec![
                TeamMemberSpec { role: "planner".into(), agent_id: "analyst".into(), agent_version: 1, max_access: "read".into() },
                TeamMemberSpec { role: "developer".into(), agent_id: "dev".into(), agent_version: 1, max_access: "workspace-write".into() },
                TeamMemberSpec { role: "reviewer".into(), agent_id: "rev".into(), agent_version: 1, max_access: "read".into() },
            ],
        }
    }

    #[test]
    fn test_validate_bundle_accepts_guarded_feature() {
        let m = validate_bundle("java-review", 1, &java_team(), &sample_agents(), "feature", 1, &feature_wf())
            .expect("valid bundle");
        assert!(m.has_write_step);
        assert_eq!(m.test_presets, vec!["unit".to_string()]);
    }

    #[test]
    fn test_validate_bundle_rejects_writer_before_approval() {
        let mut wf = feature_wf();
        wf.steps.remove(1);
        assert!(validate_bundle("t", 1, &java_team(), &sample_agents(), "f", 1, &wf).is_err());
    }

    #[test]
    fn test_validate_bundle_rejects_self_review() {
        let mut team = java_team();
        team.members[2].agent_id = "dev".into();
        assert!(validate_bundle("t", 1, &team, &sample_agents(), "f", 1, &feature_wf()).is_err());
    }

    #[test]
    fn test_validate_bundle_rejects_excessive_reworks() {
        let mut wf = feature_wf();
        wf.max_reworks = 3;
        assert!(validate_bundle("t", 1, &java_team(), &sample_agents(), "f", 1, &wf).is_err());
    }

    #[test]
    fn test_validate_bundle_rejects_export_without_approval() {
        let mut wf = feature_wf();
        wf.steps.remove(5);
        assert!(validate_bundle("t", 1, &java_team(), &sample_agents(), "f", 1, &wf).is_err());
    }

    #[test]
    fn test_validate_agent_rejects_traversal_and_unknown_field() {
        assert!(serde_json::from_value::<AgentSpec>(json!({
            "cli": "codex", "maxAccess": "read", "command": "rm -rf /"
        })).is_err());
        let bad = AgentSpec {
            cli: "codex".into(),
            model: None,
            max_access: "workspace-write".into(),
            prompt_summary: "".into(),
            skills: vec![],
            allowed_areas: vec!["../secret".into()],
        };
        assert!(validate_agent_spec(&bad).is_err());
    }

    #[test]
    fn test_validate_agent_accepts_custom_cli_and_model() {
        let custom = AgentSpec {
            cli: "my-custom-cli".into(),
            model: Some("claude-sonnet-4".into()),
            max_access: "read".into(),
            prompt_summary: "custom".into(),
            skills: vec![],
            allowed_areas: vec![],
        };
        assert!(validate_agent_spec(&custom).is_ok());
        let bad_cli = AgentSpec {
            cli: "Bad/CLI".into(),
            ..custom.clone()
        };
        assert!(validate_agent_spec(&bad_cli).is_err());
        let bad_model = AgentSpec {
            model: Some("openai/gpt-5".into()),
            ..custom.clone()
        };
        assert!(validate_agent_spec(&bad_model).is_err());
        let space_model = AgentSpec {
            model: Some("gpt 5".into()),
            ..custom
        };
        assert!(validate_agent_spec(&space_model).is_err());
    }

    #[test]
    fn test_resolved_role_includes_cli_model_and_prompt_summary() {
        let m = validate_bundle("java-review", 1, &java_team(), &sample_agents(), "feature", 1, &feature_wf())
            .expect("valid bundle");
        assert_eq!(m.roles[0].cli, "sim");
        assert_eq!(m.roles[0].prompt_summary, "plan");
        assert_eq!(m.roles[1].cli, "codex");
        assert_eq!(m.roles[1].model.as_deref(), Some("gpt-5-codex"));
        assert_eq!(m.roles[1].prompt_summary, "code");
        assert_eq!(m.roles[2].cli, "claude");
        assert_eq!(m.roles[2].model.as_deref(), Some("sonnet"));
        assert_eq!(m.roles[2].prompt_summary, "review");
    }

    #[test]
    fn test_all_builtin_workflows_valid_and_compatible() {
        let defs = builtin_definitions();
        let mut agents = BTreeMap::new();
        for d in defs.iter().filter(|d| d.kind == "agent") {
            let spec: AgentSpec = serde_json::from_value(d.spec.clone()).expect("valid builtin agent");
            validate_agent_spec(&spec).expect("agent passes validation");
            agents.insert((d.id.clone(), d.version), spec);
        }
        let java_def = defs.iter().find(|d| d.kind == "team" && d.id == "java-review").expect("java-review");
        let java_spec: TeamSpec = serde_json::from_value(java_def.spec.clone()).expect("valid java team");
        let analysis_def = defs.iter().find(|d| d.kind == "team" && d.id == "analysis-only").expect("analysis-only");
        let analysis_spec: TeamSpec = serde_json::from_value(analysis_def.spec.clone()).expect("valid analysis team");

        let workflows: Vec<&DefinitionView> = defs.iter().filter(|d| d.kind == "workflow").collect();
        assert_eq!(workflows.len(), 7);
        for wf_def in workflows {
            let wf_spec: WorkflowSpec = serde_json::from_value(wf_def.spec.clone()).expect("valid builtin wf");
            validate_workflow_spec(&wf_spec).expect("wf passes validation");
            assert!(wf_spec.description.as_deref().is_some_and(|d| !d.is_empty()));
            let manifest = validate_bundle("java-review", 1, &java_spec, &agents, &wf_def.id, wf_def.version, &wf_spec)
                .expect("compatible with java-review");
            assert!(manifest.description.is_some());
            if matches!(wf_def.id.as_str(), "analyze-only" | "code-review-audit") {
                validate_bundle("analysis-only", 1, &analysis_spec, &agents, &wf_def.id, wf_def.version, &wf_spec)
                    .expect("compatible with analysis-only");
            }
        }
    }

    #[test]
    fn test_workflow_instruction_length_and_control_guard() {
        let mut wf = feature_wf();
        wf.description = Some("a".repeat(241));
        assert!(validate_workflow_spec(&wf).is_err());
        wf.description = Some("ok".into());
        wf.steps[0].instruction = Some("x".repeat(241));
        assert!(validate_workflow_spec(&wf).is_err());
        wf.steps[0].instruction = Some("bad\x07char".into());
        assert!(validate_workflow_spec(&wf).is_err());
        wf.steps[0].instruction = Some("Hướng dẫn bước hợp lệ.".into());
        assert!(validate_workflow_spec(&wf).is_ok());
    }
}
