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

mod validation;
pub use validation::*;


mod builtins;
pub use builtins::*;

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
