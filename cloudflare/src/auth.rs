use std::cell::RefCell;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use worker::{D1Database, Env, Method, Request, RequestInit, Response};

use crate::crypto::{
    encrypt_if_plaintext_with_aad, generate_temp_password, get_app_enc_keys, hash_password_async,
    sign_jwt, sign_ws_ticket, verify_jwt, verify_password_async, verify_ws_ticket,
    PRIMARY_ADMIN_EMAIL, WS_TICKET_TTL_SECONDS,
};
use crate::domain::{
    apply_permissions_map, generate_id, is_valid_signup_email, map_user_row, normalize_email,
    AuthUser, CountRow, UserPermissions, UserRow,
};
use crate::error::AppError;
use crate::http::{
    d1_i64, d1_opt_str, d1_str, decode_uri_component, etag_json_response, json_response,
    json_response_with_headers, now_ms, read_json_body,
};
use crate::storage::compute_storage_quota;

pub const USER_CACHE_TTL_MS: i64 = 5_000;
const MAX_PASSWORD_BYTES: usize = 256;
const MIN_PASSWORD_CHARS: usize = 8;
const MAX_PREFERENCES_BYTES: usize = 65_536;
const ALLOWED_PREF_SECTIONS: &[&str] = &[
    "ui",
    "workspaceNav",
    "notes",
    "storage",
    "build",
    "podApi",
    "logs",
    "ai",
    "skills",
];

fn is_allowed_while_must_change_password(pathname: &str) -> bool {
    matches!(
        pathname,
        "/api/auth/me" | "/api/auth/change-password" | "/api/auth/logout" | "/api/preferences"
    )
}

pub fn merge_user_preferences(
    existing: &Map<String, Value>,
    patch: &Map<String, Value>,
) -> Result<Map<String, Value>, AppError> {
    let mut merged = existing.clone();
    for (section, val) in patch {
        if !ALLOWED_PREF_SECTIONS.contains(&section.as_str()) {
            continue;
        }
        match val {
            Value::Null => {
                merged.remove(section);
            }
            Value::Object(section_patch) => {
                let mut target_obj = merged
                    .get(section)
                    .and_then(|v| v.as_object())
                    .cloned()
                    .unwrap_or_default();
                for (k, v) in section_patch {
                    if k.is_empty() || k.len() > 80 {
                        continue;
                    }
                    if v.is_null() {
                        target_obj.remove(k);
                    } else {
                        target_obj.insert(k.clone(), v.clone());
                    }
                }
                merged.insert(section.clone(), Value::Object(target_obj));
            }
            _ => {
                return Err(AppError::BadRequest(format!(
                    "Preference section '{section}' must be an object or null"
                )));
            }
        }
    }
    let serialized = serde_json::to_string(&merged)?;
    if serialized.len() > MAX_PREFERENCES_BYTES {
        return Err(AppError::PayloadTooLarge(
            "User preferences exceed 64 KB limit".to_string(),
        ));
    }
    Ok(merged)
}

struct CachedUser {
    user: AuthUser,
    exp: i64,
}

thread_local! {
    static USER_CACHE: RefCell<HashMap<String, CachedUser>> = RefCell::new(HashMap::new());
    static AUTH_RATE_LIMIT: RefCell<HashMap<String, Vec<i64>>> = RefCell::new(HashMap::new());
}

fn check_rate_limit(key: &str, max_attempts: usize, window_ms: i64) -> Result<(), AppError> {
    let now = now_ms();
    let allowed = AUTH_RATE_LIMIT.with(|rl| {
        let mut map = rl.borrow_mut();
        if map.len() > 2048 {
            map.retain(|_, v| {
                v.retain(|&ts| now.saturating_sub(ts) < window_ms);
                !v.is_empty()
            });
            if map.len() > 2048 {
                let mut keys_with_oldest: Vec<(String, i64)> = map
                    .iter()
                    .map(|(k, v)| (k.clone(), v.iter().copied().max().unwrap_or(0)))
                    .collect();
                keys_with_oldest.sort_by_key(|(_, ts)| *ts);
                for (k, _) in keys_with_oldest.into_iter().take(512) {
                    map.remove(&k);
                }
            }
        }
        let entries = map.entry(key.to_string()).or_default();
        entries.retain(|&ts| now.saturating_sub(ts) < window_ms);
        if entries.len() >= max_attempts {
            return false;
        }
        entries.push(now);
        true
    });
    if !allowed {
        return Err(AppError::TooManyRequests(
            "Quá nhiều lần thử. Vui lòng chờ vài phút rồi thử lại.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) async fn check_rate_limit_distributed(
    env: &Env,
    key: &str,
    max_attempts: usize,
    window_ms: i64,
) -> Result<(), AppError> {
    #[cfg(target_arch = "wasm32")]
    {
        if let Ok(ns) = env.durable_object("CHAT_ROOM") {
            let room_name = format!("rate-limit:{key}");
            if let Ok(stub) = ns.get_by_name(&room_name) {
                let mut init = RequestInit::new();
                init.with_method(Method::Post);
                let payload = serde_json::json!({
                    "maxAttempts": max_attempts,
                    "windowMs": window_ms,
                })
                .to_string();
                init.with_body(Some(worker::wasm_bindgen::JsValue::from_str(&payload)));
                if let Ok(do_req) = Request::new_with_init("https://do/rate-limit", &init) {
                    if let Ok(mut resp) = stub.fetch_with_request(do_req).await {
                        if resp.status_code() == 200 {
                            if let Ok(val) = resp.json::<Value>().await {
                                let allowed = val
                                    .get("allowed")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(true);
                                if !allowed {
                                    return Err(AppError::TooManyRequests(
                                        "Quá nhiều lần thử. Vui lòng chờ vài phút rồi thử lại."
                                            .to_string(),
                                    ));
                                }
                                return Ok(());
                            }
                        }
                    }
                }
            }
        }
    }
    let _ = env;
    check_rate_limit(key, max_attempts, window_ms)
}

pub(crate) fn client_ip(req: &Request) -> String {
    req.headers()
        .get("CF-Connecting-IP")
        .ok()
        .flatten()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

async fn kick_user_sessions(env: &Env, uid: &str) {
    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return;
    };
    for room in [format!("user-events:{uid}"), format!("build-hub:{uid}")] {
        if let Ok(stub) = ns.get_by_name(&room) {
            let mut init = RequestInit::new();
            init.with_method(Method::Post);
            if let Ok(do_req) = Request::new_with_init("https://do/kick-all", &init) {
                let _ = stub.fetch_with_request(do_req).await;
            }
        }
    }
}

fn sanitize_user_for_admin_list(mut user: AuthUser) -> AuthUser {
    user.gemini_api_key = None;
    user.preferences.clear();
    user.preferences_updated_at = 0;
    user
}

fn sanitize_user_for_client(mut user: AuthUser) -> AuthUser {
    user.gemini_api_key = None;
    user
}

pub fn invalidate_user_cache(uid: Option<&str>) {
    USER_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        match uid {
            Some(id) => {
                map.remove(id);
            }
            None => map.clear(),
        }
    });
}

pub(crate) fn get_jwt_secret(env: &Env) -> Result<String, AppError> {
    let secret = env
        .secret("JWT_SECRET")
        .or_else(|_| env.var("JWT_SECRET"))
        .map(|s| s.to_string())
        .unwrap_or_default();
    let trimmed = secret.trim().to_string();
    if trimmed.is_empty() {
        return Err(AppError::Internal(
            "Server misconfiguration: JWT_SECRET is not set".to_string(),
        ));
    }
    Ok(trimmed)
}

pub fn extract_bearer_token(req: &Request, allow_query_token: bool) -> Option<String> {
    if let Ok(Some(auth)) = req.headers().get("Authorization") {
        if let Some(rest) = auth.strip_prefix("Bearer ") {
            let token = rest.trim();
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
    }
    if allow_query_token {
        if let Ok(url) = req.url() {
            for (k, v) in url.query_pairs() {
                if k == "token" {
                    let token = v.trim();
                    if !token.is_empty() {
                        return Some(token.to_string());
                    }
                }
            }
        }
    }
    None
}

pub async fn load_cached_user_by_uid(
    env: &Env,
    uid: &str,
) -> Result<Option<AuthUser>, AppError> {
    let now = now_ms();
    let cached_user = USER_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        if let Some(entry) = map.get(uid) {
            if entry.exp > now {
                return Some(entry.user.clone());
            }
            map.remove(uid);
        }
        None
    });

    if let Some(u) = cached_user {
        return Ok(Some(u));
    }

    let db = env.d1("DB")?;
    let Some(row) = db
        .prepare("SELECT * FROM users WHERE uid = ?")
        .bind(&[d1_str(uid)])?
        .first::<UserRow>(None)
        .await?
    else {
        return Ok(None);
    };
    let mapped = map_user_row(row);
    USER_CACHE.with(|cache| {
        let mut map = cache.borrow_mut();
        if map.len() > 256 {
            map.clear();
        }
        map.insert(
            uid.to_string(),
            CachedUser {
                user: mapped.clone(),
                exp: now + USER_CACHE_TTL_MS,
            },
        );
    });
    Ok(Some(mapped))
}

fn resolve_primary_admin_email(env: &Env) -> String {
    env.var("PRIMARY_ADMIN_EMAIL")
        .ok()
        .map(|v| normalize_email(Some(&v.to_string())))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| PRIMARY_ADMIN_EMAIL.to_string())
}

pub fn extract_query_param(req: &Request, name: &str) -> Option<String> {
    let url = req.url().ok()?;
    for (k, v) in url.query_pairs() {
        if k == name {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub(crate) async fn load_user_uncached(env: &Env, uid: &str) -> Result<Option<AuthUser>, AppError> {
    let db = env.d1("DB")?;
    let Some(row) = db
        .prepare("SELECT * FROM users WHERE uid = ?")
        .bind(&[d1_str(uid)])?
        .first::<UserRow>(None)
        .await?
    else {
        return Ok(None);
    };
    Ok(Some(map_user_row(row)))
}

fn should_bypass_user_cache(pathname: &str, require_privileged: bool) -> bool {
    require_privileged
        || pathname.starts_with("/api/admin/")
        || pathname.starts_with("/api/workspace/")
        || pathname == "/api/auth/change-password"
        || pathname == "/api/auth/logout"
}

pub fn validate_staff_user_mutation(
    actor: &AuthUser,
    target_role: &str,
    target_is_primary: bool,
    requested_role: Option<&str>,
    is_delete: bool,
) -> Result<String, AppError> {
    if !actor.is_staff() {
        return Err(AppError::Forbidden("Staff access required".to_string()));
    }
    if target_is_primary && !actor.is_admin() {
        return Err(AppError::Forbidden(
            "Cannot modify primary admin account".to_string(),
        ));
    }
    if target_is_primary && is_delete {
        return Err(AppError::Forbidden(
            "Cannot delete primary admin".to_string(),
        ));
    }
    let normalized_target = match target_role {
        "admin" => "admin",
        "sub_admin" => "sub_admin",
        _ => "user",
    };
    if actor.is_sub_admin() {
        if matches!(normalized_target, "admin" | "sub_admin") {
            return Err(AppError::Forbidden(
                "Sub-Admin chỉ được quản lý tài khoản User thường.".to_string(),
            ));
        }
        if let Some(req_role) = requested_role {
            if req_role != "user" {
                return Err(AppError::Forbidden(
                    "Chỉ Admin mới có quyền cấp hoặc thay đổi vai trò Admin / Sub-Admin."
                        .to_string(),
                ));
            }
        }
        return Ok("user".to_string());
    }
    let next_role = match requested_role {
        Some("admin") => "admin",
        Some("sub_admin") => "sub_admin",
        Some("user") => "user",
        Some(other) => {
            return Err(AppError::BadRequest(format!(
                "Invalid role '{other}'. Allowed roles: admin, sub_admin, user"
            )));
        }
        None => normalized_target,
    };
    if target_is_primary {
        return Ok("admin".to_string());
    }
    Ok(next_role.to_string())
}

async fn authenticate_inner(
    req: &Request,
    env: &Env,
    allow_query_token: bool,
    require_approved: bool,
    require_admin: bool,
    require_staff: bool,
) -> Result<AuthUser, AppError> {
    let token = extract_bearer_token(req, allow_query_token)
        .ok_or_else(|| AppError::Unauthorized("Missing authentication token".to_string()))?;

    let secret = get_jwt_secret(env)?;
    let claims = verify_jwt(&token, &secret)
        .ok_or_else(|| AppError::Unauthorized("Invalid or expired token".to_string()))?;

    let req_path = req.path();
    let user = if should_bypass_user_cache(&req_path, require_admin || require_staff) {
        load_user_uncached(env, &claims.uid).await?
    } else {
        load_cached_user_by_uid(env, &claims.uid).await?
    }
    .ok_or_else(|| AppError::Unauthorized("User not found".to_string()))?;

    if claims.tv.unwrap_or(1) != user.token_version {
        return Err(AppError::Unauthorized("Session expired or revoked".to_string()));
    }

    if user.must_change_password && !is_allowed_while_must_change_password(&req_path) {
        return Err(AppError::Forbidden(
            "Vui lòng đổi mật khẩu tạm thời trước khi tiếp tục.".to_string(),
        ));
    }

    if require_approved && user.status != "approved" {
        return Err(AppError::Forbidden("Account is not approved".to_string()));
    }
    if require_admin && !user.is_admin() {
        return Err(AppError::Forbidden("Admin access required".to_string()));
    }
    if require_staff && !user.is_staff() {
        return Err(AppError::Forbidden("Staff access required".to_string()));
    }
    Ok(user)
}

pub async fn authenticate(
    req: &Request,
    env: &Env,
    allow_query_token: bool,
    require_approved: bool,
    require_admin: bool,
) -> Result<AuthUser, AppError> {
    authenticate_inner(req, env, allow_query_token, require_approved, require_admin, false).await
}

pub async fn authenticate_staff(
    req: &Request,
    env: &Env,
    allow_query_token: bool,
    require_approved: bool,
) -> Result<AuthUser, AppError> {
    authenticate_inner(req, env, allow_query_token, require_approved, false, true).await
}

/// Authenticate a browser WebSocket upgrade: prefers Authorization header,
/// then short-lived `?ticket=` bound to `pathname`, with temporary `?token=`
/// fallback for zero-downtime rolling deploy.
pub async fn authenticate_ws(
    req: &Request,
    env: &Env,
    pathname: &str,
    require_approved: bool,
) -> Result<AuthUser, AppError> {
    let secret = get_jwt_secret(env)?;
    let claims = if let Some(bearer) = extract_bearer_token(req, false) {
        verify_jwt(&bearer, &secret)
            .ok_or_else(|| AppError::Unauthorized("Invalid or expired token".to_string()))?
    } else if let Some(ticket) = extract_query_param(req, "ticket") {
        verify_ws_ticket(&ticket, &secret, pathname)
            .ok_or_else(|| AppError::Unauthorized("Invalid or expired WebSocket ticket".to_string()))?
    } else if let Some(legacy_token) = extract_query_param(req, "token") {
        verify_jwt(&legacy_token, &secret)
            .ok_or_else(|| AppError::Unauthorized("Invalid or expired token".to_string()))?
    } else {
        return Err(AppError::Unauthorized("Missing authentication token".to_string()));
    };

    let user = load_cached_user_by_uid(env, &claims.uid)
        .await?
        .ok_or_else(|| AppError::Unauthorized("User not found".to_string()))?;

    if claims.tv.unwrap_or(1) != user.token_version {
        return Err(AppError::Unauthorized("Session expired or revoked".to_string()));
    }
    if user.must_change_password {
        return Err(AppError::Forbidden(
            "Vui lòng đổi mật khẩu tạm thời trước khi tiếp tục.".to_string(),
        ));
    }
    if require_approved && user.status != "approved" {
        return Err(AppError::Forbidden("Account is not approved".to_string()));
    }
    Ok(user)
}

pub async fn try_authenticate(
    req: &Request,
    env: &Env,
    allow_query_token: bool,
) -> Option<AuthUser> {
    extract_bearer_token(req, allow_query_token)?;
    authenticate(req, env, allow_query_token, false, false)
        .await
        .ok()
}

fn issue_token(user: &AuthUser, secret: &str) -> Result<String, AppError> {
    sign_jwt(
        &user.uid,
        &user.email,
        &user.role,
        &user.status,
        Some(user.can_upload),
        user.display_name.clone(),
        secret,
        None,
        Some(user.token_version),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginBody {
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    password: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignupBody {
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    display_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordBody {
    #[serde(default)]
    current_password: Option<String>,
    #[serde(default)]
    new_password: Option<String>,
}

#[derive(Deserialize)]
struct ApprovedUserRow {
    uid: String,
    email: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    photo_url: Option<String>,
    #[serde(default)]
    role: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApprovedUserDto {
    uid: String,
    email: String,
    display_name: String,
    #[serde(rename = "photoURL")]
    photo_url: Option<String>,
    role: String,
}

#[derive(Deserialize)]
struct BlobSummaryRow {
    #[serde(default)]
    cnt: Option<i64>,
    #[serde(default)]
    bytes: Option<i64>,
}

#[derive(Deserialize)]
struct RecentBlobRow {
    key: String,
    #[serde(default)]
    size_bytes: Option<i64>,
    #[serde(default)]
    created_at: Option<i64>,
}

fn opt_trimmed_str(map: &Map<String, Value>, key: &str) -> Option<Option<String>> {
    map.get(key).map(|v| {
        v.as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
    })
}

pub(crate) async fn fetch_user_by_uid(db: &D1Database, uid: &str) -> Result<Option<UserRow>, AppError> {
    Ok(db
        .prepare("SELECT * FROM users WHERE uid = ?")
        .bind(&[d1_str(uid)])?
        .first::<UserRow>(None)
        .await?)
}

pub async fn handle_auth_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/auth/login" && method == Method::Post {
        let body: LoginBody = read_json_body(req).await.unwrap_or(LoginBody {
            email: None,
            password: None,
        });
        let email = normalize_email(body.email.as_deref());
        let password = body.password.unwrap_or_default();
        if email.is_empty() || password.is_empty() {
            return Err(AppError::BadRequest(
                "Email and password are required".to_string(),
            ));
        }
        if password.len() > MAX_PASSWORD_BYTES {
            return Err(AppError::BadRequest("Invalid password length".to_string()));
        }
        let ip = client_ip(req);
        check_rate_limit_distributed(env, &format!("login-ip:{ip}"), 30, 5 * 60 * 1000).await?;
        check_rate_limit_distributed(env, &format!("login:{ip}:{email}"), 10, 5 * 60 * 1000).await?;

        let db = env.d1("DB")?;
        let Some(row) = db
            .prepare("SELECT * FROM users WHERE email = ?")
            .bind(&[d1_str(&email)])?
            .first::<UserRow>(None)
            .await?
        else {
            // Equalize timing for non-existent accounts
            let _ = verify_password_async(
                &password,
                "00112233445566778899aabbccddeeff",
                "0000000000000000000000000000000000000000000000000000000000000000",
            )
            .await;
            return Err(AppError::Unauthorized(
                "Invalid email or password".to_string(),
            ));
        };

        let valid = verify_password_async(
            &password,
            row.password_salt.as_deref().unwrap_or(""),
            row.password_hash.as_deref().unwrap_or(""),
        )
        .await;
        if !valid {
            return Err(AppError::Unauthorized(
                "Invalid email or password".to_string(),
            ));
        }

        let user = sanitize_user_for_client(map_user_row(row));
        let token = issue_token(&user, &get_jwt_secret(env)?)?;
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "token": token, "user": user }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/auth/ws-ticket" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        let body: Map<String, Value> = read_json_body(req).await?;
        let ws_path = body
            .get("path")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if ws_path.is_empty()
            || ws_path.len() > 200
            || !ws_path.starts_with("/api/")
            || !ws_path.ends_with("/ws")
            || ws_path.contains('?')
            || ws_path.contains('#')
            || ws_path.contains("..")
        {
            return Err(AppError::BadRequest("Invalid WebSocket path".to_string()));
        }
        let secret = get_jwt_secret(env)?;
        let ticket = sign_ws_ticket(
            &user.uid,
            &user.email,
            &user.role,
            &user.status,
            Some(user.can_upload),
            user.display_name.clone(),
            Some(user.token_version),
            ws_path,
            &secret,
        )?;
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "ticket": ticket,
                "expiresIn": WS_TICKET_TTL_SECONDS,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/auth/logout" && method == Method::Post {
        let user = authenticate(req, env, false, false, false).await?;
        let db = env.d1("DB")?;
        let now = now_ms();
        db.prepare(
            "UPDATE users SET token_version = COALESCE(token_version, 1) + 1, updated_at = ? WHERE uid = ?",
        )
        .bind(&[d1_i64(now), d1_str(&user.uid)])?
        .run()
        .await?;
        invalidate_user_cache(Some(&user.uid));
        kick_user_sessions(env, &user.uid).await;
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "ok": true }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/auth/signup" && method == Method::Post {
        let ip = client_ip(req);
        check_rate_limit_distributed(env, &format!("signup:{ip}"), 5, 10 * 60 * 1000).await?;
        let body: SignupBody = read_json_body(req).await.unwrap_or(SignupBody {
            email: None,
            password: None,
            display_name: None,
        });
        let email = normalize_email(body.email.as_deref());
        let password = body.password.unwrap_or_default();
        let display_name: String = body
            .display_name
            .unwrap_or_default()
            .trim()
            .chars()
            .take(120)
            .collect();
        if !is_valid_signup_email(&email) {
            return Err(AppError::BadRequest("Valid email is required".to_string()));
        }
        if password.len() < MIN_PASSWORD_CHARS || password.len() > MAX_PASSWORD_BYTES {
            return Err(AppError::BadRequest(
                "Password must be between 8 and 256 characters".to_string(),
            ));
        }

        let db = env.d1("DB")?;
        let existing = db
            .prepare("SELECT uid FROM users WHERE email = ?")
            .bind(&[d1_str(&email)])?
            .first::<Value>(None)
            .await?;
        if existing.is_some() {
            return Err(AppError::Conflict("Email already registered".to_string()));
        }

        let now = now_ms();
        let uid = generate_id();
        let is_primary = email == resolve_primary_admin_email(env);
        let role = if is_primary { "admin" } else { "user" };
        let status = if is_primary { "approved" } else { "pending" };
        let final_name = if !display_name.is_empty() {
            display_name
        } else {
            email
                .split('@')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or("User")
                .to_string()
        };
        let (salt_hex, hash_hex) = hash_password_async(&password, None).await?;
        let initial_can_upload: i64 = if is_primary { 1 } else { 0 };
        let initial_perms = if is_primary {
            UserPermissions::all_true()
        } else {
            UserPermissions::from_legacy(false)
        };
        let permissions_json = serde_json::to_string(&initial_perms)?;

        db.prepare(
            "INSERT INTO users (uid, email, password_hash, password_salt, must_change_password, display_name, photo_url, role, status, can_upload, permissions_json, gemini_api_key, token_version, created_at, updated_at)
             VALUES (?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?, NULL, 1, ?, ?)",
        )
        .bind(&[
            d1_str(&uid),
            d1_str(&email),
            d1_str(&hash_hex),
            d1_str(&salt_hex),
            d1_str(&final_name),
            d1_str(role),
            d1_str(status),
            d1_i64(initial_can_upload),
            d1_str(&permissions_json),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let row = fetch_user_by_uid(&db, &uid)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to create user".to_string()))?;
        let user = map_user_row(row);
        let token = issue_token(&user, &get_jwt_secret(env)?)?;
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "token": token, "user": user }),
            201,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/preferences" && method == Method::Get {
        let user = authenticate(req, env, false, false, false).await?;
        if user.status == "rejected" {
            return Err(AppError::Forbidden("Account is rejected".to_string()));
        }
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "preferences": user.preferences,
                "updatedAt": user.preferences_updated_at,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/preferences" && method == Method::Patch {
        let auth_user = authenticate(req, env, false, false, false).await?;
        if auth_user.status == "rejected" {
            return Err(AppError::Forbidden("Account is rejected".to_string()));
        }
        let body: Map<String, Value> = read_json_body(req).await?;
        let patch_obj = body
            .get("patch")
            .and_then(|v| v.as_object())
            .ok_or_else(|| AppError::BadRequest("patch object is required".to_string()))?;
        let actor_client_id = body
            .get("clientId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        let db = env.d1("DB")?;
        let row = fetch_user_by_uid(&db, &auth_user.uid)
            .await?
            .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;
        let existing_prefs: Map<String, Value> =
            crate::domain::safe_json_parse(row.preferences_json.as_deref(), Map::new());
        let merged = merge_user_preferences(&existing_prefs, patch_obj)?;
        let prefs_json = serde_json::to_string(&merged)?;
        let now = now_ms();

        db.prepare(
            "UPDATE users SET preferences_json = ?, preferences_updated_at = ?, updated_at = ? WHERE uid = ?",
        )
        .bind(&[
            d1_str(&prefs_json),
            d1_i64(now),
            d1_i64(now),
            d1_str(&auth_user.uid),
        ])?
        .run()
        .await?;

        invalidate_user_cache(Some(&auth_user.uid));
        let mut evt = serde_json::json!({
            "type": "user_preferences_changed",
            "preferences": &merged,
            "updatedAt": now,
        });
        if let Some(cid) = actor_client_id {
            if let Some(obj) = evt.as_object_mut() {
                obj.insert("actorClientId".to_string(), Value::String(cid));
            }
        }
        crate::events::notify_users_by_uids(env, std::slice::from_ref(&auth_user.uid), &evt).await;

        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "preferences": merged,
                "updatedAt": now,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/auth/me" && method == Method::Get {
        let user = authenticate(req, env, false, false, false).await?;
        let safe_user = sanitize_user_for_client(user);
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "user": safe_user }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/auth/change-password" && method == Method::Post {
        let auth_user = authenticate(req, env, false, false, false).await?;
        if auth_user.status == "rejected" {
            return Err(AppError::Forbidden("Account is rejected".to_string()));
        }
        check_rate_limit_distributed(env, &format!("chgpw:{}", auth_user.uid), 8, 5 * 60 * 1000).await?;
        let body: ChangePasswordBody = read_json_body(req).await.unwrap_or(ChangePasswordBody {
            current_password: None,
            new_password: None,
        });
        let current_password = body.current_password.unwrap_or_default();
        let new_password = body.new_password.unwrap_or_default();
        if current_password.len() > MAX_PASSWORD_BYTES {
            return Err(AppError::BadRequest("Invalid password length".to_string()));
        }
        if new_password.len() < MIN_PASSWORD_CHARS || new_password.len() > MAX_PASSWORD_BYTES {
            return Err(AppError::BadRequest(
                "New password must be between 8 and 256 characters".to_string(),
            ));
        }

        let db = env.d1("DB")?;
        let row = fetch_user_by_uid(&db, &auth_user.uid)
            .await?
            .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

        let valid = verify_password_async(
            &current_password,
            row.password_salt.as_deref().unwrap_or(""),
            row.password_hash.as_deref().unwrap_or(""),
        )
        .await;
        if !valid {
            return Err(AppError::Unauthorized(
                "Current password is incorrect".to_string(),
            ));
        }

        let (salt_hex, hash_hex) = hash_password_async(&new_password, None).await?;
        let now = now_ms();
        db.prepare(
            "UPDATE users SET password_hash = ?, password_salt = ?, must_change_password = 0, token_version = COALESCE(token_version, 1) + 1, updated_at = ? WHERE uid = ?",
        )
        .bind(&[
            d1_str(&hash_hex),
            d1_str(&salt_hex),
            d1_i64(now),
            d1_str(&auth_user.uid),
        ])?
        .run()
        .await?;

        invalidate_user_cache(Some(&auth_user.uid));
        kick_user_sessions(env, &auth_user.uid).await;
        let updated = fetch_user_by_uid(&db, &auth_user.uid).await?;
        let out_user = sanitize_user_for_client(updated.map(map_user_row).unwrap_or(auth_user));
        let fresh_token = issue_token(&out_user, &get_jwt_secret(env)?)?;
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "ok": true, "token": fresh_token, "user": out_user }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/auth/profile" && method == Method::Patch {
        let auth_user = authenticate(req, env, false, false, false).await?;
        if auth_user.status == "rejected" {
            return Err(AppError::Forbidden("Account is rejected".to_string()));
        }
        let body: Map<String, Value> = read_json_body(req).await?;

        let db = env.d1("DB")?;
        let row = fetch_user_by_uid(&db, &auth_user.uid)
            .await?
            .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

        let display_name = opt_trimmed_str(&body, "displayName")
            .map(|opt| opt.map(|s| s.chars().take(120).collect::<String>()))
            .unwrap_or(row.display_name);
        let photo_url = opt_trimmed_str(&body, "photoURL").unwrap_or(row.photo_url);
        if let Some(ref url_str) = photo_url {
            if url_str.len() > 512 || !url_str.starts_with("https://") {
                return Err(AppError::BadRequest(
                    "photoURL must be an https:// URL (max 512 chars)".to_string(),
                ));
            }
        }
        let gemini_api_key = match opt_trimmed_str(&body, "geminiApiKey") {
            Some(Some(raw_k)) => {
                let enc_keys = get_app_enc_keys(env)?;
                let aad = format!("users:{}:gemini_api_key", row.uid);
                Some(encrypt_if_plaintext_with_aad(&raw_k, &enc_keys.current, &enc_keys.kid, &aad)?)
            }
            Some(None) => None,
            None => row.gemini_api_key,
        };
        let now = now_ms();

        db.prepare(
            "UPDATE users SET display_name = ?, photo_url = ?, gemini_api_key = ?, updated_at = ? WHERE uid = ?",
        )
        .bind(&[
            d1_opt_str(display_name.as_deref()),
            d1_opt_str(photo_url.as_deref()),
            d1_opt_str(gemini_api_key.as_deref()),
            d1_i64(now),
            d1_str(&auth_user.uid),
        ])?
        .run()
        .await?;

        invalidate_user_cache(Some(&auth_user.uid));
        let updated = fetch_user_by_uid(&db, &auth_user.uid).await?;
        let out_user = sanitize_user_for_client(updated.map(map_user_row).unwrap_or(auth_user));
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "user": out_user }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/users/approved" && method == Method::Get {
        authenticate(req, env, false, true, false).await?;
        let db = env.d1("DB")?;
        let res = db
            .prepare(
                "SELECT uid, email, display_name, photo_url, role, status FROM users WHERE status = 'approved' ORDER BY COALESCE(display_name, email) ASC",
            )
            .all()
            .await?;
        let rows: Vec<ApprovedUserRow> = res.results()?;
        let users: Vec<ApprovedUserDto> = rows
            .into_iter()
            .map(|u| {
                let email = normalize_email(Some(&u.email));
                let display_name = u
                    .display_name
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| {
                        email
                            .split('@')
                            .next()
                            .filter(|s| !s.is_empty())
                            .unwrap_or("User")
                            .to_string()
                    });
                let role = if email == PRIMARY_ADMIN_EMAIL {
                    "admin".to_string()
                } else {
                    match u.role.as_deref() {
                        Some("admin") => "admin".to_string(),
                        Some("sub_admin") => "sub_admin".to_string(),
                        _ => "user".to_string(),
                    }
                };
                ApprovedUserDto {
                    uid: u.uid,
                    email,
                    display_name,
                    photo_url: u.photo_url,
                    role,
                }
            })
            .collect();
        let seed: String = users
            .iter()
            .map(|u| format!("{}:{}|{}", u.uid, u.role, u.display_name))
            .collect::<Vec<_>>()
            .join("\n");
        return Ok(Some(etag_json_response(
            req,
            &serde_json::json!({ "users": users }),
            &seed,
            200,
        )?));
    }

    if pathname == "/api/admin/users" && method == Method::Get {
        authenticate_staff(req, env, false, true).await?;
        let db = env.d1("DB")?;
        let res = db
            .prepare("SELECT * FROM users ORDER BY created_at DESC")
            .all()
            .await?;
        let rows: Vec<UserRow> = res.results()?;
        let users: Vec<AuthUser> = rows
            .into_iter()
            .map(map_user_row)
            .map(sanitize_user_for_admin_list)
            .collect();
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "users": users }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if let Some(raw_uid) = pathname.strip_prefix("/api/admin/users/") {
        if !raw_uid.is_empty() && !raw_uid.contains('/') {
            let target_uid = decode_uri_component(raw_uid);
            let actor = authenticate_staff(req, env, false, true).await?;
            let db = env.d1("DB")?;

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let target = fetch_user_by_uid(&db, &target_uid)
                    .await?
                    .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

                let is_primary = normalize_email(Some(&target.email)) == PRIMARY_ADMIN_EMAIL;
                if is_primary && actor.uid != target.uid {
                    return Err(AppError::Forbidden(
                        "Cannot modify primary admin account".to_string(),
                    ));
                }
                let target_role = target.role.as_deref().unwrap_or("user");
                let requested_role = if body.contains_key("role") {
                    match body.get("role").and_then(|v| v.as_str()) {
                        Some(s) => Some(s),
                        None => {
                            return Err(AppError::BadRequest(
                                "Invalid role value. Allowed roles: admin, sub_admin, user"
                                    .to_string(),
                            ));
                        }
                    }
                } else {
                    None
                };
                let mut next_role = validate_staff_user_mutation(
                    &actor,
                    target_role,
                    is_primary,
                    requested_role,
                    false,
                )?;
                let mut next_status = match body.get("status").and_then(|v| v.as_str()) {
                    Some("pending") => "pending".to_string(),
                    Some("approved") => "approved".to_string(),
                    Some("rejected") => "rejected".to_string(),
                    _ => target.status.clone().unwrap_or_else(|| "pending".to_string()),
                };

                if is_primary {
                    next_role = "admin".to_string();
                    next_status = "approved".to_string();
                }

                let mut stored = UserPermissions::from_storage(
                    target.can_upload.unwrap_or(0) != 0,
                    target.permissions_json.as_deref(),
                );
                // An inherited admin grant must not survive demotion.
                if target_role == "admin" && next_role != "admin" {
                    stored.agent_workspace = false;
                }
                if let Some(b) = body.get("canUpload").and_then(Value::as_bool) {
                    stored.storage_upload = b;
                }
                if let Some(Value::Object(patch)) = body.get("permissions") {
                    let previous = stored.agent_workspace;
                    apply_permissions_map(&mut stored, patch);
                    if !actor.is_admin() && stored.agent_workspace != previous {
                        return Err(AppError::Forbidden(
                            "Chỉ Admin được thay đổi quyền Agent Workspace.".into(),
                        ));
                    }
                }
                let next_perms = stored.for_role(&next_role);
                let workspace_allowed = next_status == "approved" && next_perms.agent_workspace;
                let next_can_upload: i64 = if next_perms.storage_upload { 1 } else { 0 };
                let next_permissions_json = serde_json::to_string(&next_perms)?;

                let next_display_name =
                    opt_trimmed_str(&body, "displayName").unwrap_or(target.display_name);
                let now = now_ms();
                // A concurrent role or permission change invalidates this read-modify-write.
                let version = d1_i64(target.token_version.unwrap_or(1));
                let stale = || AppError::Conflict("Quyền đã thay đổi. Hãy tải lại danh sách.".into());

                if body.get("resetPassword").and_then(|v| v.as_bool()) == Some(true) {
                    let temp_password = generate_temp_password(12)?;
                    let (salt_hex, hash_hex) = hash_password_async(&temp_password, None).await?;
                    db.prepare(
                        "UPDATE users
                         SET role = ?, status = ?, can_upload = ?, permissions_json = ?, display_name = ?, password_hash = ?, password_salt = ?, must_change_password = 1, token_version = COALESCE(token_version, 1) + 1, updated_at = ?
                         WHERE uid = ? AND COALESCE(token_version, 1) = ? RETURNING uid",
                    )
                    .bind(&[
                        d1_str(&next_role),
                        d1_str(&next_status),
                        d1_i64(next_can_upload),
                        d1_str(&next_permissions_json),
                        d1_opt_str(next_display_name.as_deref()),
                        d1_str(&hash_hex),
                        d1_str(&salt_hex),
                        d1_i64(now),
                        d1_str(&target_uid),
                        version,
                    ])?
                    .first::<Value>(None)
                    .await?
                    .ok_or_else(stale)?;
                    invalidate_user_cache(Some(&target_uid));
                    kick_user_sessions(env, &target_uid).await;
                    if !workspace_allowed {
                        crate::workspace::revoke_user_access(env, &db, &target_uid, now).await;
                    }
                    let updated = fetch_user_by_uid(&db, &target_uid)
                        .await?
                        .map(map_user_row)
                        .map(sanitize_user_for_admin_list);
                    return Ok(Some(json_response_with_headers(
                        &serde_json::json!({
                            "user": updated,
                            "temporaryPassword": temp_password,
                        }),
                        200,
                        &[("Cache-Control", "no-store")],
                    )?));
                } else {
                    let prev_role = target.role.as_deref().unwrap_or("user");
                    let prev_perms_json = target.permissions_json.as_deref().unwrap_or("");
                    let status_revoked = next_status != "approved";
                    let role_changed = next_role != prev_role;
                    let perms_changed = next_permissions_json != prev_perms_json;
                    let should_revoke = status_revoked || role_changed || perms_changed;
                    db.prepare(
                        "UPDATE users SET role = ?, status = ?, can_upload = ?, permissions_json = ?,
                         display_name = ?, token_version = COALESCE(token_version, 1) + ?, updated_at = ?
                         WHERE uid = ? AND COALESCE(token_version, 1) = ? RETURNING uid",
                    )
                    .bind(&[
                        d1_str(&next_role),
                        d1_str(&next_status),
                        d1_i64(next_can_upload),
                        d1_str(&next_permissions_json),
                        d1_opt_str(next_display_name.as_deref()),
                        d1_i64(i64::from(should_revoke)),
                        d1_i64(now),
                        d1_str(&target_uid),
                        version,
                    ])?
                    .first::<Value>(None)
                    .await?
                    .ok_or_else(stale)?;

                    invalidate_user_cache(Some(&target_uid));
                    if should_revoke {
                        kick_user_sessions(env, &target_uid).await;
                    }
                    if !workspace_allowed {
                        crate::workspace::revoke_user_access(env, &db, &target_uid, now).await;
                    }
                    let updated = fetch_user_by_uid(&db, &target_uid)
                        .await?
                        .map(map_user_row)
                        .map(sanitize_user_for_admin_list);
                    return Ok(Some(json_response_with_headers(
                        &serde_json::json!({ "user": updated }),
                        200,
                        &[("Cache-Control", "no-store")],
                    )?));
                }
            }

            if method == Method::Delete {
                if target_uid == actor.uid {
                    return Err(AppError::BadRequest(
                        "Cannot delete your own account".to_string(),
                    ));
                }
                let target = fetch_user_by_uid(&db, &target_uid)
                    .await?
                    .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;
                let is_primary = normalize_email(Some(&target.email)) == PRIMARY_ADMIN_EMAIL;
                let target_role = target.role.as_deref().unwrap_or("user");
                validate_staff_user_mutation(&actor, target_role, is_primary, None, true)?;
                db.prepare("DELETE FROM users WHERE uid = ?")
                    .bind(&[d1_str(&target_uid)])?
                    .run()
                    .await?;
                invalidate_user_cache(Some(&target_uid));
                kick_user_sessions(env, &target_uid).await;
                crate::workspace::revoke_user_access(env, &db, &target_uid, now_ms()).await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "uid": target_uid }),
                    200,
                )?));
            }
        }
    }

    if pathname == "/api/admin/metrics" && method == Method::Get {
        let admin = authenticate(req, env, false, true, true).await?;
        let db = env.d1("DB")?;

        let counts = db
            .batch(vec![
                db.prepare("SELECT COUNT(*) as c FROM users"),
                db.prepare("SELECT COUNT(*) as c FROM users WHERE status = 'pending'"),
                db.prepare("SELECT COUNT(*) as c FROM notes WHERE is_deleted = 0"),
                db.prepare("SELECT COUNT(*) as c FROM notes WHERE is_deleted = 1"),
                db.prepare("SELECT COUNT(*) as c FROM folders"),
                db.prepare("SELECT COUNT(*) as c FROM tasks"),
                db.prepare("SELECT COUNT(*) as c FROM skills"),
                db.prepare("SELECT COUNT(*) as c FROM chat_rooms"),
                db.prepare("SELECT COUNT(*) as c FROM chat_messages"),
                db.prepare("SELECT COUNT(*) as c FROM storage_folders"),
            ])
            .await?;

        let cnt = |idx: usize| -> i64 {
            counts
                .get(idx)
                .and_then(|r| r.results::<CountRow>().ok())
                .and_then(|mut v| v.pop())
                .and_then(|r| r.c)
                .unwrap_or(0)
        };

        let bucket = env.bucket("FILES_BUCKET").ok();
        let quota = compute_storage_quota(env, &db, bucket.is_some(), &admin).await?;

        let mut r2_object_count: i64 = 0;
        let mut r2_total_bytes: i64 = 0;
        let mut r2_truncated = false;
        let mut r2_sample_keys: Vec<Value> = Vec::new();

        if let Some(r2) = bucket {
            let mut cursor: Option<String> = None;
            let mut pages = 0;
            loop {
                let mut builder = r2.list().limit(1000);
                if let Some(ref c) = cursor {
                    builder = builder.cursor(c);
                }
                let listed = builder.execute().await?;
                for obj in listed.objects() {
                    r2_object_count += 1;
                    r2_total_bytes += obj.size() as i64;
                    if r2_sample_keys.len() < 25 {
                        let iso = js_sys::Date::from(obj.uploaded())
                            .to_iso_string()
                            .as_string()
                            .unwrap_or_default();
                        r2_sample_keys.push(serde_json::json!({
                            "key": obj.key(),
                            "size": obj.size(),
                            "uploaded": iso,
                        }));
                    }
                }
                r2_truncated = listed.truncated();
                cursor = if r2_truncated { listed.cursor() } else { None };
                pages += 1;
                if cursor.is_none() || pages >= 5 {
                    break;
                }
            }
        } else {
            let summary = db
                .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS bytes FROM file_blobs")
                .first::<BlobSummaryRow>(None)
                .await?;
            r2_object_count = summary.as_ref().and_then(|s| s.cnt).unwrap_or(0);
            r2_total_bytes = summary.as_ref().and_then(|s| s.bytes).unwrap_or(0);

            let recent = db
                .prepare("SELECT key, size_bytes, created_at FROM file_blobs ORDER BY created_at DESC LIMIT 25")
                .all()
                .await?;
            for b in recent.results::<RecentBlobRow>()? {
                let ms = b.created_at.unwrap_or(0) as f64;
                let iso = js_sys::Date::new(&wasm_bindgen::JsValue::from_f64(ms))
                    .to_iso_string()
                    .as_string()
                    .unwrap_or_default();
                r2_sample_keys.push(serde_json::json!({
                    "key": b.key,
                    "size": b.size_bytes.unwrap_or(0),
                    "uploaded": iso,
                }));
            }
        }

        return Ok(Some(json_response(
            &serde_json::json!({
                "d1": {
                    "users": cnt(0),
                    "pendingUsers": cnt(1),
                    "notesActive": cnt(2),
                    "notesTrashed": cnt(3),
                    "folders": cnt(4),
                    "tasks": cnt(5),
                    "skills": cnt(6),
                    "chatRooms": cnt(7),
                    "chatMessages": cnt(8),
                    "storageFolders": cnt(9),
                },
                "storageFiles": {
                    "count": quota.file_count,
                    "totalBytes": quota.used_bytes,
                },
                "storageQuota": {
                    "usedBytes": quota.used_bytes,
                    "limitBytes": quota.limit_bytes,
                    "remainingBytes": quota.remaining_bytes,
                    "backend": quota.backend,
                },
                "r2": {
                    "objectCount": r2_object_count,
                    "totalBytes": r2_total_bytes,
                    "truncated": r2_truncated,
                    "recentObjects": r2_sample_keys,
                }
            }),
            200,
        )?));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_merge_user_preferences_allowlist_and_delete() {
        let mut existing = Map::new();
        existing.insert("ui".to_string(), json!({ "theme": "light", "lang": "vi" }));
        existing.insert("notes".to_string(), json!({ "columns": 3 }));

        let mut patch = Map::new();
        patch.insert("ui".to_string(), json!({ "theme": "dark", "lang": null }));
        patch.insert("evilSection".to_string(), json!({ "x": 1 }));

        let merged = merge_user_preferences(&existing, &patch).expect("merge ok");
        assert_eq!(merged.get("ui"), Some(&json!({ "theme": "dark" })));
        assert_eq!(merged.get("notes"), Some(&json!({ "columns": 3 })));
        assert!(merged.get("evilSection").is_none());

        let mut bad = Map::new();
        bad.insert("ui".to_string(), json!("not-an-object"));
        assert!(merge_user_preferences(&existing, &bad).is_err());
    }

    fn mk_auth_user(uid: &str, role: &str) -> AuthUser {
        AuthUser {
            uid: uid.to_string(),
            email: format!("{uid}@example.com"),
            display_name: Some(uid.to_string()),
            photo_url: None,
            role: role.to_string(),
            status: "approved".to_string(),
            can_upload: true,
            permissions: UserPermissions::all_true(),
            gemini_api_key: None,
            has_gemini_api_key: false,
            preferences: Map::new(),
            preferences_updated_at: 0,
            must_change_password: false,
            token_version: 1,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn test_validate_staff_user_mutation_matrix() {
        let admin = mk_auth_user("a1", "admin");
        let sub = mk_auth_user("s1", "sub_admin");
        let user = mk_auth_user("u1", "user");

        // Regular user denied everything
        assert_eq!(
            validate_staff_user_mutation(&user, "user", false, None, false)
                .unwrap_err()
                .status(),
            403
        );

        // Sub-admin can manage/delete regular users without escalating role
        assert_eq!(
            validate_staff_user_mutation(&sub, "user", false, None, false).unwrap(),
            "user"
        );
        assert_eq!(
            validate_staff_user_mutation(&sub, "user", false, Some("user"), false).unwrap(),
            "user"
        );
        assert_eq!(
            validate_staff_user_mutation(&sub, "user", false, None, true).unwrap(),
            "user"
        );

        // Sub-admin cannot escalate role to sub_admin or admin or unknown
        for bad_role in ["sub_admin", "admin", "superadmin"] {
            assert_eq!(
                validate_staff_user_mutation(&sub, "user", false, Some(bad_role), false)
                    .unwrap_err()
                    .status(),
                403,
                "expected 403 when sub_admin requests role={bad_role}"
            );
        }

        // Sub-admin cannot mutate or delete admin, sub_admin, or primary admin
        for (target_role, is_primary, is_delete) in [
            ("sub_admin", false, false),
            ("sub_admin", false, true),
            ("admin", false, false),
            ("admin", false, true),
            ("admin", true, false),
            ("admin", true, true),
        ] {
            assert_eq!(
                validate_staff_user_mutation(&sub, target_role, is_primary, None, is_delete)
                    .unwrap_err()
                    .status(),
                403,
                "expected 403 for sub_admin -> target=({target_role}, primary={is_primary}, delete={is_delete})"
            );
        }

        // Admin can assign/revoke admin, sub_admin, user on non-primary targets
        assert_eq!(
            validate_staff_user_mutation(&admin, "user", false, Some("sub_admin"), false).unwrap(),
            "sub_admin"
        );
        assert_eq!(
            validate_staff_user_mutation(&admin, "sub_admin", false, Some("admin"), false).unwrap(),
            "admin"
        );
        assert_eq!(
            validate_staff_user_mutation(&admin, "sub_admin", false, Some("user"), false).unwrap(),
            "user"
        );
        assert_eq!(
            validate_staff_user_mutation(&admin, "sub_admin", false, None, false).unwrap(),
            "sub_admin"
        );
        assert_eq!(
            validate_staff_user_mutation(&admin, "sub_admin", false, None, true).unwrap(),
            "sub_admin"
        );

        // Admin cannot assign unknown role
        assert_eq!(
            validate_staff_user_mutation(&admin, "user", false, Some("wizard"), false)
                .unwrap_err()
                .status(),
            400
        );

        // Primary admin cannot be deleted or demoted
        assert_eq!(
            validate_staff_user_mutation(&admin, "admin", true, None, true)
                .unwrap_err()
                .status(),
            403
        );
        assert_eq!(
            validate_staff_user_mutation(&admin, "admin", true, Some("user"), false).unwrap(),
            "admin"
        );
    }

    #[test]
    fn test_should_bypass_user_cache_for_privileged_and_admin_routes() {
        assert!(should_bypass_user_cache("/api/notes", true));
        assert!(should_bypass_user_cache("/api/admin/users", false));
        assert!(should_bypass_user_cache("/api/workspace/overview", false));
        assert!(should_bypass_user_cache("/api/workspace/runs", false));
        assert!(should_bypass_user_cache("/api/auth/logout", false));
        assert!(!should_bypass_user_cache("/api/notes", false));
    }
}
