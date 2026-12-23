use std::cell::RefCell;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use worker::{D1Database, Env, Headers, Method, Request, RequestInit, Response};

use crate::auth::{authenticate, try_authenticate};
use crate::crypto::{constant_time_eq_hex, decrypt_secret, encrypt_secret, sha256_hex};
use crate::domain::{
    generate_id, map_user_row, require_feature_permission, resolve_access_role, safe_json_parse,
    AccessRole, AuthUser, FeaturePermission, UserRow,
};
use crate::error::AppError;
use crate::http::{
    d1_bool, d1_i64, d1_opt_str, d1_str, decode_uri_component, etag_json_response,
    is_etag_match, json_response, json_response_with_headers, make_weak_etag, now_ms,
    read_json_body,
};
use crate::notes::{broadcast_build_template_event, can_access_build_note_without_notes_perm};

pub const SHARED_ENV_CACHE_TTL_MS: i64 = 15_000;
pub const MAX_K8S_UPLOAD_BYTES: usize = 512 * 1024;
pub const MAX_SHELL_COMMAND_BYTES: usize = 16 * 1024;
pub const MAX_HISTORY_ENTRIES: usize = 10;
pub const MAX_HISTORY_SNIPPET_BYTES: usize = 4096;

#[derive(Clone)]
struct CachedSharedEnv {
    items: Vec<SharedEnvDto>,
    exp: i64,
}

thread_local! {
    static SHARED_ENV_CACHE: RefCell<Option<CachedSharedEnv>> = const { RefCell::new(None) };
}

pub fn invalidate_shared_env_cache() {
    SHARED_ENV_CACHE.with(|c| {
        *c.borrow_mut() = None;
    });
}

fn get_cached_shared_env_at(now: i64) -> Option<Vec<SharedEnvDto>> {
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

fn set_cached_shared_env_at(items: Vec<SharedEnvDto>, now: i64) {
    SHARED_ENV_CACHE.with(|c| {
        *c.borrow_mut() = Some(CachedSharedEnv {
            items,
            exp: now + SHARED_ENV_CACHE_TTL_MS,
        });
    });
}

fn get_k8s_enc_secret(env: &Env) -> Result<String, AppError> {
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

fn generate_machine_token() -> Result<String, AppError> {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).map_err(|e| AppError::Internal(format!("RNG failure: {e}")))?;
    Ok(format!("tnm_{}", hex::encode(buf)))
}

fn build_versions_etag_seed(note_id: &str, updated_at: i64) -> String {
    format!("bv|{note_id}|{updated_at}")
}

fn user_display_name(user: &AuthUser) -> String {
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
struct BuildProfileRow {
    id: String,
    user_id: String,
    name: String,
    #[serde(default)]
    agent_url: Option<String>,
    #[serde(default)]
    shell: Option<String>,
    #[serde(default)]
    buildkit_plain: Option<i64>,
    #[serde(default)]
    max_concurrent_runs: Option<i64>,
    #[serde(default)]
    auto_deploy_k8s: Option<i64>,
    #[serde(default)]
    default_template_id: Option<String>,
    #[serde(default)]
    hostname: Option<String>,
    #[serde(default)]
    platform: Option<String>,
    #[serde(default)]
    machine_token_hash: Option<String>,
    #[serde(default)]
    config_bindings_json: Option<String>,
    #[serde(default)]
    ui_prefs_json: Option<String>,
    #[serde(default)]
    is_default: Option<i64>,
    #[serde(default)]
    last_seen_at: Option<i64>,
    #[serde(default)]
    created_at: Option<i64>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BuildProfileDto {
    id: String,
    user_id: String,
    name: String,
    agent_url: String,
    shell: String,
    buildkit_plain: bool,
    max_concurrent_runs: i64,
    auto_deploy_k8s: bool,
    default_template_id: Option<String>,
    hostname: Option<String>,
    platform: Option<String>,
    has_machine_token: bool,
    config_bindings: Value,
    ui_prefs: Value,
    is_default: bool,
    last_seen_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
}

fn map_profile_row(row: BuildProfileRow) -> BuildProfileDto {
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
struct SharedEnvRow {
    env_key: String,
    #[serde(default)]
    env_value: Option<String>,
    #[serde(default)]
    is_secret: Option<i64>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    updated_by: Option<String>,
    #[serde(default)]
    created_at: Option<i64>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedEnvDto {
    pub env_key: String,
    pub env_value: String,
    pub is_secret: bool,
    pub has_decrypt_error: bool,
    pub description: String,
    pub updated_by: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn map_shared_env_row(row: SharedEnvRow, enc_secret: &str) -> SharedEnvDto {
    let is_secret = row.is_secret.unwrap_or(0) != 0;
    let raw_val = row.env_value.unwrap_or_default();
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
        is_secret,
        has_decrypt_error,
        description: row.description.unwrap_or_default(),
        updated_by: row.updated_by,
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
struct K8sConfigMetaRow {
    config_id: String,
    env_id: String,
    #[serde(default)]
    source_type: Option<String>,
    #[serde(default)]
    file_name: Option<String>,
    #[serde(default)]
    has_content: Option<i64>,
    #[serde(default)]
    file_path_hint: Option<String>,
    #[serde(default)]
    namespace: Option<String>,
    #[serde(default)]
    context: Option<String>,
    #[serde(default)]
    updated_by: Option<String>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
struct K8sConfigFullRow {
    config_id: String,
    env_id: String,
    #[serde(default)]
    source_type: Option<String>,
    #[serde(default)]
    file_name: Option<String>,
    #[serde(default)]
    file_content_enc: Option<String>,
    #[serde(default)]
    file_path_hint: Option<String>,
    #[serde(default)]
    namespace: Option<String>,
    #[serde(default)]
    context: Option<String>,
    #[serde(default)]
    updated_by: Option<String>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct K8sConfigMetaDto {
    config_id: String,
    env_id: String,
    source_type: String,
    file_name: Option<String>,
    has_content: bool,
    file_path_hint: Option<String>,
    namespace: Option<String>,
    context: Option<String>,
    updated_by: Option<String>,
    updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct ShellCommandRow {
    id: String,
    scope: String,
    user_id: String,
    #[serde(default)]
    owner_name: Option<String>,
    name: String,
    #[serde(default)]
    group_tag: Option<String>,
    kind: String,
    command: String,
    #[serde(default)]
    cwd_override: Option<String>,
    #[serde(default)]
    is_pinned: Option<i64>,
    #[serde(default)]
    last_status: Option<String>,
    #[serde(default)]
    last_duration_ms: Option<i64>,
    #[serde(default)]
    last_run_at: Option<i64>,
    #[serde(default)]
    history_json: Option<String>,
    #[serde(default)]
    created_at: Option<i64>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShellCommandDto {
    id: String,
    scope: String,
    user_id: String,
    owner_name: String,
    name: String,
    group_tag: String,
    kind: String,
    command: String,
    cwd_override: Option<String>,
    is_pinned: bool,
    last_status: Option<String>,
    last_duration_ms: Option<i64>,
    last_run_at: Option<i64>,
    history: Vec<Value>,
    created_at: i64,
    updated_at: i64,
}

fn map_shell_row(row: ShellCommandRow) -> ShellCommandDto {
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
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
struct NoteAclRow {
    id: String,
    user_id: String,
    #[serde(default)]
    r#type: Option<String>,
    #[serde(default)]
    is_shared: Option<i64>,
    #[serde(default)]
    is_deleted: Option<i64>,
    #[serde(default)]
    shared_with_json: Option<String>,
    #[serde(default)]
    shared_permissions_json: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct NoteVersionsRow {
    id: String,
    user_id: String,
    #[serde(default)]
    r#type: Option<String>,
    #[serde(default)]
    is_shared: Option<i64>,
    #[serde(default)]
    is_deleted: Option<i64>,
    #[serde(default)]
    shared_with_json: Option<String>,
    #[serde(default)]
    shared_permissions_json: Option<String>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
struct NoteContentOnlyRow {
    #[serde(default)]
    content: Option<String>,
}

fn can_read_note_acl(user: &AuthUser, row: &NoteAclRow) -> bool {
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

async fn get_config_access_role_str(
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

async fn check_config_read_access(
    db: &D1Database,
    user: &AuthUser,
    config_id: &str,
) -> Result<(), AppError> {
    let _ = get_config_access_role_str(db, user, config_id).await?;
    Ok(())
}

async fn load_shared_env_cached(db: &D1Database, env: &Env) -> Result<Vec<SharedEnvDto>, AppError> {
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

async fn authenticate_machine_token(
    req: &Request,
    _env: &Env,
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
    let user_row = db
        .prepare("SELECT * FROM users WHERE uid = ?")
        .bind(&[d1_str(&profile.user_id)])?
        .first::<UserRow>(None)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Profile owner not found".to_string()))?;
    let user = map_user_row(user_row);
    if user.status != "approved" && user.role != "admin" {
        return Err(AppError::Forbidden("Account is not approved".to_string()));
    }
    require_feature_permission(&user, FeaturePermission::BuildTool)?;
    Ok((user, profile))
}

async fn query_online_agents(env: &Env, uid: &str) -> Vec<Value> {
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

async fn kick_online_agent(env: &Env, uid: &str, profile_id: &str) {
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

async fn notify_user_build_hub(env: &Env, uid: &str, event: &Value) {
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

async fn load_k8s_material_payload(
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

pub async fn handle_build_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    if !pathname.starts_with("/api/build") {
        return Ok(None);
    }

    let method = req.method();
    let db = env.d1("DB")?;

    // ------------------------------------------------------------------------
    // 1. WebSocket Endpoints
    // ------------------------------------------------------------------------
    if pathname == "/api/build/ws" && method == Method::Get {
        let user = authenticate(req, env, true, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);
        if !is_ws {
            return Err(AppError::UpgradeRequired(
                "Expected WebSocket Upgrade header".to_string(),
            ));
        }
        let ns = env.durable_object("CHAT_ROOM")?;
        let stub = ns.get_by_name(&format!("build-hub:{}", user.uid))?;
        let headers: Headers = req.headers().clone();
        headers.set("X-Room-Kind", "build-hub")?;
        headers.set("X-Client-Kind", "web")?;
        headers.set("X-User-Id", &user.uid)?;
        headers.set("X-User-Name", &user_display_name(&user))?;
        headers.set("X-User-Email", &user.email)?;
        headers.set("X-User-Role", &user.role)?;
        let mut init = RequestInit::new();
        init.with_method(Method::Get);
        init.with_headers(headers);
        let do_req = Request::new_with_init("https://do/ws", &init)?;
        return Ok(Some(stub.fetch_with_request(do_req).await?));
    }

    if pathname == "/api/build/agent/ws" && method == Method::Get {
        // Strictly header-only machine token (rejects query-string tokens!)
        let (user, profile) = authenticate_machine_token(req, env, &db).await?;
        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);
        if !is_ws {
            return Err(AppError::UpgradeRequired(
                "Expected WebSocket Upgrade header".to_string(),
            ));
        }
        let now = now_ms();
        let _ = db
            .prepare("UPDATE build_profiles SET last_seen_at = ? WHERE id = ?")
            .bind(&[d1_i64(now), d1_str(&profile.id)])?
            .run()
            .await;

        let ns = env.durable_object("CHAT_ROOM")?;
        let stub = ns.get_by_name(&format!("build-hub:{}", user.uid))?;
        let headers: Headers = req.headers().clone();
        headers.set("X-Room-Kind", "build-hub")?;
        headers.set("X-Client-Kind", "agent")?;
        headers.set("X-User-Id", &user.uid)?;
        headers.set("X-User-Name", &user_display_name(&user))?;
        headers.set("X-Profile-Id", &profile.id)?;
        headers.set("X-Machine-Name", &profile.name)?;
        if let Some(ref hn) = profile.hostname {
            headers.set("X-Hostname", hn)?;
        }
        if let Some(ref pl) = profile.platform {
            headers.set("X-Platform", pl)?;
        }
        let mut init = RequestInit::new();
        init.with_method(Method::Get);
        init.with_headers(headers);
        let do_req = Request::new_with_init("https://do/ws", &init)?;
        return Ok(Some(stub.fetch_with_request(do_req).await?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/build/template/") {
        if let Some(raw_note_id) = rest.strip_suffix("/ws") {
            if !raw_note_id.is_empty() && !raw_note_id.contains('/') && method == Method::Get {
                let user = authenticate(req, env, true, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let is_ws = req
                    .headers()
                    .get("Upgrade")?
                    .map(|v| v.eq_ignore_ascii_case("websocket"))
                    .unwrap_or(false);
                if !is_ws {
                    return Err(AppError::UpgradeRequired(
                        "Expected WebSocket Upgrade header".to_string(),
                    ));
                }
                let note_id = decode_uri_component(raw_note_id);
                let access_role_str = get_config_access_role_str(&db, &user, &note_id).await?;
                let ns = env.durable_object("CHAT_ROOM")?;
                let stub = ns.get_by_name(&format!("build-template:{note_id}"))?;
                let headers: Headers = req.headers().clone();
                headers.set("X-Room-Kind", "build-template")?;
                headers.set("X-Client-Kind", "web")?;
                headers.set("X-User-Id", &user.uid)?;
                headers.set("X-User-Name", &user_display_name(&user))?;
                headers.set("X-User-Email", &user.email)?;
                headers.set("X-User-Role", &user.role)?;
                headers.set("X-Access-Role", access_role_str)?;
                let mut init = RequestInit::new();
                init.with_method(Method::Get);
                init.with_headers(headers);
                let do_req = Request::new_with_init("https://do/ws", &init)?;
                return Ok(Some(stub.fetch_with_request(do_req).await?));
            }
        }

        // Ultra-fast ETag/304 Pre-Build Version Check (~300B or 0B on 304)
        if let Some(raw_note_id) = rest.strip_suffix("/versions") {
            if !raw_note_id.is_empty() && !raw_note_id.contains('/') && method == Method::Get {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let note_id = decode_uri_component(raw_note_id);
                let row = db
                    .prepare(
                        "SELECT id, user_id, type, is_shared, is_deleted, shared_with_json, shared_permissions_json, updated_at
                         FROM notes WHERE id = ?",
                    )
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteVersionsRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Template not found".to_string()))?;
                let acl_row = NoteAclRow {
                    id: row.id.clone(),
                    user_id: row.user_id,
                    r#type: row.r#type,
                    is_shared: row.is_shared,
                    is_deleted: row.is_deleted,
                    shared_with_json: row.shared_with_json,
                    shared_permissions_json: row.shared_permissions_json,
                };
                if !can_read_note_acl(&user, &acl_row) {
                    return Err(AppError::Forbidden("Forbidden".to_string()));
                }
                let updated_at = row.updated_at.unwrap_or(0);
                let seed = build_versions_etag_seed(&note_id, updated_at);
                let etag = make_weak_etag(&seed);
                let if_none_match = req.headers().get("If-None-Match")?;
                if is_etag_match(if_none_match.as_deref(), &etag) {
                    let headers = Headers::new();
                    crate::http::apply_cors(&headers)?;
                    headers.set("ETag", &etag)?;
                    return Ok(Some(
                        Response::builder()
                            .with_status(304)
                            .with_headers(headers)
                            .empty(),
                    ));
                }

                let content_row = db
                    .prepare("SELECT content FROM notes WHERE id = ?")
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteContentOnlyRow>(None)
                    .await?;
                let content = content_row.and_then(|r| r.content).unwrap_or_default();
                let mut vars_map = Map::new();
                let mut version_strategy: Option<String> = None;
                if let Ok(parsed) = serde_json::from_str::<Value>(&content) {
                    if let Some(strat) = parsed.get("versionStrategy").and_then(|v| v.as_str()) {
                        version_strategy = Some(strat.to_string());
                    }
                    if let Some(arr) = parsed.get("variables").and_then(|v| v.as_array()) {
                        for item in arr {
                            if let (Some(k), Some(v)) = (
                                item.get("key").and_then(|x| x.as_str()),
                                item.get("value").and_then(|x| x.as_str()),
                            ) {
                                vars_map.insert(k.to_string(), Value::String(v.to_string()));
                            }
                        }
                    }
                }
                return Ok(Some(etag_json_response(
                    req,
                    &serde_json::json!({
                        "noteId": note_id,
                        "updatedAt": updated_at,
                        "versionStrategy": version_strategy,
                        "variables": vars_map,
                    }),
                    &seed,
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 2. Agent Direct-Pull K8s Material (header-only machine token)
    // ------------------------------------------------------------------------
    if let Some(rest) = pathname.strip_prefix("/api/build/agent/k8s-material/") {
        if method == Method::Get {
            let mut parts = rest.split('/');
            let config_id = decode_uri_component(parts.next().unwrap_or(""));
            let env_id = decode_uri_component(parts.next().unwrap_or(""));
            if !config_id.is_empty() && !env_id.is_empty() && parts.next().is_none() {
                let (user, _profile) = authenticate_machine_token(req, env, &db).await?;
                check_config_read_access(&db, &user, &config_id).await?;
                let payload = load_k8s_material_payload(&db, env, &config_id, &env_id).await?;
                return Ok(Some(json_response_with_headers(
                    &payload,
                    200,
                    &[("Cache-Control", "no-store")],
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 3. Single-Shot Bootstrap (1 D1 batch || DO /online-agents)
    // ------------------------------------------------------------------------
    if pathname == "/api/build/bootstrap" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let enc_secret = get_k8s_enc_secret(env)?;
        let email_like = format!("%{}%", user.email.to_lowercase());

        let batch_fut = db.batch(vec![
            db.prepare("SELECT * FROM build_profiles WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC")
                .bind(&[d1_str(&user.uid)])?,
            db.prepare("SELECT * FROM build_shared_env ORDER BY env_key ASC"),
            db.prepare(
                "SELECT config_id, env_id, source_type, file_name,
                        CASE WHEN file_content_enc IS NOT NULL AND file_content_enc != '' THEN 1 ELSE 0 END AS has_content,
                        file_path_hint, namespace, context, updated_by, updated_at
                 FROM build_k8s_configs ORDER BY config_id, env_id",
            ),
            db.prepare(
                "SELECT * FROM build_shell_commands
                 WHERE scope = 'shared' OR (scope = 'personal' AND user_id = ?)
                 ORDER BY is_pinned DESC, updated_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?,
            db.prepare(
                "SELECT id, user_id, type, is_shared, is_deleted, shared_with_json, shared_permissions_json
                 FROM notes
                 WHERE is_deleted = 0 AND (user_id = ? OR is_shared = 1 OR LOWER(shared_with_json) LIKE ?)",
            )
            .bind(&[d1_str(&user.uid), d1_str(&email_like)])?,
        ]);
        let agents_fut = query_online_agents(env, &user.uid);
        let (batch_res, online_agents) = futures_util::join!(batch_fut, agents_fut);
        let results = batch_res?;

        let profiles: Vec<BuildProfileDto> = results
            .first()
            .and_then(|r| r.results::<BuildProfileRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .map(map_profile_row)
            .collect();

        let shared_env: Vec<SharedEnvDto> = results
            .get(1)
            .and_then(|r| r.results::<SharedEnvRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .map(|r| map_shared_env_row(r, &enc_secret))
            .collect();
        set_cached_shared_env_at(shared_env.clone(), now_ms());

        let accessible_notes: std::collections::HashSet<String> = results
            .get(4)
            .and_then(|r| r.results::<NoteAclRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|n| can_read_note_acl(&user, n))
            .map(|n| n.id)
            .collect();

        let k8s_configs: Vec<K8sConfigMetaDto> = results
            .get(2)
            .and_then(|r| r.results::<K8sConfigMetaRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|k| user.role == "admin" || accessible_notes.contains(&k.config_id))
            .map(|k| K8sConfigMetaDto {
                config_id: k.config_id,
                env_id: k.env_id,
                source_type: k.source_type.unwrap_or_else(|| "kubeconfig".to_string()),
                file_name: k.file_name,
                has_content: k.has_content.unwrap_or(0) != 0,
                file_path_hint: k.file_path_hint,
                namespace: k.namespace,
                context: k.context,
                updated_by: k.updated_by,
                updated_at: k.updated_at.unwrap_or(0),
            })
            .collect();

        let shell_commands: Vec<ShellCommandDto> = results
            .get(3)
            .and_then(|r| r.results::<ShellCommandRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .map(map_shell_row)
            .collect();

        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "profiles": profiles,
                "sharedEnv": shared_env,
                "k8sConfigs": k8s_configs,
                "shellCommands": shell_commands,
                "onlineAgents": online_agents,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    // ------------------------------------------------------------------------
    // 4. Profiles CRUD + Pair/Revoke Machine Token
    // ------------------------------------------------------------------------
    if pathname == "/api/build/profiles" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let body: Map<String, Value> = read_json_body(req).await?;
        let now = now_ms();
        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("prof_{}", &generate_id()[..8]));
        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Mặc định")
            .to_string();
        let agent_url = body
            .get("agentUrl")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:17420".to_string());
        let shell = body
            .get("shell")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("auto")
            .to_string();
        let buildkit_plain = body.get("buildkitPlain").and_then(|v| v.as_bool()).unwrap_or(true);
        let max_concurrent = clamp_max_concurrent_runs(body.get("maxConcurrentRuns").and_then(|v| v.as_i64()));
        let auto_deploy_k8s = body.get("autoDeployK8s").and_then(|v| v.as_bool()).unwrap_or(false);
        let default_template_id = body
            .get("defaultTemplateId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let hostname = body
            .get("hostname")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let platform = body
            .get("platform")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let config_bindings_json = body
            .get("configBindings")
            .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string()))
            .unwrap_or_else(|| "{}".to_string());
        let ui_prefs_json = body
            .get("uiPrefs")
            .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string()))
            .unwrap_or_else(|| "{}".to_string());
        let is_default = body.get("isDefault").and_then(|v| v.as_bool()).unwrap_or(false);

        db.prepare(
            "INSERT INTO build_profiles (
                id, user_id, name, agent_url, shell, buildkit_plain, max_concurrent_runs,
                auto_deploy_k8s, default_template_id, hostname, platform, machine_token_hash,
                config_bindings_json, ui_prefs_json, is_default, last_seen_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&user.uid),
            d1_str(&name),
            d1_str(&agent_url),
            d1_str(&shell),
            d1_bool(buildkit_plain),
            d1_i64(max_concurrent),
            d1_bool(auto_deploy_k8s),
            d1_opt_str(default_template_id.as_deref()),
            d1_opt_str(hostname.as_deref()),
            d1_opt_str(platform.as_deref()),
            d1_str(&config_bindings_json),
            d1_str(&ui_prefs_json),
            d1_bool(is_default),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let row = db
            .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
            .bind(&[d1_str(&id), d1_str(&user.uid)])?
            .first::<BuildProfileRow>(None)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to load created profile".to_string()))?;
        return Ok(Some(json_response(
            &serde_json::json!({ "profile": map_profile_row(row) }),
            201,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/build/profiles/") {
        if let Some(raw_id) = rest.strip_suffix("/pair-token") {
            if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Post {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let profile_id = decode_uri_component(raw_id);
                let existing = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Profile not found".to_string()))?;
                let raw_token = generate_machine_token()?;
                let token_hash = sha256_hex(&raw_token);
                let now = now_ms();
                db.prepare("UPDATE build_profiles SET machine_token_hash = ?, updated_at = ? WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&token_hash), d1_i64(now), d1_str(&profile_id), d1_str(&user.uid)])?
                    .run()
                    .await?;
                kick_online_agent(env, &user.uid, &existing.id).await;
                return Ok(Some(json_response_with_headers(
                    &serde_json::json!({
                        "profileId": existing.id,
                        "profileName": existing.name,
                        "machineToken": raw_token,
                    }),
                    200,
                    &[("Cache-Control", "no-store")],
                )?));
            }
        }

        if let Some(raw_id) = rest.strip_suffix("/revoke-token") {
            if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Post {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let profile_id = decode_uri_component(raw_id);
                let exists = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?;
                if exists.is_none() {
                    return Err(AppError::NotFound("Profile not found".to_string()));
                }
                let now = now_ms();
                db.prepare("UPDATE build_profiles SET machine_token_hash = NULL, updated_at = ? WHERE id = ? AND user_id = ?")
                    .bind(&[d1_i64(now), d1_str(&profile_id), d1_str(&user.uid)])?
                    .run()
                    .await?;
                kick_online_agent(env, &user.uid, &profile_id).await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "profileId": profile_id }),
                    200,
                )?));
            }
        }

        if !rest.is_empty() && !rest.contains('/') {
            let profile_id = decode_uri_component(rest);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;

            if method == Method::Patch {
                let existing = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Profile not found".to_string()))?;
                let body: Map<String, Value> = read_json_body(req).await?;
                let name = body
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or(existing.name);
                let agent_url = body
                    .get("agentUrl")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().trim_end_matches('/').to_string())
                    .filter(|s| !s.is_empty())
                    .or(existing.agent_url)
                    .unwrap_or_else(|| "http://127.0.0.1:17420".to_string());
                let shell = body
                    .get("shell")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .or(existing.shell)
                    .unwrap_or_else(|| "auto".to_string());
                let buildkit_plain = body
                    .get("buildkitPlain")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.buildkit_plain.unwrap_or(1) != 0);
                let max_concurrent = if body.contains_key("maxConcurrentRuns") {
                    clamp_max_concurrent_runs(body.get("maxConcurrentRuns").and_then(|v| v.as_i64()))
                } else {
                    clamp_max_concurrent_runs(existing.max_concurrent_runs)
                };
                let auto_deploy_k8s = body
                    .get("autoDeployK8s")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.auto_deploy_k8s.unwrap_or(0) != 0);
                let default_template_id = if body.contains_key("defaultTemplateId") {
                    body.get("defaultTemplateId")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.default_template_id
                };
                let hostname = if body.contains_key("hostname") {
                    body.get("hostname")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.hostname
                };
                let platform = if body.contains_key("platform") {
                    body.get("platform")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.platform
                };
                let config_bindings_json = if let Some(v) = body.get("configBindings") {
                    serde_json::to_string(v)?
                } else {
                    existing.config_bindings_json.unwrap_or_else(|| "{}".to_string())
                };
                let ui_prefs_json = if let Some(v) = body.get("uiPrefs") {
                    serde_json::to_string(v)?
                } else {
                    existing.ui_prefs_json.unwrap_or_else(|| "{}".to_string())
                };
                let is_default = body
                    .get("isDefault")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.is_default.unwrap_or(0) != 0);
                let now = now_ms();

                db.prepare(
                    "UPDATE build_profiles SET
                        name = ?, agent_url = ?, shell = ?, buildkit_plain = ?, max_concurrent_runs = ?,
                        auto_deploy_k8s = ?, default_template_id = ?, hostname = ?, platform = ?,
                        config_bindings_json = ?, ui_prefs_json = ?, is_default = ?, updated_at = ?
                     WHERE id = ? AND user_id = ?",
                )
                .bind(&[
                    d1_str(&name),
                    d1_str(&agent_url),
                    d1_str(&shell),
                    d1_bool(buildkit_plain),
                    d1_i64(max_concurrent),
                    d1_bool(auto_deploy_k8s),
                    d1_opt_str(default_template_id.as_deref()),
                    d1_opt_str(hostname.as_deref()),
                    d1_opt_str(platform.as_deref()),
                    d1_str(&config_bindings_json),
                    d1_str(&ui_prefs_json),
                    d1_bool(is_default),
                    d1_i64(now),
                    d1_str(&profile_id),
                    d1_str(&user.uid),
                ])?
                .run()
                .await?;

                let updated = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?
                    .map(map_profile_row);
                return Ok(Some(json_response(
                    &serde_json::json!({ "profile": updated }),
                    200,
                )?));
            }

            if method == Method::Delete {
                let existing = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?;
                if existing.is_none() {
                    return Err(AppError::NotFound("Profile not found".to_string()));
                }
                db.prepare("DELETE FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .run()
                    .await?;
                kick_online_agent(env, &user.uid, &profile_id).await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "id": profile_id }),
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 5. Shared Global Env (buildTool users write/update; Admin deletes & downgrades is_secret)
    // ------------------------------------------------------------------------
    if let Some(raw_key) = pathname.strip_prefix("/api/build/env/") {
        if !raw_key.is_empty() && !raw_key.contains('/') {
            let env_key = decode_uri_component(raw_key).trim().to_ascii_uppercase();
            if !is_valid_env_key(&env_key) {
                return Err(AppError::BadRequest(
                    "Tên biến Env không hợp lệ (chỉ A-Z, 0-9, _, bắt đầu bằng chữ cái hoặc _)."
                        .to_string(),
                ));
            }

            if method == Method::Put {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let body: Map<String, Value> = read_json_body(req).await?;
                let existing = db
                    .prepare("SELECT * FROM build_shared_env WHERE env_key = ?")
                    .bind(&[d1_str(&env_key)])?
                    .first::<SharedEnvRow>(None)
                    .await?;
                let existing_is_secret = existing
                    .as_ref()
                    .map(|r| r.is_secret.unwrap_or(0) != 0)
                    .unwrap_or(false);
                let requested_is_secret = body
                    .get("isSecret")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing_is_secret);
                validate_shared_env_update(
                    existing_is_secret,
                    requested_is_secret,
                    user.role == "admin",
                )?;

                let raw_value = body
                    .get("value")
                    .or_else(|| body.get("envValue"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let description = body
                    .get("description")
                    .and_then(|v| v.as_str())
                    .unwrap_or(
                        existing
                            .as_ref()
                            .and_then(|r| r.description.as_deref())
                            .unwrap_or(""),
                    )
                    .to_string();
                let enc_secret = get_k8s_enc_secret(env)?;
                let stored_value = if requested_is_secret {
                    encrypt_secret(&raw_value, &enc_secret)?
                } else {
                    raw_value.clone()
                };
                let now = now_ms();
                let created_at = existing.as_ref().and_then(|r| r.created_at).unwrap_or(now);
                let updated_by = if !user.email.is_empty() {
                    user.email.clone()
                } else {
                    user.uid.clone()
                };

                db.prepare(
                    "INSERT INTO build_shared_env (env_key, env_value, is_secret, description, updated_by, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(env_key) DO UPDATE SET
                       env_value = excluded.env_value,
                       is_secret = excluded.is_secret,
                       description = excluded.description,
                       updated_by = excluded.updated_by,
                       updated_at = excluded.updated_at",
                )
                .bind(&[
                    d1_str(&env_key),
                    d1_str(&stored_value),
                    d1_bool(requested_is_secret),
                    d1_str(&description),
                    d1_str(&updated_by),
                    d1_i64(created_at),
                    d1_i64(now),
                ])?
                .run()
                .await?;
                invalidate_shared_env_cache();
                notify_user_build_hub(
                    env,
                    &user.uid,
                    &serde_json::json!({ "type": "shared_env_changed", "envKey": &env_key }),
                )
                .await;

                return Ok(Some(json_response(
                    &serde_json::json!({
                        "env": SharedEnvDto {
                            env_key,
                            env_value: raw_value,
                            is_secret: requested_is_secret,
                            has_decrypt_error: false,
                            description,
                            updated_by: Some(updated_by),
                            created_at,
                            updated_at: now,
                        }
                    }),
                    200,
                )?));
            }

            if method == Method::Delete {
                let admin = authenticate(req, env, false, true, true).await?;
                db.prepare("DELETE FROM build_shared_env WHERE env_key = ?")
                    .bind(&[d1_str(&env_key)])?
                    .run()
                    .await?;
                invalidate_shared_env_cache();
                notify_user_build_hub(
                    env,
                    &admin.uid,
                    &serde_json::json!({ "type": "shared_env_changed", "envKey": &env_key, "deleted": true }),
                )
                .await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "envKey": env_key }),
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 6. Cloud K8s Configs (Admin write; buildTool + note read ACL for material fallback)
    // ------------------------------------------------------------------------
    if let Some(rest) = pathname.strip_prefix("/api/build/k8s-configs/") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() == 3 && parts[2] == "material" && method == Method::Post {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;
            let config_id = decode_uri_component(parts[0]);
            let env_id = decode_uri_component(parts[1]);
            check_config_read_access(&db, &user, &config_id).await?;
            let payload = load_k8s_material_payload(&db, env, &config_id, &env_id).await?;
            return Ok(Some(json_response_with_headers(
                &payload,
                200,
                &[("Cache-Control", "no-store")],
            )?));
        }

        if parts.len() == 2 {
            let config_id = decode_uri_component(parts[0]);
            let env_id = decode_uri_component(parts[1]);
            if !config_id.is_empty() && !env_id.is_empty() {
                if method == Method::Put {
                    let admin = authenticate(req, env, false, true, true).await?;
                    let body: Map<String, Value> = read_json_body(req).await?;
                    let source_type = body
                        .get("sourceType")
                        .and_then(|v| v.as_str())
                        .filter(|s| matches!(*s, "kubeconfig" | "manifest" | "web-api"))
                        .unwrap_or("kubeconfig")
                        .to_string();
                    let file_name = body
                        .get("fileName")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let file_path_hint = body
                        .get("filePathHint")
                        .or_else(|| body.get("path"))
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let namespace = body
                        .get("namespace")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let context = body
                        .get("context")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let raw_content = body
                        .get("fileContent")
                        .or_else(|| body.get("token"))
                        .and_then(|v| v.as_str());
                    if let Some(c) = raw_content {
                        if c.len() > MAX_K8S_UPLOAD_BYTES {
                            return Err(AppError::BadRequest(
                                "File Kubeconfig/YAML vượt quá giới hạn 512 KB.".to_string(),
                            ));
                        }
                    }

                    let existing = db
                        .prepare("SELECT file_content_enc FROM build_k8s_configs WHERE config_id = ? AND env_id = ?")
                        .bind(&[d1_str(&config_id), d1_str(&env_id)])?
                        .first::<K8sConfigFullRow>(None)
                        .await?;
                    let enc_secret = get_k8s_enc_secret(env)?;
                    let file_content_enc = match raw_content {
                        Some(c) if !c.trim().is_empty() => Some(encrypt_secret(c, &enc_secret)?),
                        Some(_) => None,
                        None => existing.and_then(|r| r.file_content_enc),
                    };
                    let has_content = file_content_enc
                        .as_deref()
                        .map(|s| !s.trim().is_empty())
                        .unwrap_or(false);
                    let now = now_ms();
                    let updated_by = if !admin.email.is_empty() {
                        admin.email.clone()
                    } else {
                        admin.uid.clone()
                    };

                    db.prepare(
                        "INSERT INTO build_k8s_configs (config_id, env_id, source_type, file_name, file_content_enc, file_path_hint, namespace, context, updated_by, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                         ON CONFLICT(config_id, env_id) DO UPDATE SET
                           source_type = excluded.source_type,
                           file_name = excluded.file_name,
                           file_content_enc = excluded.file_content_enc,
                           file_path_hint = excluded.file_path_hint,
                           namespace = excluded.namespace,
                           context = excluded.context,
                           updated_by = excluded.updated_by,
                           updated_at = excluded.updated_at",
                    )
                    .bind(&[
                        d1_str(&config_id),
                        d1_str(&env_id),
                        d1_str(&source_type),
                        d1_opt_str(file_name.as_deref()),
                        d1_opt_str(file_content_enc.as_deref()),
                        d1_opt_str(file_path_hint.as_deref()),
                        d1_opt_str(namespace.as_deref()),
                        d1_opt_str(context.as_deref()),
                        d1_str(&updated_by),
                        d1_i64(now),
                    ])?
                    .run()
                    .await?;

                    broadcast_build_template_event(
                        env,
                        &config_id,
                        &serde_json::json!({
                            "type": "template_version_updated",
                            "noteId": &config_id,
                            "reason": "k8s-config-updated",
                            "envId": &env_id,
                            "updatedAt": now,
                        }),
                    )
                    .await;

                    return Ok(Some(json_response(
                        &serde_json::json!({
                            "config": K8sConfigMetaDto {
                                config_id,
                                env_id,
                                source_type,
                                file_name,
                                has_content,
                                file_path_hint,
                                namespace,
                                context,
                                updated_by: Some(updated_by),
                                updated_at: now,
                            }
                        }),
                        200,
                    )?));
                }

                if method == Method::Delete {
                    let _admin = authenticate(req, env, false, true, true).await?;
                    db.prepare("DELETE FROM build_k8s_configs WHERE config_id = ? AND env_id = ?")
                        .bind(&[d1_str(&config_id), d1_str(&env_id)])?
                        .run()
                        .await?;
                    broadcast_build_template_event(
                        env,
                        &config_id,
                        &serde_json::json!({
                            "type": "template_version_updated",
                            "noteId": &config_id,
                            "reason": "k8s-config-deleted",
                            "envId": &env_id,
                            "updatedAt": now_ms(),
                        }),
                    )
                    .await;
                    return Ok(Some(json_response(
                        &serde_json::json!({ "ok": true, "configId": config_id, "envId": env_id }),
                        200,
                    )?));
                }
            }
        }
    }

    // ------------------------------------------------------------------------
    // 7. Saved Shell / API (curl) Library
    // ------------------------------------------------------------------------
    if pathname == "/api/build/shell-commands" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let res = db
            .prepare(
                "SELECT * FROM build_shell_commands
                 WHERE scope = 'shared' OR (scope = 'personal' AND user_id = ?)
                 ORDER BY is_pinned DESC, updated_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?;
        let commands: Vec<ShellCommandDto> = res
            .results::<ShellCommandRow>()?
            .into_iter()
            .map(map_shell_row)
            .collect();
        return Ok(Some(json_response(
            &serde_json::json!({ "commands": commands }),
            200,
        )?));
    }

    if pathname == "/api/build/shell-commands" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let body: Map<String, Value> = read_json_body(req).await?;
        let command = body
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if command.is_empty() {
            return Err(AppError::BadRequest("Nội dung lệnh trống.".to_string()));
        }
        if command.len() > MAX_SHELL_COMMAND_BYTES {
            return Err(AppError::BadRequest(
                "Nội dung lệnh vượt quá giới hạn 16 KB.".to_string(),
            ));
        }
        let scope = match body.get("scope").and_then(|v| v.as_str()) {
            Some("shared") => "shared",
            _ => "personal",
        };
        let kind = match body.get("kind").and_then(|v| v.as_str()) {
            Some("curl") => "curl",
            _ => "shell",
        };
        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Lệnh mới")
            .to_string();
        let group_tag = body
            .get("groupTag")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "GENERAL".to_string());
        let cwd_override = body
            .get("cwdOverride")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let is_pinned = body.get("isPinned").and_then(|v| v.as_bool()).unwrap_or(false);
        let id = generate_id();
        let owner_name = user_display_name(&user);
        let now = now_ms();

        db.prepare(
            "INSERT INTO build_shell_commands (
                id, scope, user_id, owner_name, name, group_tag, kind, command, cwd_override,
                is_pinned, last_status, last_duration_ms, last_run_at, history_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '[]', ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(scope),
            d1_str(&user.uid),
            d1_str(&owner_name),
            d1_str(&name),
            d1_str(&group_tag),
            d1_str(kind),
            d1_str(&command),
            d1_opt_str(cwd_override.as_deref()),
            d1_bool(is_pinned),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let row = db
            .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
            .bind(&[d1_str(&id)])?
            .first::<ShellCommandRow>(None)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to load created command".to_string()))?;
        return Ok(Some(json_response(
            &serde_json::json!({ "command": map_shell_row(row) }),
            201,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/build/shell-commands/") {
        if let Some(raw_id) = rest.strip_suffix("/record-run") {
            if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Post {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let cmd_id = decode_uri_component(raw_id);
                let existing = db
                    .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
                    .bind(&[d1_str(&cmd_id)])?
                    .first::<ShellCommandRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Command not found".to_string()))?;
                if existing.scope == "personal" && existing.user_id != user.uid {
                    return Err(AppError::Forbidden("Forbidden".to_string()));
                }
                let body: Map<String, Value> = read_json_body(req).await?;
                let status_str = body
                    .get("status")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("done")
                    .to_string();
                let duration_ms = body.get("durationMs").and_then(|v| v.as_i64()).unwrap_or(0);
                let machine_name = body
                    .get("machineName")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let raw_snippet = body.get("snippet").and_then(|v| v.as_str()).unwrap_or("");
                let shared_envs = load_shared_env_cached(&db, env).await?;
                let secret_values: Vec<String> = shared_envs
                    .into_iter()
                    .filter(|e| e.is_secret && !e.env_value.is_empty())
                    .map(|e| e.env_value)
                    .collect();
                let snippet = mask_and_trim_history_snippet(raw_snippet, &secret_values);
                let now = now_ms();

                let mut history: Vec<Value> =
                    safe_json_parse(existing.history_json.as_deref(), Vec::new());
                history.insert(
                    0,
                    serde_json::json!({
                        "ranAt": now,
                        "status": &status_str,
                        "durationMs": duration_ms,
                        "machineName": machine_name,
                        "ranBy": user_display_name(&user),
                        "snippet": snippet,
                    }),
                );
                history.truncate(MAX_HISTORY_ENTRIES);
                let history_json = serde_json::to_string(&history)?;

                db.prepare(
                    "UPDATE build_shell_commands
                     SET last_status = ?, last_duration_ms = ?, last_run_at = ?, history_json = ?
                     WHERE id = ?",
                )
                .bind(&[
                    d1_str(&status_str),
                    d1_i64(duration_ms),
                    d1_i64(now),
                    d1_str(&history_json),
                    d1_str(&cmd_id),
                ])?
                .run()
                .await?;

                return Ok(Some(json_response(
                    &serde_json::json!({
                        "ok": true,
                        "lastStatus": status_str,
                        "lastDurationMs": duration_ms,
                        "lastRunAt": now,
                        "history": history,
                    }),
                    200,
                )?));
            }
        }

        if !rest.is_empty() && !rest.contains('/') {
            let cmd_id = decode_uri_component(rest);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;
            let existing = db
                .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
                .bind(&[d1_str(&cmd_id)])?
                .first::<ShellCommandRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Command not found".to_string()))?;

            let can_modify = if existing.scope == "personal" {
                existing.user_id == user.uid
            } else {
                existing.user_id == user.uid || user.role == "admin"
            };
            if !can_modify {
                return Err(AppError::Forbidden(
                    "Bạn không có quyền sửa/xoá lệnh này.".to_string(),
                ));
            }

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let next_scope = match body.get("scope").and_then(|v| v.as_str()) {
                    Some("shared") => "shared".to_string(),
                    Some("personal") => "personal".to_string(),
                    _ => existing.scope.clone(),
                };
                let next_kind = match body.get("kind").and_then(|v| v.as_str()) {
                    Some("curl") => "curl".to_string(),
                    Some("shell") => "shell".to_string(),
                    _ => existing.kind.clone(),
                };
                let next_command = body
                    .get("command")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .unwrap_or(existing.command);
                if next_command.is_empty() || next_command.len() > MAX_SHELL_COMMAND_BYTES {
                    return Err(AppError::BadRequest(
                        "Nội dung lệnh phải từ 1 byte đến 16 KB.".to_string(),
                    ));
                }
                let next_name = body
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or(existing.name);
                let next_group = body
                    .get("groupTag")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_ascii_uppercase())
                    .filter(|s| !s.is_empty())
                    .or(existing.group_tag)
                    .unwrap_or_else(|| "GENERAL".to_string());
                let next_cwd = if body.contains_key("cwdOverride") {
                    body.get("cwdOverride")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.cwd_override
                };
                let next_pinned = body
                    .get("isPinned")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.is_pinned.unwrap_or(0) != 0);
                let now = now_ms();

                db.prepare(
                    "UPDATE build_shell_commands SET
                        scope = ?, name = ?, group_tag = ?, kind = ?, command = ?,
                        cwd_override = ?, is_pinned = ?, updated_at = ?
                     WHERE id = ?",
                )
                .bind(&[
                    d1_str(&next_scope),
                    d1_str(&next_name),
                    d1_str(&next_group),
                    d1_str(&next_kind),
                    d1_str(&next_command),
                    d1_opt_str(next_cwd.as_deref()),
                    d1_bool(next_pinned),
                    d1_i64(now),
                    d1_str(&cmd_id),
                ])?
                .run()
                .await?;

                let updated = db
                    .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
                    .bind(&[d1_str(&cmd_id)])?
                    .first::<ShellCommandRow>(None)
                    .await?
                    .map(map_shell_row);
                return Ok(Some(json_response(
                    &serde_json::json!({ "command": updated }),
                    200,
                )?));
            }

            if method == Method::Delete {
                db.prepare("DELETE FROM build_shell_commands WHERE id = ?")
                    .bind(&[d1_str(&cmd_id)])?
                    .run()
                    .await?;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "id": cmd_id }),
                    200,
                )?));
            }
        }
    }

    // Keep try_authenticate lint clean if needed
    let _ = try_authenticate;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_shared_env_update_blocks_non_admin_secret_downgrade() {
        assert!(validate_shared_env_update(true, false, false).is_err());
        assert!(validate_shared_env_update(true, true, false).is_ok());
        assert!(validate_shared_env_update(false, true, false).is_ok());
        assert!(validate_shared_env_update(true, false, true).is_ok());
    }

    #[test]
    fn test_env_key_validation_and_concurrency_clamp() {
        assert!(is_valid_env_key("REGISTRY"));
        assert!(is_valid_env_key("_PRIVATE_TOKEN_2"));
        assert!(!is_valid_env_key(""));
        assert!(!is_valid_env_key("1ABC"));
        assert!(!is_valid_env_key("lower_case"));
        assert!(!is_valid_env_key("BAD-KEY"));
        assert_eq!(clamp_max_concurrent_runs(None), 2);
        assert_eq!(clamp_max_concurrent_runs(Some(0)), 1);
        assert_eq!(clamp_max_concurrent_runs(Some(99)), 8);
        assert_eq!(clamp_max_concurrent_runs(Some(4)), 4);
    }

    #[test]
    fn test_mask_and_trim_history_snippet_redacts_secrets_and_caps_4kb() {
        let long_body = format!("Authorization: Bearer super_secret_999 {}", "x".repeat(5000));
        let masked = mask_and_trim_history_snippet(&long_body, &["super_secret_999".to_string()]);
        assert!(!masked.contains("super_secret_999"));
        assert!(masked.contains("••••••"));
        assert!(masked.len() <= MAX_HISTORY_SNIPPET_BYTES + 4);
    }

    #[test]
    fn test_versions_etag_matches_updated_at() {
        let e1 = make_weak_etag(&build_versions_etag_seed("note-1", 1000));
        let e2 = make_weak_etag(&build_versions_etag_seed("note-1", 1000));
        let e3 = make_weak_etag(&build_versions_etag_seed("note-1", 1001));
        assert_eq!(e1, e2);
        assert_ne!(e1, e3);
        assert!(is_etag_match(Some(&e1), &e2));
        assert!(!is_etag_match(Some(&e1), &e3));
    }

    #[test]
    fn test_shared_env_cache_ttl_and_invalidation() {
        invalidate_shared_env_cache();
        let sample = vec![SharedEnvDto {
            env_key: "API_URL".to_string(),
            env_value: "https://example.com".to_string(),
            is_secret: false,
            has_decrypt_error: false,
            description: String::new(),
            updated_by: None,
            created_at: 1,
            updated_at: 1,
        }];
        set_cached_shared_env_at(sample, 1000);
        assert!(get_cached_shared_env_at(1000 + SHARED_ENV_CACHE_TTL_MS - 1).is_some());
        assert!(get_cached_shared_env_at(1000 + SHARED_ENV_CACHE_TTL_MS + 1).is_none());
        set_cached_shared_env_at(vec![], 2000);
        invalidate_shared_env_cache();
        assert!(get_cached_shared_env_at(2001).is_none());
    }
}
