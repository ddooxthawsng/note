use std::cell::RefCell;
use std::collections::{BTreeMap, HashSet};

use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use worker::{D1Database, Env, Headers, Method, Request, RequestInit};

use crate::crypto::{constant_time_eq_hex, decrypt_secret, sha256_hex};
use crate::domain::{
    apply_permissions_map, require_feature_permission, resolve_access_role, safe_json_parse,
    AccessRole, AuthUser, FeaturePermission, UserPermissions,
};
use crate::error::AppError;
use crate::http::{d1_bool, d1_i64, d1_opt_str, d1_str, make_weak_etag, now_ms};
use crate::notes::can_access_build_note_without_notes_perm;

pub const SHARED_ENV_CACHE_TTL_MS: i64 = 60_000;
pub const PROFILE_LAST_SEEN_THROTTLE_MS: i64 = 300_000;

pub fn should_update_profile_last_seen(last_seen_at: Option<i64>, now_ms: i64) -> bool {
    last_seen_at
        .map(|ts| now_ms.saturating_sub(ts) >= PROFILE_LAST_SEEN_THROTTLE_MS)
        .unwrap_or(true)
}
pub const MAX_BUILD_HUB_FANOUT: usize = 40;
pub const MAX_K8S_UPLOAD_BYTES: usize = 512 * 1024;
pub const MAX_SHELL_COMMAND_BYTES: usize = 16 * 1024;
pub const MAX_SHELL_META_BYTES: usize = 8 * 1024;
pub const MAX_TOKEN_PRESET_CONFIG_BYTES: usize = 8 * 1024;
pub const MAX_TOKEN_PRESET_SECRET_BYTES: usize = 4 * 1024;
pub const MAX_HISTORY_ENTRIES: usize = 10;
pub const MAX_HISTORY_SNIPPET_BYTES: usize = 4096;

#[derive(Clone)]
pub(super) struct CachedSharedEnv {
    pub(super) items: Vec<SharedEnvDto>,
    pub(super) exp: i64,
}

thread_local! {
    static SHARED_ENV_CACHE: RefCell<Option<CachedSharedEnv>> = const { RefCell::new(None) };
}

pub fn invalidate_shared_env_cache() {
    SHARED_ENV_CACHE.with(|c| {
        *c.borrow_mut() = None;
    });
}

pub(super) fn get_cached_shared_env_at(now: i64) -> Option<Vec<SharedEnvDto>> {
    SHARED_ENV_CACHE.with(|c| {
        let mut slot = c.borrow_mut();
        if let Some(entry) = slot.as_ref() {
            if entry.exp > now {
                return Some(entry.items.clone());
            }
            *slot = None;
        }
        None
    })
}

pub(super) fn set_cached_shared_env_at(items: Vec<SharedEnvDto>, now: i64) {
    SHARED_ENV_CACHE.with(|c| {
        *c.borrow_mut() = Some(CachedSharedEnv {
            items,
            exp: now + SHARED_ENV_CACHE_TTL_MS,
        });
    });
}

pub(super) fn get_k8s_enc_secret(env: &Env) -> Result<String, AppError> {
    let raw = env
        .secret("BUILD_K8S_ENC_KEY")
        .or_else(|_| env.var("BUILD_K8S_ENC_KEY"))
        .or_else(|_| env.secret("JWT_SECRET"))
        .or_else(|_| env.var("JWT_SECRET"))
        .map(|s| s.to_string())
        .unwrap_or_default();
    let trimmed = raw.trim().to_string();
    if trimmed.is_empty() {
        return Err(AppError::Internal(
            "Server misconfiguration: encryption secret is not set".to_string(),
        ));
    }
    Ok(trimmed)
}

pub const FORBIDDEN_ENV_KEYS: &[&str] = &[
    "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH",
    "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "BASH_ENV", "ENV", "PROMPT_COMMAND",
    "IFS", "PATH", "PATHEXT", "COMSPEC", "SHELL", "PYTHONPATH", "RUBYOPT",
    "PERL5OPT", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "MAVEN_OPTS", "GRADLE_OPTS",
    "GIT_SSH_COMMAND", "GIT_ASKPASS", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY",
    "NO_PROXY", "KUBECONFIG", "DOCKER_HOST",
];

pub fn is_forbidden_env_key(key: &str) -> bool {
    let upper = key.trim().to_ascii_uppercase();
    FORBIDDEN_ENV_KEYS.iter().any(|k| *k == upper)
}

#[derive(Deserialize)]
pub(super) struct K8sEncOnlyRow {
    pub(super) kubeconfig_enc: String,
}

pub fn is_valid_env_key(key: &str) -> bool {
    let trimmed = key.trim();
    if trimmed.is_empty() || trimmed.len() > 80 {
        return false;
    }
    let mut chars = trimmed.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_uppercase() || first == '_') {
        return false;
    }
    chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

pub fn clamp_max_concurrent_runs(val: Option<i64>) -> i64 {
    match val {
        Some(n) => n.clamp(1, 8),
        None => 2,
    }
}

pub fn validate_shared_env_update(
    existing_is_secret: bool,
    requested_is_secret: bool,
    is_admin: bool,
) -> Result<(), AppError> {
    if existing_is_secret && !requested_is_secret && !is_admin {
        return Err(AppError::Forbidden(
            "Chỉ Admin mới có quyền tắt trạng thái bảo mật (secret) của biến dùng chung.".to_string(),
        ));
    }
    Ok(())
}

/// Strictly reads `Authorization: Bearer tnm_...` header ONLY (rejects query-string tokens).
pub fn extract_machine_token_header_only(req: &Request) -> Option<String> {
    let auth = req.headers().get("Authorization").ok().flatten()?;
    let rest = auth.strip_prefix("Bearer ")?.trim();
    if rest.starts_with("tnm_") && rest.len() >= 20 {
        Some(rest.to_string())
    } else {
        None
    }
}

pub fn mask_and_trim_history_snippet(raw: &str, secrets: &[String]) -> String {
    let mut out = raw.to_string();
    for secret in secrets {
        if secret.len() >= 3 {
            out = out.replace(secret, "••••••");
        }
    }
    if out.len() <= MAX_HISTORY_SNIPPET_BYTES {
        return out;
    }
    let mut end = MAX_HISTORY_SNIPPET_BYTES;
    while end > 0 && !out.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &out[..end])
}

pub(super) fn generate_machine_token() -> Result<String, AppError> {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).map_err(|e| AppError::Internal(format!("RNG failure: {e}")))?;
    Ok(format!("tnm_{}", hex::encode(buf)))
}

pub(super) fn build_versions_etag_seed(note_id: &str, updated_at: i64) -> String {
    format!("bv|{note_id}|{updated_at}")
}

pub(super) fn user_display_name(user: &AuthUser) -> String {
    user.display_name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            user.email
                .split('@')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or("User")
                .to_string()
        })
}

// ============================================================================
// D1 Rows & DTOs (all nullable columns are Option<T> + #[serde(default)])
// ============================================================================

#[derive(Debug, Clone, Deserialize)]
pub(super) struct BuildProfileRow {
    pub(super) id: String,
    pub(super) user_id: String,
    pub(super) name: String,
    #[serde(default)]
    pub(super) agent_url: Option<String>,
    #[serde(default)]
    pub(super) shell: Option<String>,
    #[serde(default)]
    pub(super) buildkit_plain: Option<i64>,
    #[serde(default)]
    pub(super) max_concurrent_runs: Option<i64>,
    #[serde(default)]
    pub(super) auto_deploy_k8s: Option<i64>,
    #[serde(default)]
    pub(super) default_template_id: Option<String>,
    #[serde(default)]
    pub(super) hostname: Option<String>,
    #[serde(default)]
    pub(super) platform: Option<String>,
    #[serde(default)]
    pub(super) machine_token_hash: Option<String>,
    #[serde(default)]
    pub(super) config_bindings_json: Option<String>,
    #[serde(default)]
    pub(super) ui_prefs_json: Option<String>,
    #[serde(default)]
    pub(super) is_default: Option<i64>,
    #[serde(default)]
    pub(super) last_seen_at: Option<i64>,
    #[serde(default)]
    pub(super) created_at: Option<i64>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BuildProfileDto {
    pub(super) id: String,
    pub(super) user_id: String,
    pub(super) name: String,
    pub(super) agent_url: String,
    pub(super) shell: String,
    pub(super) buildkit_plain: bool,
    pub(super) max_concurrent_runs: i64,
    pub(super) auto_deploy_k8s: bool,
    pub(super) default_template_id: Option<String>,
    pub(super) hostname: Option<String>,
    pub(super) platform: Option<String>,
    pub(super) has_machine_token: bool,
    pub(super) config_bindings: Value,
    pub(super) ui_prefs: Value,
    pub(super) is_default: bool,
    pub(super) last_seen_at: Option<i64>,
    pub(super) created_at: i64,
    pub(super) updated_at: i64,
}

pub(super) fn map_profile_row(row: BuildProfileRow) -> BuildProfileDto {
    let has_token = row
        .machine_token_hash
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    BuildProfileDto {
        id: row.id,
        user_id: row.user_id,
        name: row.name,
        agent_url: row
            .agent_url
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:17420".to_string()),
        shell: row
            .shell
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "auto".to_string()),
        buildkit_plain: row.buildkit_plain.unwrap_or(1) != 0,
        max_concurrent_runs: clamp_max_concurrent_runs(row.max_concurrent_runs),
        auto_deploy_k8s: row.auto_deploy_k8s.unwrap_or(0) != 0,
        default_template_id: row.default_template_id,
        hostname: row.hostname,
        platform: row.platform,
        has_machine_token: has_token,
        config_bindings: safe_json_parse(row.config_bindings_json.as_deref(), Value::Object(Map::new())),
        ui_prefs: safe_json_parse(row.ui_prefs_json.as_deref(), Value::Object(Map::new())),
        is_default: row.is_default.unwrap_or(0) != 0,
        last_seen_at: row.last_seen_at,
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct SharedEnvRow {
    pub(super) env_key: String,
    #[serde(default)]
    pub(super) env_value: Option<String>,
    #[serde(default)]
    pub(super) is_secret: Option<i64>,
    #[serde(default)]
    pub(super) description: Option<String>,
    #[serde(default)]
    pub(super) updated_by: Option<String>,
    #[serde(default)]
    pub(super) created_at: Option<i64>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedEnvDto {
    pub env_key: String,
    pub env_value: String,
    pub has_value: bool,
    pub is_secret: bool,
    pub has_decrypt_error: bool,
    pub description: String,
    pub updated_by: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

pub(super) fn map_shared_env_row(row: SharedEnvRow, enc_secret: &str) -> SharedEnvDto {
    let is_secret = row.is_secret.unwrap_or(0) != 0;
    let raw_val = row.env_value.unwrap_or_default();
    let has_value = !raw_val.is_empty();
    let (decoded, has_decrypt_error) = if is_secret && raw_val.starts_with("v1:") {
        match decrypt_secret(&raw_val, enc_secret) {
            Ok(v) => (v, false),
            Err(_) => (String::new(), true),
        }
    } else {
        (raw_val, false)
    };
    SharedEnvDto {
        env_key: row.env_key,
        env_value: decoded,
        has_value,
        is_secret,
        has_decrypt_error,
        description: row.description.unwrap_or_default(),
        updated_by: row.updated_by,
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

pub fn redact_shared_env_for_user(items: &[SharedEnvDto], is_admin: bool) -> Vec<SharedEnvDto> {
    items
        .iter()
        .map(|item| {
            let mut cloned = item.clone();
            if cloned.is_secret && !is_admin {
                cloned.env_value = String::new();
            }
            cloned
        })
        .collect()
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct K8sConfigMetaRow {
    pub(super) config_id: String,
    pub(super) env_id: String,
    #[serde(default)]
    pub(super) source_type: Option<String>,
    #[serde(default)]
    pub(super) file_name: Option<String>,
    #[serde(default)]
    pub(super) has_content: Option<i64>,
    #[serde(default)]
    pub(super) file_path_hint: Option<String>,
    #[serde(default)]
    pub(super) namespace: Option<String>,
    #[serde(default)]
    pub(super) context: Option<String>,
    #[serde(default)]
    pub(super) updated_by: Option<String>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct K8sConfigFullRow {
    pub(super) config_id: String,
    pub(super) env_id: String,
    #[serde(default)]
    pub(super) source_type: Option<String>,
    #[serde(default)]
    pub(super) file_name: Option<String>,
    #[serde(default)]
    pub(super) file_content_enc: Option<String>,
    #[serde(default)]
    pub(super) file_path_hint: Option<String>,
    #[serde(default)]
    pub(super) namespace: Option<String>,
    #[serde(default)]
    pub(super) context: Option<String>,
    #[serde(default)]
    pub(super) updated_by: Option<String>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct K8sConfigMetaDto {
    pub(super) config_id: String,
    pub(super) env_id: String,
    pub(super) source_type: String,
    pub(super) file_name: Option<String>,
    pub(super) has_content: bool,
    pub(super) file_path_hint: Option<String>,
    pub(super) namespace: Option<String>,
    pub(super) context: Option<String>,
    pub(super) updated_by: Option<String>,
    pub(super) updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct ShellCommandRow {
    pub(super) id: String,
    pub(super) scope: String,
    pub(super) user_id: String,
    #[serde(default)]
    pub(super) owner_name: Option<String>,
    pub(super) name: String,
    #[serde(default)]
    pub(super) group_tag: Option<String>,
    pub(super) kind: String,
    pub(super) command: String,
    #[serde(default)]
    pub(super) cwd_override: Option<String>,
    #[serde(default)]
    pub(super) is_pinned: Option<i64>,
    #[serde(default)]
    pub(super) last_status: Option<String>,
    #[serde(default)]
    pub(super) last_duration_ms: Option<i64>,
    #[serde(default)]
    pub(super) last_run_at: Option<i64>,
    #[serde(default)]
    pub(super) history_json: Option<String>,
    #[serde(default)]
    pub(super) meta_json: Option<String>,
    #[serde(default)]
    pub(super) created_at: Option<i64>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ShellCommandDto {
    pub(super) id: String,
    pub(super) scope: String,
    pub(super) user_id: String,
    pub(super) owner_name: String,
    pub(super) name: String,
    pub(super) group_tag: String,
    pub(super) kind: String,
    pub(super) command: String,
    pub(super) cwd_override: Option<String>,
    pub(super) is_pinned: bool,
    pub(super) last_status: Option<String>,
    pub(super) last_duration_ms: Option<i64>,
    pub(super) last_run_at: Option<i64>,
    pub(super) history: Vec<Value>,
    pub(super) meta: Value,
    pub(super) created_at: i64,
    pub(super) updated_at: i64,
}

pub(super) fn map_shell_row(row: ShellCommandRow) -> ShellCommandDto {
    ShellCommandDto {
        id: row.id,
        scope: row.scope,
        user_id: row.user_id,
        owner_name: row.owner_name.unwrap_or_default(),
        name: row.name,
        group_tag: row
            .group_tag
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "GENERAL".to_string()),
        kind: row.kind,
        command: row.command,
        cwd_override: row.cwd_override,
        is_pinned: row.is_pinned.unwrap_or(0) != 0,
        last_status: row.last_status,
        last_duration_ms: row.last_duration_ms,
        last_run_at: row.last_run_at,
        history: safe_json_parse(row.history_json.as_deref(), Vec::new()),
        meta: safe_json_parse(row.meta_json.as_deref(), Value::Object(Map::new())),
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct ApiTokenPresetRow {
    pub(super) id: String,
    pub(super) scope: String,
    pub(super) user_id: String,
    #[serde(default)]
    pub(super) owner_name: Option<String>,
    pub(super) name: String,
    #[serde(default)]
    pub(super) sender_app: Option<String>,
    #[serde(default)]
    pub(super) receiver_app: Option<String>,
    #[serde(default)]
    pub(super) secret_enc: Option<String>,
    #[serde(default)]
    pub(super) config_json: Option<String>,
    #[serde(default)]
    pub(super) created_at: Option<i64>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ApiTokenPresetDto {
    pub(super) id: String,
    pub(super) scope: String,
    pub(super) user_id: String,
    pub(super) owner_name: String,
    pub(super) name: String,
    pub(super) sender_app: String,
    pub(super) receiver_app: String,
    pub(super) secret: String,
    pub(super) has_secret: bool,
    pub(super) has_decrypt_error: bool,
    pub(super) config: Value,
    pub(super) created_at: i64,
    pub(super) updated_at: i64,
}

pub(super) fn map_token_preset_row(row: ApiTokenPresetRow, enc_secret: &str) -> ApiTokenPresetDto {
    let raw_secret = row.secret_enc.unwrap_or_default();
    let has_secret = !raw_secret.trim().is_empty();
    let (secret, has_decrypt_error) = if has_secret && raw_secret.starts_with("v1:") {
        match decrypt_secret(&raw_secret, enc_secret) {
            Ok(v) => (v, false),
            Err(_) => (String::new(), true),
        }
    } else {
        (raw_secret, false)
    };
    ApiTokenPresetDto {
        id: row.id,
        scope: row.scope,
        user_id: row.user_id,
        owner_name: row.owner_name.unwrap_or_default(),
        name: row.name,
        sender_app: row.sender_app.unwrap_or_default(),
        receiver_app: row.receiver_app.unwrap_or_default(),
        secret,
        has_secret,
        has_decrypt_error,
        config: safe_json_parse(row.config_json.as_deref(), Value::Object(Map::new())),
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

pub(super) fn sanitize_json_object_string(raw: Option<&Value>, max_bytes: usize, err_msg: &str) -> Result<String, AppError> {
    let Some(val) = raw else {
        return Ok("{}".to_string());
    };
    if val.is_null() {
        return Ok("{}".to_string());
    }
    if !val.is_object() {
        return Err(AppError::BadRequest(err_msg.to_string()));
    }
    let s = serde_json::to_string(val)?;
    if s.len() > max_bytes {
        return Err(AppError::BadRequest(err_msg.to_string()));
    }
    Ok(s)
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct NoteAclRow {
    pub(super) id: String,
    pub(super) user_id: String,
    #[serde(default)]
    pub(super) r#type: Option<String>,
    #[serde(default)]
    pub(super) is_shared: Option<i64>,
    #[serde(default)]
    pub(super) is_deleted: Option<i64>,
    #[serde(default)]
    pub(super) shared_with_json: Option<String>,
    #[serde(default)]
    pub(super) shared_permissions_json: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct NoteVersionsRow {
    pub(super) id: String,
    pub(super) user_id: String,
    #[serde(default)]
    pub(super) r#type: Option<String>,
    #[serde(default)]
    pub(super) is_shared: Option<i64>,
    #[serde(default)]
    pub(super) is_deleted: Option<i64>,
    #[serde(default)]
    pub(super) shared_with_json: Option<String>,
    #[serde(default)]
    pub(super) shared_permissions_json: Option<String>,
    #[serde(default)]
    pub(super) updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct NoteContentOnlyRow {
    #[serde(default)]
    pub(super) content: Option<String>,
}

pub(super) fn can_read_note_acl(user: &AuthUser, row: &NoteAclRow) -> bool {
    if row.is_deleted.unwrap_or(0) != 0 {
        return false;
    }
    if user.role == "admin" {
        return true;
    }
    let shared_with: Vec<String> = safe_json_parse(row.shared_with_json.as_deref(), Vec::new());
    let shared_perms: BTreeMap<String, String> =
        safe_json_parse(row.shared_permissions_json.as_deref(), BTreeMap::new());
    let access = resolve_access_role(
        &row.user_id,
        &shared_with,
        &shared_perms,
        Some(&user.uid),
        Some(&user.email),
    );
    let is_public = row.is_shared.unwrap_or(0) != 0;
    let note_type = row.r#type.as_deref().unwrap_or("note");
    if note_type == "build" {
        can_access_build_note_without_notes_perm(user, note_type, access, is_public)
    } else {
        is_public || access != AccessRole::None
    }
}

pub(super) async fn get_config_access_role_str(
    db: &D1Database,
    user: &AuthUser,
    config_id: &str,
) -> Result<&'static str, AppError> {
    if user.role == "admin" {
        return Ok("admin");
    }
    let row = db
        .prepare(
            "SELECT id, user_id, type, is_shared, is_deleted, shared_with_json, shared_permissions_json
             FROM notes WHERE id = ?",
        )
        .bind(&[d1_str(config_id)])?
        .first::<NoteAclRow>(None)
        .await?
        .ok_or_else(|| AppError::Forbidden("Không có quyền truy cập cấu hình K8s này.".to_string()))?;
    if !can_read_note_acl(user, &row) {
        return Err(AppError::Forbidden(
            "Không có quyền truy cập cấu hình K8s này.".to_string(),
        ));
    }
    let shared_with: Vec<String> = safe_json_parse(row.shared_with_json.as_deref(), Vec::new());
    let shared_perms: BTreeMap<String, String> =
        safe_json_parse(row.shared_permissions_json.as_deref(), BTreeMap::new());
    let role = resolve_access_role(
        &row.user_id,
        &shared_with,
        &shared_perms,
        Some(&user.uid),
        Some(&user.email),
    );
    Ok(match role {
        AccessRole::Owner => "owner",
        AccessRole::Edit => "edit",
        AccessRole::View | AccessRole::None => "view",
    })
}

pub(super) async fn check_config_read_access(
    db: &D1Database,
    user: &AuthUser,
    config_id: &str,
) -> Result<(), AppError> {
    let _ = get_config_access_role_str(db, user, config_id).await?;
    Ok(())
}

pub(super) async fn check_config_material_access(
    db: &D1Database,
    user: &AuthUser,
    config_id: &str,
) -> Result<(), AppError> {
    if user.role == "admin" {
        return Ok(());
    }
    let row = db
        .prepare(
            "SELECT id, user_id, type, is_shared, is_deleted, shared_with_json, shared_permissions_json
             FROM notes WHERE id = ?",
        )
        .bind(&[d1_str(config_id)])?
        .first::<NoteAclRow>(None)
        .await?
        .ok_or_else(|| AppError::Forbidden("Không có quyền truy cập kubeconfig này.".to_string()))?;
    if row.is_deleted.unwrap_or(0) != 0 {
        return Err(AppError::Forbidden("Không có quyền truy cập kubeconfig này.".to_string()));
    }
    let shared_with: Vec<String> = safe_json_parse(row.shared_with_json.as_deref(), Vec::new());
    let shared_perms: BTreeMap<String, String> =
        safe_json_parse(row.shared_permissions_json.as_deref(), BTreeMap::new());
    let role = resolve_access_role(
        &row.user_id,
        &shared_with,
        &shared_perms,
        Some(&user.uid),
        Some(&user.email),
    );
    if !matches!(role, AccessRole::Owner | AccessRole::Edit) {
        return Err(AppError::Forbidden(
            "Chỉ Admin hoặc người có quyền chỉnh sửa cấu hình Build mới được tải kubeconfig.".to_string(),
        ));
    }
    Ok(())
}

pub(super) async fn load_shared_env_cached(db: &D1Database, env: &Env) -> Result<Vec<SharedEnvDto>, AppError> {
    let now = now_ms();
    if let Some(cached) = get_cached_shared_env_at(now) {
        return Ok(cached);
    }
    let enc_secret = get_k8s_enc_secret(env)?;
    let res = db
        .prepare("SELECT * FROM build_shared_env ORDER BY env_key ASC")
        .all()
        .await?;
    let rows: Vec<SharedEnvRow> = res.results()?;
    let items: Vec<SharedEnvDto> = rows
        .into_iter()
        .map(|r| map_shared_env_row(r, &enc_secret))
        .collect();
    set_cached_shared_env_at(items.clone(), now);
    Ok(items)
}

pub(super) async fn authenticate_machine_token(
    req: &Request,
    env: &Env,
    db: &D1Database,
) -> Result<(AuthUser, BuildProfileRow), AppError> {
    let raw_token = extract_machine_token_header_only(req)
        .ok_or_else(|| AppError::Unauthorized("Missing or invalid machine token header".to_string()))?;
    let token_hash = sha256_hex(&raw_token);
    let profile = db
        .prepare("SELECT * FROM build_profiles WHERE machine_token_hash = ?")
        .bind(&[d1_str(&token_hash)])?
        .first::<BuildProfileRow>(None)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Machine token revoked or invalid".to_string()))?;
    let stored_hash = profile.machine_token_hash.as_deref().unwrap_or("");
    if !constant_time_eq_hex(stored_hash, &token_hash) {
        return Err(AppError::Unauthorized("Machine token invalid".to_string()));
    }
    let user = crate::auth::load_cached_user_by_uid(env, &profile.user_id)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Profile owner not found".to_string()))?;
    if user.status != "approved" && user.role != "admin" {
        return Err(AppError::Forbidden("Account is not approved".to_string()));
    }
    require_feature_permission(&user, FeaturePermission::BuildTool)?;
    Ok((user, profile))
}

pub(super) async fn query_online_agents(env: &Env, uid: &str) -> Vec<Value> {
    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return Vec::new();
    };
    let room_key = format!("build-hub:{uid}");
    let Ok(stub) = ns.get_by_name(&room_key) else {
        return Vec::new();
    };
    let Ok(do_req) = Request::new("https://do/online-agents", Method::Get) else {
        return Vec::new();
    };
    let Ok(mut resp) = stub.fetch_with_request(do_req).await else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    val.get("agents")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
}

pub(super) async fn kick_online_agent(env: &Env, uid: &str, profile_id: &str) {
    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return;
    };
    let room_key = format!("build-hub:{uid}");
    let Ok(stub) = ns.get_by_name(&room_key) else {
        return;
    };
    let payload = serde_json::json!({ "profileId": profile_id }).to_string();
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
    if let Ok(do_req) = Request::new_with_init("https://do/kick-agent", &init) {
        let _ = stub.fetch_with_request(do_req).await;
    }
}

pub(super) async fn notify_user_build_hub(env: &Env, uid: &str, event: &Value) {
    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return;
    };
    let room_key = format!("build-hub:{uid}");
    let Ok(stub) = ns.get_by_name(&room_key) else {
        return;
    };
    let payload = event.to_string();
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
    if let Ok(do_req) = Request::new_with_init("https://do/broadcast", &init) {
        let _ = stub.fetch_with_request(do_req).await;
    }
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct BuildUserUidRow {
    pub(super) uid: String,
    #[serde(default)]
    pub(super) role: Option<String>,
    #[serde(default)]
    pub(super) status: Option<String>,
    #[serde(default)]
    pub(super) can_upload: Option<i64>,
    #[serde(default)]
    pub(super) permissions_json: Option<String>,
}

pub(super) fn collect_build_user_uids(
    rows: &[BuildUserUidRow],
    priority_uids: &[&str],
    limit: usize,
) -> Vec<String> {
    if limit == 0 {
        return Vec::new();
    }
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in priority_uids {
        let uid = raw.trim();
        if !uid.is_empty() && seen.insert(uid.to_string()) {
            out.push(uid.to_string());
            if out.len() >= limit {
                return out;
            }
        }
    }
    for row in rows {
        let uid = row.uid.trim();
        if uid.is_empty() || seen.contains(uid) {
            continue;
        }
        let is_admin = row.role.as_deref() == Some("admin");
        let is_approved = row.status.as_deref() == Some("approved");
        let mut perms = UserPermissions::from_legacy(row.can_upload.unwrap_or(0) != 0);
        if let Some(raw_json) = row.permissions_json.as_deref() {
            if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw_json) {
                apply_permissions_map(&mut perms, &map);
            }
        }
        if is_admin || (is_approved && perms.build_tool) {
            seen.insert(uid.to_string());
            out.push(uid.to_string());
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

pub(super) fn build_shared_env_etag_seed(items: &[SharedEnvDto]) -> String {
    let mut seed = String::with_capacity(64 + items.len() * 64);
    use std::fmt::Write;
    let _ = write!(seed, "se|{}", items.len());
    for item in items {
        let fp = sha256_hex(&format!(
            "{}|{}|{}|{}|{}",
            item.env_key,
            item.updated_at,
            item.is_secret as u8,
            item.env_value,
            item.description
        ));
        let _ = write!(
            seed,
            "|{}:{}:{}:{}:{}",
            item.env_key,
            item.updated_at,
            item.is_secret as u8,
            item.env_value.len(),
            &fp[..16]
        );
    }
    seed
}

pub(super) async fn notify_all_build_users_hub(
    env: &Env,
    db: &D1Database,
    actor_uid: &str,
    event: &Value,
) {
    let rows: Vec<BuildUserUidRow> = match db
        .prepare(
            "SELECT uid, role, status, can_upload, permissions_json
             FROM users WHERE status = 'approved' OR role = 'admin' LIMIT 100",
        )
        .all()
        .await
    {
        Ok(res) => res.results::<BuildUserUidRow>().unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    let uids = collect_build_user_uids(&rows, &[actor_uid], MAX_BUILD_HUB_FANOUT);
    join_all(uids.iter().map(|uid| notify_user_build_hub(env, uid, event))).await;
}

pub(super) async fn load_k8s_material_payload(
    db: &D1Database,
    env: &Env,
    config_id: &str,
    env_id: &str,
) -> Result<Value, AppError> {
    let row = db
        .prepare("SELECT * FROM build_k8s_configs WHERE config_id = ? AND env_id = ?")
        .bind(&[d1_str(config_id), d1_str(env_id)])?
        .first::<K8sConfigFullRow>(None)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy cấu hình K8s dùng chung.".to_string()))?;
    let enc_secret = get_k8s_enc_secret(env)?;
    let decrypted = match row.file_content_enc.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(ct) => decrypt_secret(ct, &enc_secret)?,
        None => String::new(),
    };
    Ok(serde_json::json!({
        "configId": row.config_id,
        "envId": row.env_id,
        "sourceType": row.source_type.unwrap_or_else(|| "kubeconfig".to_string()),
        "fileName": row.file_name,
        "fileContent": decrypted,
        "filePathHint": row.file_path_hint,
        "namespace": row.namespace,
        "context": row.context,
        "updatedBy": row.updated_by,
        "updatedAt": row.updated_at.unwrap_or(0),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_redact_shared_env_for_user() {
        let items = vec![
            SharedEnvDto {
                env_key: "SECRET_TOKEN".to_string(),
                env_value: "super-secret".to_string(),
                has_value: true,
                is_secret: true,
                has_decrypt_error: false,
                description: String::new(),
                updated_by: None,
                created_at: 0,
                updated_at: 0,
            },
            SharedEnvDto {
                env_key: "PUBLIC_URL".to_string(),
                env_value: "https://example.com".to_string(),
                has_value: true,
                is_secret: false,
                has_decrypt_error: false,
                description: String::new(),
                updated_by: None,
                created_at: 0,
                updated_at: 0,
            },
        ];

        let user_view = redact_shared_env_for_user(&items, false);
        assert_eq!(user_view[0].env_value, "");
        assert!(user_view[0].has_value);
        assert_eq!(user_view[1].env_value, "https://example.com");

        let admin_view = redact_shared_env_for_user(&items, true);
        assert_eq!(admin_view[0].env_value, "super-secret");
    }

    #[test]
    fn test_should_update_profile_last_seen_throttles_five_minutes() {
        assert!(should_update_profile_last_seen(None, 1_000_000));
        assert!(!should_update_profile_last_seen(Some(1_000_000), 1_000_000 + 60_000));
        assert!(!should_update_profile_last_seen(
            Some(1_000_000),
            1_000_000 + PROFILE_LAST_SEEN_THROTTLE_MS - 1
        ));
        assert!(should_update_profile_last_seen(
            Some(1_000_000),
            1_000_000 + PROFILE_LAST_SEEN_THROTTLE_MS
        ));
    }
}

