mod catalog;
mod providers;
mod search;

pub use catalog::{classify_model_modalities, is_model_free};
use catalog::{
    curated_models, fetch_live_provider_models, ranked_models_catalog, sanitize_enabled_models,
    EnabledChatModelDto,
};
pub use providers::{
    extract_ai_text, is_valid_gemini_model_id, is_valid_provider_model_id,
    normalize_messages_for_model, normalize_provider_name, provider_chat_endpoint,
    DEFAULT_CF_MODEL, VISION_CF_MODEL,
};
pub(crate) use providers::run_configured_ai;
use providers::{
    resolve_effective_chat_model, run_gemini_native, run_openai_compatible, run_workers_ai,
    validate_chat_images, ChatTurnInput,
};
pub use search::{parse_ai_search_json, strip_html_to_text, ParsedAiSearchOutput, WorkspaceItemRef};
use search::{char_snippet, collect_workspace_candidates};

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{D1Database, Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::crypto::{decrypt_if_encrypted_with_aad, get_app_enc_keys};
use crate::domain::{
    compute_quota_status, generate_id, require_feature_permission, safe_json_parse, AppConfigRow,
    FeaturePermission, AI_DAILY_NEURONS_LIMIT, QUOTA_BLOCK_PERCENT, QUOTA_WARN_PERCENT,
};
use crate::error::AppError;
use crate::http::{
    d1_bool, d1_i64, d1_opt_i64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms,
    read_json_body,
};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AiConfigData {
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    provider_keys: HashMap<String, String>,
    #[serde(default)]
    enabled_models: Vec<EnabledChatModelDto>,
}

struct LoadedAiConfig {
    provider: String,
    model: String,
    api_key: String,
    provider_keys: HashMap<String, String>,
    enabled_models: Vec<EnabledChatModelDto>,
}

impl LoadedAiConfig {
    fn key_for(&self, provider: &str) -> String {
        if let Some(k) = self.provider_keys.get(provider).map(|s| s.trim()).filter(|s| !s.is_empty()) {
            return k.to_string();
        }
        if provider == self.provider && !self.api_key.trim().is_empty() {
            return self.api_key.trim().to_string();
        }
        String::new()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiRetentionConfig {
    #[serde(default)]
    auto_delete_hours: i64,
    #[serde(default = "default_trash_days")]
    trash_retention_days: i64,
    #[serde(default = "default_true_flag")]
    archive_to_telegram: bool,
}

fn default_trash_days() -> i64 {
    7
}
fn default_true_flag() -> bool {
    true
}

impl Default for AiRetentionConfig {
    fn default() -> Self {
        Self {
            auto_delete_hours: 0,
            trash_retention_days: 7,
            archive_to_telegram: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AiQuotaStatusDto {
    day_key: String,
    used_neurons: i64,
    limit_neurons: i64,
    requests_today: i64,
    used_percent: f64,
    warn_percent: f64,
    block_percent: f64,
    status: String,
}

pub fn utc_day_key_from_ms(ms: i64) -> String {
    let days = (ms.max(0) / 86_400_000) as i64;
    // Civil date from Unix days (Howard Hinnant algorithm)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!("{year:04}-{m:02}-{d:02}")
}

pub fn should_auto_trash(updated_at_ms: i64, current_ms: i64, auto_delete_hours: i64) -> bool {
    if auto_delete_hours <= 0 {
        return false;
    }
    current_ms.saturating_sub(updated_at_ms) >= auto_delete_hours * 3_600_000
}

pub fn should_purge_trash(trashed_at_ms: i64, current_ms: i64, retention_days: i64) -> bool {
    let days = retention_days.clamp(1, 30);
    current_ms.saturating_sub(trashed_at_ms) >= days * 86_400_000
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateBody {
    #[serde(default)]
    system_prompt: Option<String>,
    #[serde(default)]
    user_content: Option<String>,
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    max_tokens: Option<u32>,
    #[serde(default)]
    #[allow(dead_code)]
    temperature: Option<f32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]

struct AiChatBody {
    #[serde(default)]
    messages: Vec<ChatTurnInput>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    system_prompt: Option<String>,
    #[serde(default)]
    max_tokens: Option<u32>,
    #[serde(default)]
    search_workspace: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FetchModelsBody {
    #[serde(default)]
    provider: String,
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TestModelBody {
    #[serde(default)]
    provider: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiSearchBody {
    #[serde(default)]
    query: String,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    folder_id: Option<String>,
    #[serde(default)]
    model: Option<String>,
}

async fn load_ai_config(env: &Env) -> Result<LoadedAiConfig, AppError> {
    let db = env.d1("DB")?;
    let row = db
        .prepare("SELECT * FROM app_config WHERE doc_id = 'ai' LIMIT 1")
        .first::<AppConfigRow>(None)
        .await?;

    let cfg = row
        .and_then(|r| r.data_json)
        .map(|raw| safe_json_parse::<AiConfigData>(Some(&raw), AiConfigData::default()))
        .unwrap_or_default();

    let provider = normalize_provider_name(cfg.provider.as_deref().unwrap_or("cloudflare"));
    let model = cfg
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_CF_MODEL)
        .to_string();
    let enc_keys = get_app_enc_keys(env).ok();
    let decrypt_val = |raw: &str, aad: &str| -> String {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        if let Some(ref keys) = enc_keys {
            decrypt_if_encrypted_with_aad(trimmed, &keys.current, keys.prev.as_deref(), aad)
                .unwrap_or_else(|_| String::new())
        } else {
            trimmed.to_string()
        }
    };
    let api_key = cfg
        .api_key
        .as_deref()
        .map(|v| decrypt_val(v, "app_config:ai:apiKey"))
        .unwrap_or_default();
    let mut provider_keys = HashMap::new();
    for (k, v) in cfg.provider_keys {
        let aad = format!("app_config:ai:providerKeys:{k}");
        let decrypted = decrypt_val(&v, &aad);
        if !decrypted.is_empty() {
            provider_keys.insert(normalize_provider_name(&k), decrypted);
        }
    }
    let enabled_models = sanitize_enabled_models(cfg.enabled_models);

    Ok(LoadedAiConfig {
        provider,
        model,
        api_key,
        provider_keys,
        enabled_models,
    })
}

async fn load_ai_retention(db: &D1Database) -> AiRetentionConfig {
    let row = db
        .prepare("SELECT * FROM app_config WHERE doc_id = 'ai_retention' LIMIT 1")
        .first::<AppConfigRow>(None)
        .await
        .ok()
        .flatten();
    let mut cfg = row
        .and_then(|r| r.data_json)
        .map(|raw| safe_json_parse::<AiRetentionConfig>(Some(&raw), AiRetentionConfig::default()))
        .unwrap_or_default();
    cfg.auto_delete_hours = cfg.auto_delete_hours.clamp(0, 720);
    cfg.trash_retention_days = cfg.trash_retention_days.clamp(1, 30);
    cfg
}

#[derive(Deserialize)]
struct QuotaUsageRow {
    ai_neurons: Option<i64>,
    ai_requests: Option<i64>,
}

async fn get_ai_quota_status(db: &D1Database) -> AiQuotaStatusDto {
    let day_key = utc_day_key_from_ms(now_ms());
    let usage = if let Ok(stmt) = db
        .prepare("SELECT ai_neurons, ai_requests FROM daily_quota_usage WHERE day_key = ? LIMIT 1")
        .bind(&[d1_str(&day_key)])
    {
        stmt.first::<QuotaUsageRow>(None).await.ok().flatten()
    } else {
        None
    };
    let used = usage.as_ref().and_then(|u| u.ai_neurons).unwrap_or(0).max(0);
    let reqs = usage.as_ref().and_then(|u| u.ai_requests).unwrap_or(0).max(0);
    let pct = if AI_DAILY_NEURONS_LIMIT > 0 {
        (((used as f64 / AI_DAILY_NEURONS_LIMIT as f64) * 10000.0).round() / 100.0).min(100.0)
    } else {
        0.0
    };
    AiQuotaStatusDto {
        day_key,
        used_neurons: used,
        limit_neurons: AI_DAILY_NEURONS_LIMIT,
        requests_today: reqs,
        used_percent: pct,
        warn_percent: QUOTA_WARN_PERCENT,
        block_percent: QUOTA_BLOCK_PERCENT,
        status: compute_quota_status(pct).to_string(),
    }
}

async fn record_workers_ai_usage(db: &D1Database, estimated_neurons: i64) {
    let day_key = utc_day_key_from_ms(now_ms());
    let now = now_ms();
    if let Ok(stmt) = db
        .prepare(
            "INSERT INTO daily_quota_usage (day_key, ai_neurons, ai_requests, updated_at)
             VALUES (?, ?, 1, ?)
             ON CONFLICT(day_key) DO UPDATE SET
               ai_neurons = ai_neurons + excluded.ai_neurons,
               ai_requests = ai_requests + 1,
               updated_at = excluded.updated_at",
        )
        .bind(&[d1_str(&day_key), d1_i64(estimated_neurons), d1_i64(now)])
    {
        let _ = stmt.run().await;
    }
}


#[derive(Deserialize)]
struct AiSessionRow {
    id: String,
    user_id: String,
    title: String,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    is_trashed: Option<i64>,
    #[serde(default)]
    trashed_at: Option<i64>,
    #[serde(default)]
    telegram_archive_message_id: Option<i64>,
    #[serde(default)]
    #[allow(dead_code)]
    telegram_archive_file_id: Option<String>,
    #[serde(default)]
    created_at: Option<i64>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiSessionDto {
    id: String,
    title: String,
    model: String,
    is_trashed: bool,
    trashed_at: Option<i64>,
    telegram_archived: bool,
    created_at: i64,
    updated_at: i64,
}

fn map_ai_session_row(r: AiSessionRow) -> AiSessionDto {
    AiSessionDto {
        id: r.id,
        title: r.title,
        model: r.model.unwrap_or_default(),
        is_trashed: r.is_trashed.unwrap_or(0) != 0,
        trashed_at: r.trashed_at,
        telegram_archived: r.telegram_archive_message_id.is_some(),
        created_at: r.created_at.unwrap_or(0),
        updated_at: r.updated_at.unwrap_or(0),
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiMessageRow {
    id: String,
    session_id: String,
    role: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    sources_json: Option<String>,
    #[serde(default)]
    has_images: Option<i64>,
    #[serde(default)]
    created_at: Option<i64>,
}

async fn trash_ai_session_record(
    env: &Env,
    db: &D1Database,
    session_id: &str,
    user_id: &str,
    archive_to_telegram: bool,
) -> Result<(), AppError> {
    let msgs = db
        .prepare("SELECT * FROM ai_chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC")
        .bind(&[d1_str(session_id), d1_str(user_id)])?
        .all()
        .await?
        .results::<AiMessageRow>()?;

    let mut tg_file_id: Option<String> = None;
    let mut tg_msg_id: Option<i64> = None;
    if archive_to_telegram && !msgs.is_empty() && crate::telegram::is_telegram_configured(env).await {
        let mut transcript = format!("=== AI Chat Session: {session_id} ===\n\n");
        for m in &msgs {
            if !m.content.trim().is_empty() {
                transcript.push_str(&format!("[{}]: {}\n\n", m.role, m.content.trim()));
            }
        }
        if let Ok(Some((fid, mid))) =
            crate::telegram::archive_text_to_telegram(env, &format!("ai-chat-{session_id}.txt"), &transcript).await
        {
            tg_file_id = Some(fid);
            tg_msg_id = Some(mid);
        }
    }

    let now = now_ms();
    db.batch(vec![
        // Trash keeps text only (strips heavy sources & image flags)
        db.prepare("UPDATE ai_chat_messages SET sources_json = NULL, has_images = 0 WHERE session_id = ? AND user_id = ?")
            .bind(&[d1_str(session_id), d1_str(user_id)])?,
        db.prepare(
            "UPDATE ai_chat_sessions
             SET is_trashed = 1, trashed_at = ?, telegram_archive_message_id = ?, telegram_archive_file_id = ?
             WHERE id = ? AND user_id = ?",
        )
        .bind(&[
            d1_i64(now),
            d1_opt_i64(tg_msg_id),
            d1_opt_str(tg_file_id.as_deref()),
            d1_str(session_id),
            d1_str(user_id),
        ])?,
    ])
    .await?;
    Ok(())
}

async fn run_ai_retention_sweep(
    env: &Env,
    db: &D1Database,
    user_id: &str,
) -> Result<AiRetentionConfig, AppError> {
    let retention = load_ai_retention(db).await;
    let now = now_ms();

    if retention.auto_delete_hours > 0 {
        let cutoff = now - retention.auto_delete_hours * 3_600_000;
        let expired = db
            .prepare("SELECT * FROM ai_chat_sessions WHERE user_id = ? AND is_trashed = 0 AND updated_at < ? LIMIT 10")
            .bind(&[d1_str(user_id), d1_i64(cutoff)])?
            .all()
            .await?
            .results::<AiSessionRow>()?;
        for s in expired {
            if should_auto_trash(s.updated_at.unwrap_or(0), now, retention.auto_delete_hours) {
                let _ = trash_ai_session_record(env, db, &s.id, user_id, retention.archive_to_telegram).await;
            }
        }
    }

    let purge_cutoff = now - retention.trash_retention_days.clamp(1, 30) * 86_400_000;
    let expired_trash = db
        .prepare("SELECT * FROM ai_chat_sessions WHERE user_id = ? AND is_trashed = 1 AND COALESCE(trashed_at, updated_at) < ? LIMIT 15")
        .bind(&[d1_str(user_id), d1_i64(purge_cutoff)])?
        .all()
        .await?
        .results::<AiSessionRow>()?;
    for s in expired_trash {
        if let Some(mid) = s.telegram_archive_message_id {
            crate::telegram::delete_message_best_effort(env, mid).await;
        }
        let _ = db
            .batch(vec![
                db.prepare("DELETE FROM ai_chat_messages WHERE session_id = ? AND user_id = ?")
                    .bind(&[d1_str(&s.id), d1_str(user_id)])?,
                db.prepare("DELETE FROM ai_chat_sessions WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&s.id), d1_str(user_id)])?,
            ])
            .await;
    }

    Ok(retention)
}


pub async fn handle_ai_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/ai/config" && method == Method::Get {
        authenticate(req, env, false, true, false).await?;
        let cfg = load_ai_config(env).await?;
        let mut has_key_by_provider: HashMap<&'static str, bool> = HashMap::new();
        for p in ["cloudflare", "gemini", "groq", "openrouter", "cerebras", "mistral", "nvidia"] {
            has_key_by_provider.insert(p, p == "cloudflare" || !cfg.key_for(p).is_empty());
        }
        let has_any_key = has_key_by_provider.iter().any(|(k, v)| *k != "cloudflare" && *v);
        return Ok(Some(json_response(
            &serde_json::json!({
                "provider": cfg.provider,
                "model": cfg.model,
                "freeBuiltIn": true,
                "hasExternalKey": has_any_key,
                "hasKeyByProvider": has_key_by_provider,
                "availableModels": curated_models(),
                "enabledModels": cfg.enabled_models,
            }),
            200,
        )?));
    }

    if pathname == "/api/ai/test-model" && method == Method::Post {
        authenticate(req, env, false, true, true).await?;
        let body: TestModelBody = read_json_body(req).await?;
        let provider = normalize_provider_name(&body.provider);
        let model = body.model.trim().to_string();
        if model.is_empty() {
            return Err(AppError::BadRequest("Chưa nhập model cần test.".to_string()));
        }

        let cfg = load_ai_config(env).await?;
        let api_key = body
            .api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| cfg.key_for(&provider));

        if provider != "cloudflare" && api_key.is_empty() {
            return Ok(Some(json_response(
                &serde_json::json!({
                    "ok": false,
                    "provider": provider,
                    "model": model,
                    "latencyMs": 0,
                    "error": format!("Chưa có API Key cho nhà cung cấp '{provider}'."),
                }),
                200,
            )?));
        }

        let test_messages = vec![serde_json::json!({
            "role": "user",
            "content": "Reply with OK only."
        })];
        let started = now_ms();
        let outcome: Result<String, AppError> = if provider == "cloudflare" {
            run_workers_ai(env, &model, &test_messages, 24)
                .await
                .map(|(text, _used)| text)
        } else if provider == "gemini" {
            run_gemini_native(&api_key, &model, &test_messages, 24).await
        } else if let Some(url) = provider_chat_endpoint(&provider) {
            run_openai_compatible(&provider, url, &api_key, &model, &test_messages, 24).await
        } else {
            Err(AppError::BadRequest(format!(
                "Nhà cung cấp AI không được hỗ trợ: {provider}"
            )))
        };
        let latency_ms = (now_ms() - started).max(0);

        return match outcome {
            Ok(reply) => Ok(Some(json_response(
                &serde_json::json!({
                    "ok": true,
                    "provider": provider,
                    "model": model,
                    "latencyMs": latency_ms,
                    "reply": char_snippet(reply.trim(), 120),
                }),
                200,
            )?)),
            Err(err) => Ok(Some(json_response(
                &serde_json::json!({
                    "ok": false,
                    "provider": provider,
                    "model": model,
                    "latencyMs": latency_ms,
                    "error": err.message(),
                }),
                200,
            )?)),
        };
    }

    if pathname == "/api/ai/models" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Ai)?;
        let body: FetchModelsBody = read_json_body(req).await?;
        let provider = normalize_provider_name(&body.provider);
        let cfg = load_ai_config(env).await?;
        let key = body
            .api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| cfg.key_for(&provider));
        let models = fetch_live_provider_models(&provider, &key).await?;
        return Ok(Some(json_response(
            &serde_json::json!({
                "provider": provider,
                "models": models,
                "count": models.len(),
            }),
            200,
        )?));
    }

    if pathname == "/api/ai/ranking" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::AiRanking)?;
        return Ok(Some(json_response(
            &serde_json::json!({ "models": ranked_models_catalog() }),
            200,
        )?));
    }

    if pathname == "/api/ai/quota" && method == Method::Get {
        authenticate(req, env, false, true, false).await?;
        let db = env.d1("DB")?;
        let quota = get_ai_quota_status(&db).await;
        return Ok(Some(json_response(&serde_json::json!({ "quota": quota }), 200)?));
    }

    if pathname == "/api/ai/retention" && method == Method::Get {
        authenticate(req, env, false, true, false).await?;
        let db = env.d1("DB")?;
        let retention = load_ai_retention(&db).await;
        return Ok(Some(json_response(&serde_json::json!({ "retention": retention }), 200)?));
    }

    if pathname == "/api/ai/retention" && (method == Method::Put || method == Method::Patch) {
        let admin = authenticate(req, env, false, true, true).await?;
        let db = env.d1("DB")?;
        let mut body: AiRetentionConfig = read_json_body(req).await?;
        body.auto_delete_hours = body.auto_delete_hours.clamp(0, 720);
        body.trash_retention_days = body.trash_retention_days.clamp(1, 30);
        let data_json = serde_json::to_string(&body)?;
        let now = now_ms();
        let updated_by = if admin.email.is_empty() {
            admin.uid.clone()
        } else {
            admin.email.clone()
        };
        db.prepare(
            "INSERT INTO app_config (doc_id, data_json, updated_by, updated_at)
             VALUES ('ai_retention', ?, ?, ?)
             ON CONFLICT(doc_id) DO UPDATE SET data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
        )
        .bind(&[d1_str(&data_json), d1_str(&updated_by), d1_i64(now)])?
        .run()
        .await?;
        return Ok(Some(json_response(&serde_json::json!({ "retention": body }), 200)?));
    }

    if pathname == "/api/ai/sessions" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Ai)?;
        let db = env.d1("DB")?;
        let retention = run_ai_retention_sweep(env, &db, &user.uid).await?;
        let active: Vec<AiSessionDto> = db
            .prepare("SELECT * FROM ai_chat_sessions WHERE user_id = ? AND is_trashed = 0 ORDER BY updated_at DESC LIMIT 50")
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?
            .results::<AiSessionRow>()?
            .into_iter()
            .map(map_ai_session_row)
            .collect();
        let trashed: Vec<AiSessionDto> = db
            .prepare("SELECT * FROM ai_chat_sessions WHERE user_id = ? AND is_trashed = 1 ORDER BY COALESCE(trashed_at, updated_at) DESC LIMIT 50")
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?
            .results::<AiSessionRow>()?
            .into_iter()
            .map(map_ai_session_row)
            .collect();
        let quota = get_ai_quota_status(&db).await;
        return Ok(Some(json_response(
            &serde_json::json!({
                "active": active,
                "trashed": trashed,
                "retention": retention,
                "quota": quota,
            }),
            200,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/ai/sessions/") {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
        if !parts.is_empty() {
            let session_id = decode_uri_component(parts[0]);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Ai)?;
            let db = env.d1("DB")?;

            let existing = db
                .prepare("SELECT * FROM ai_chat_sessions WHERE id = ? LIMIT 1")
                .bind(&[d1_str(&session_id)])?
                .first::<AiSessionRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("AI session not found".to_string()))?;
            if existing.user_id != user.uid && user.role != "admin" {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }

            if parts.len() == 2 && parts[1] == "messages" && method == Method::Get {
                let rows = db
                    .prepare("SELECT * FROM ai_chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC")
                    .bind(&[d1_str(&session_id), d1_str(&existing.user_id)])?
                    .all()
                    .await?
                    .results::<AiMessageRow>()?;
                let messages: Vec<Value> = rows
                    .into_iter()
                    .map(|m| {
                        let sources: Value = m
                            .sources_json
                            .as_deref()
                            .and_then(|s| serde_json::from_str(s).ok())
                            .unwrap_or(Value::Array(Vec::new()));
                        serde_json::json!({
                            "id": m.id,
                            "role": m.role,
                            "content": m.content,
                            "model": m.model,
                            "sources": sources,
                            "hasImages": m.has_images.unwrap_or(0) != 0,
                            "createdAt": m.created_at.unwrap_or(0),
                        })
                    })
                    .collect();
                return Ok(Some(json_response(
                    &serde_json::json!({
                        "session": map_ai_session_row(existing),
                        "messages": messages,
                    }),
                    200,
                )?));
            }

            if parts.len() == 2 && parts[1] == "trash" && method == Method::Post {
                let retention = load_ai_retention(&db).await;
                trash_ai_session_record(
                    env,
                    &db,
                    &session_id,
                    &existing.user_id,
                    retention.archive_to_telegram,
                )
                .await?;
                return Ok(Some(json_response(&serde_json::json!({ "ok": true }), 200)?));
            }

            if parts.len() == 2 && parts[1] == "restore" && method == Method::Post {
                let now = now_ms();
                db.prepare("UPDATE ai_chat_sessions SET is_trashed = 0, trashed_at = NULL, updated_at = ? WHERE id = ?")
                    .bind(&[d1_i64(now), d1_str(&session_id)])?
                    .run()
                    .await?;
                return Ok(Some(json_response(&serde_json::json!({ "ok": true }), 200)?));
            }

            if parts.len() == 1 && method == Method::Delete {
                if let Some(mid) = existing.telegram_archive_message_id {
                    crate::telegram::delete_message_best_effort(env, mid).await;
                }
                db.batch(vec![
                    db.prepare("DELETE FROM ai_chat_messages WHERE session_id = ?")
                        .bind(&[d1_str(&session_id)])?,
                    db.prepare("DELETE FROM ai_chat_sessions WHERE id = ?")
                        .bind(&[d1_str(&session_id)])?,
                ])
                .await?;
                return Ok(Some(json_response(&serde_json::json!({ "ok": true }), 200)?));
            }
        }
    }

    if pathname == "/api/ai/generate" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Ai)?;

        let body: GenerateBody = read_json_body(req).await?;
        let user_content = body
            .user_content
            .or(body.prompt)
            .or(body.content)
            .unwrap_or_default()
            .trim()
            .to_string();
        if user_content.is_empty() {
            return Err(AppError::BadRequest("userContent is required".to_string()));
        }
        let system_prompt = body.system_prompt.unwrap_or_default().trim().to_string();
        let max_tokens = body.max_tokens.unwrap_or(1024).clamp(64, 4096);

        let mut messages = Vec::with_capacity(2);
        if !system_prompt.is_empty() {
            messages.push(serde_json::json!({
                "role": "system",
                "content": system_prompt,
            }));
        }
        messages.push(serde_json::json!({
            "role": "user",
            "content": user_content,
        }));

        let (text, used_provider, used_model) = run_configured_ai(
            env,
            body.provider.as_deref(),
            body.model.as_deref(),
            &messages,
            max_tokens,
            user.role == "admin",
        )
        .await?;

        return Ok(Some(json_response(
            &serde_json::json!({
                "text": text,
                "provider": used_provider,
                "model": used_model,
            }),
            200,
        )?));
    }

    if pathname == "/api/ai/chat" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Ai)?;

        let body: AiChatBody = read_json_body(req).await?;
        let mut cleaned_turns: Vec<(String, String, Vec<(String, String)>)> = Vec::new();
        for m in body.messages.into_iter().rev().take(16).collect::<Vec<_>>().into_iter().rev() {
            let text = m.content.trim().to_string();
            let imgs = validate_chat_images(&m.images)?;
            if text.is_empty() && imgs.is_empty() {
                continue;
            }
            let role = match m.role.trim().to_lowercase().as_str() {
                "assistant" => "assistant",
                "system" => "system",
                _ => "user",
            };
            cleaned_turns.push((role.to_string(), char_snippet(&text, 4000), imgs));
        }

        if cleaned_turns.is_empty() {
            return Err(AppError::BadRequest("messages is required".to_string()));
        }

        let has_any_images = cleaned_turns.iter().any(|(_, _, imgs)| !imgs.is_empty());
        let last_user_query = cleaned_turns
            .iter()
            .rev()
            .find(|(role, _, _)| role == "user")
            .map(|(_, c, _)| c.clone())
            .unwrap_or_default();

        let mut sources: Vec<WorkspaceItemRef> = Vec::new();
        let mut system_parts = Vec::new();
        if let Some(sp) = body.system_prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            system_parts.push(sp.to_string());
        } else {
            system_parts.push(
                "Bạn là trợ lý AI hữu ích, trả lời rõ ràng, chính xác bằng tiếng Việt (hoặc theo ngôn ngữ người dùng)."
                    .to_string(),
            );
        }

        if body.search_workspace && !last_user_query.is_empty() {
            let db = env.d1("DB")?;
            sources =
                collect_workspace_candidates(&db, &user, &last_user_query, true, None, 8).await?;
            if !sources.is_empty() {
                let mut ctx = String::from(
                    "\nNgữ cảnh dữ liệu từ workspace của người dùng (hãy ưu tiên trích dẫn tên mục phù hợp khi trả lời):\n",
                );
                for (idx, item) in sources.iter().enumerate() {
                    ctx.push_str(&format!(
                        "{}. [{}] {} (id={}): {}\n",
                        idx + 1,
                        item.kind,
                        item.title,
                        item.id,
                        item.snippet
                    ));
                }
                system_parts.push(ctx);
            }
        }

        let mut ai_messages = Vec::with_capacity(cleaned_turns.len() + 1);
        ai_messages.push(serde_json::json!({
            "role": "system",
            "content": system_parts.join("\n"),
        }));
        for (role, content, imgs) in cleaned_turns {
            if role == "system" {
                continue;
            }
            if imgs.is_empty() {
                ai_messages.push(serde_json::json!({
                    "role": role,
                    "content": content,
                }));
            } else {
                let text_part = if content.is_empty() {
                    "Hãy phân tích hình ảnh đính kèm."
                } else {
                    content.as_str()
                };
                let mut parts = vec![serde_json::json!({
                    "type": "text",
                    "text": text_part,
                })];
                for (mime, b64) in imgs {
                    parts.push(serde_json::json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:{mime};base64,{b64}")
                        }
                    }));
                }
                ai_messages.push(serde_json::json!({
                    "role": role,
                    "content": parts,
                }));
            }
        }

        let last_user_text = last_user_query.clone();

        let max_tokens = body.max_tokens.unwrap_or(1400).clamp(64, 4096);
        let req_provider_norm = body
            .provider
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(normalize_provider_name);
        let active_provider = match req_provider_norm {
            Some(ref p) => p.clone(),
            None => load_ai_config(env).await?.provider,
        };
        let effective_model = if active_provider == "cloudflare" {
            resolve_effective_chat_model(body.model.as_deref(), has_any_images)
        } else {
            body.model.clone()
        };
        let (text, used_provider, used_model) = run_configured_ai(
            env,
            req_provider_norm.as_deref(),
            effective_model.as_deref(),
            &ai_messages,
            max_tokens,
            user.role == "admin",
        )
        .await?;

        let db = env.d1("DB")?;
        let session_id = body
            .session_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);
        if body.session_id.as_deref().map(str::trim).filter(|s| !s.is_empty()).is_some() {
            #[derive(Deserialize)]
            struct OwnerRow {
                user_id: String,
            }
            if let Some(ex) = db
                .prepare("SELECT user_id FROM ai_chat_sessions WHERE id = ? LIMIT 1")
                .bind(&[d1_str(&session_id)])?
                .first::<OwnerRow>(None)
                .await?
            {
                if ex.user_id != user.uid {
                    return Err(AppError::Forbidden("Forbidden".to_string()));
                }
            }
        }
        let now = now_ms();
        let title_seed = if last_user_text.is_empty() {
            "Phân tích hình ảnh".to_string()
        } else {
            char_snippet(&last_user_text, 48)
        };
        let sources_json = serde_json::to_string(&sources).unwrap_or_else(|_| "[]".to_string());
        let user_msg_content = if last_user_text.is_empty() && has_any_images {
            "[Hình ảnh đính kèm]".to_string()
        } else {
            last_user_text
        };

        let _ = db
            .batch(vec![
                db.prepare(
                    "INSERT INTO ai_chat_sessions (id, user_id, title, model, is_trashed, created_at, updated_at)
                     VALUES (?, ?, ?, ?, 0, ?, ?)
                     ON CONFLICT(id) DO UPDATE SET model = excluded.model, updated_at = excluded.updated_at
                     WHERE ai_chat_sessions.user_id = excluded.user_id",
                )
                .bind(&[
                    d1_str(&session_id),
                    d1_str(&user.uid),
                    d1_str(&title_seed),
                    d1_str(&used_model),
                    d1_i64(now),
                    d1_i64(now),
                ])?,
                db.prepare(
                    "INSERT INTO ai_chat_messages (id, session_id, user_id, role, content, model, sources_json, has_images, created_at)
                     VALUES (?, ?, ?, 'user', ?, NULL, NULL, ?, ?)",
                )
                .bind(&[
                    d1_str(&generate_id()),
                    d1_str(&session_id),
                    d1_str(&user.uid),
                    d1_str(&user_msg_content),
                    d1_bool(has_any_images),
                    d1_i64(now),
                ])?,
                db.prepare(
                    "INSERT INTO ai_chat_messages (id, session_id, user_id, role, content, model, sources_json, has_images, created_at)
                     VALUES (?, ?, ?, 'assistant', ?, ?, ?, 0, ?)",
                )
                .bind(&[
                    d1_str(&generate_id()),
                    d1_str(&session_id),
                    d1_str(&user.uid),
                    d1_str(&text),
                    d1_str(&used_model),
                    d1_str(&sources_json),
                    d1_i64(now + 1),
                ])?,
            ])
            .await;

        let quota = get_ai_quota_status(&db).await;
        return Ok(Some(json_response(
            &serde_json::json!({
                "sessionId": session_id,
                "text": text,
                "provider": used_provider,
                "model": used_model,
                "sources": sources,
                "quota": quota,
            }),
            200,
        )?));
    }

    if pathname == "/api/ai/search" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Ai)?;

        let body: AiSearchBody = read_json_body(req).await?;
        let query = body.query.trim().to_string();
        if query.is_empty() {
            return Err(AppError::BadRequest("query is required".to_string()));
        }

        let include_all = body.scope.as_deref() == Some("all");
        let folder_id = body
            .folder_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let db = env.d1("DB")?;
        let candidates =
            collect_workspace_candidates(&db, &user, &query, include_all, folder_id, 25).await?;

        if candidates.is_empty() {
            return Ok(Some(json_response(
                &serde_json::json!({
                    "answer": "Không có dữ liệu phù hợp trong phạm vi tìm kiếm hiện tại.",
                    "matches": [],
                    "provider": "cloudflare",
                    "model": DEFAULT_CF_MODEL,
                }),
                200,
            )?));
        }

        let mut catalog_lines = String::new();
        let mut by_id: HashMap<String, WorkspaceItemRef> = HashMap::new();
        for item in &candidates {
            catalog_lines.push_str(&format!(
                "- id=\"{}\" kind=\"{}\" title=\"{}\" snippet=\"{}\"\n",
                item.id,
                item.kind,
                item.title.replace('"', "'"),
                item.snippet.replace('"', "'")
            ));
            by_id.insert(item.id.clone(), item.clone());
        }

        let sys_prompt = "You are a precise workspace search assistant. Reply ONLY with valid JSON (no markdown fences) matching this exact schema: {\"answer\":\"concise Vietnamese summary answering the user query\",\"matches\":[{\"kind\":\"note|skill|file\",\"id\":\"exact id from list\",\"reason\":\"short Vietnamese reason why it matches\"}]}. Pick up to 6 most relevant items from the provided list only.";
        let user_msg = format!("User query: {query}\n\nAvailable items:\n{catalog_lines}");
        let messages = vec![
            serde_json::json!({ "role": "system", "content": sys_prompt }),
            serde_json::json!({ "role": "user", "content": user_msg }),
        ];

        let (raw_text, used_provider, used_model) =
            run_configured_ai(env, None, body.model.as_deref(), &messages, 900, user.role == "admin").await?;
        let parsed = parse_ai_search_json(&raw_text);

        let mut resolved_matches: Vec<WorkspaceItemRef> = Vec::new();
        let mut seen_ids = std::collections::HashSet::new();
        for (_kind, id, reason) in parsed.matches {
            if seen_ids.contains(&id) {
                continue;
            }
            if let Some(mut item) = by_id.get(&id).cloned() {
                item.reason = if reason.is_empty() {
                    "Phù hợp với truy vấn".to_string()
                } else {
                    reason
                };
                seen_ids.insert(id);
                resolved_matches.push(item);
            }
        }

        if resolved_matches.is_empty() {
            for mut item in candidates.into_iter().filter(|c| c.score > 0).take(5) {
                item.reason = "Khớp từ khóa liên quan".to_string();
                resolved_matches.push(item);
            }
        }

        return Ok(Some(json_response(
            &serde_json::json!({
                "answer": parsed.answer,
                "matches": resolved_matches,
                "provider": used_provider,
                "model": used_model,
            }),
            200,
        )?));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::providers::{format_provider_http_error, ChatImageInput, MAX_CHAT_IMAGE_BASE64_LEN};

    #[test]
    fn generate_body_accepts_simultaneous_user_content_prompt_and_content() {
        let raw = r#"{
            "systemPrompt": "Format HTML",
            "userContent": "<p>Hello</p>",
            "prompt": "<p>Hello</p>",
            "content": "<p>Hello</p>",
            "temperature": 0.2
        }"#;
        let parsed: GenerateBody = serde_json::from_str(raw).expect("should deserialize cleanly");
        assert_eq!(parsed.user_content.as_deref(), Some("<p>Hello</p>"));
        assert_eq!(parsed.prompt.as_deref(), Some("<p>Hello</p>"));
        assert_eq!(parsed.content.as_deref(), Some("<p>Hello</p>"));
        assert_eq!(parsed.system_prompt.as_deref(), Some("Format HTML"));
    }

    #[test]
    fn extract_ai_text_handles_all_supported_response_shapes() {
        let cf_direct = serde_json::json!({ "response": "  Xin chao  " });
        assert_eq!(extract_ai_text(&cf_direct).as_deref(), Some("Xin chao"));

        let cf_nested = serde_json::json!({ "result": { "response": "Nested ok" } });
        assert_eq!(extract_ai_text(&cf_nested).as_deref(), Some("Nested ok"));

        let openai = serde_json::json!({
            "choices": [{ "message": { "content": "OpenAI ok" } }]
        });
        assert_eq!(extract_ai_text(&openai).as_deref(), Some("OpenAI ok"));
    }

    #[test]
    fn parse_ai_search_json_handles_plain_fenced_and_malformed_text() {
        let plain = r#"{"answer":"Tìm thấy 1 note","matches":[{"kind":"note","id":"n1","reason":"Chứa token"}]}"#;
        let p1 = parse_ai_search_json(plain);
        assert_eq!(p1.answer, "Tìm thấy 1 note");
        assert_eq!(p1.matches.len(), 1);
        assert_eq!(p1.matches[0].1, "n1");

        let fenced = "```json\n{\"answer\":\"Ok\",\"matches\":[{\"kind\":\"skill\",\"id\":\"s1\",\"reason\":\"Match\"}]}\n```";
        let p2 = parse_ai_search_json(fenced);
        assert_eq!(p2.answer, "Ok");
        assert_eq!(p2.matches[0].0, "skill");

        let malformed = "Tôi không thấy JSON nhưng đây là câu trả lời thường.";
        let p3 = parse_ai_search_json(malformed);
        assert_eq!(p3.answer, malformed);
        assert!(p3.matches.is_empty());
    }

    #[test]
    fn validate_chat_images_enforces_count_mime_and_size() {
        let valid = vec![ChatImageInput {
            mime_type: "IMAGE/JPG".to_string(),
            data_base64: "AQID".to_string(),
        }];
        let res = validate_chat_images(&valid).expect("valid jpeg");
        assert_eq!(res[0].0, "image/jpeg");

        let bad_mime = vec![ChatImageInput {
            mime_type: "image/svg+xml".to_string(),
            data_base64: "AQID".to_string(),
        }];
        assert!(validate_chat_images(&bad_mime).is_err());

        let too_many: Vec<ChatImageInput> = (0..4)
            .map(|_| ChatImageInput {
                mime_type: "image/png".to_string(),
                data_base64: "AQID".to_string(),
            })
            .collect();
        assert!(validate_chat_images(&too_many).is_err());

        let too_large = vec![ChatImageInput {
            mime_type: "image/webp".to_string(),
            data_base64: "A".repeat(MAX_CHAT_IMAGE_BASE64_LEN + 1),
        }];
        assert!(validate_chat_images(&too_large).is_err());

        assert_eq!(
            resolve_effective_chat_model(Some("@cf/meta/llama-3.1-8b-instruct-fast"), true).as_deref(),
            Some(VISION_CF_MODEL)
        );
        assert_eq!(
            resolve_effective_chat_model(Some("@cf/meta/llama-3.1-8b-instruct-fast"), false).as_deref(),
            Some("@cf/meta/llama-3.1-8b-instruct-fast")
        );
    }

    #[test]
    fn classify_model_modalities_and_free_flags_work() {
        assert_eq!(
            classify_model_modalities("gemini", "gemini-2.5-flash", &[]),
            vec!["chat", "image", "video", "audio"]
        );
        assert_eq!(
            classify_model_modalities("cloudflare", "@cf/google/gemma-3-12b-it", &[]),
            vec!["chat", "image"]
        );
        assert_eq!(
            classify_model_modalities("groq", "whisper-large-v3-turbo", &[]),
            vec!["audio"]
        );
        assert!(is_model_free("openrouter", "deepseek/deepseek-r1:free", None));
        assert!(!is_model_free("openrouter", "openai/gpt-4o", Some(0.000005)));
        assert!(is_model_free("cerebras", "llama3.1-8b", None));
    }

    #[test]
    fn utc_day_key_and_retention_cutoffs_are_accurate() {
        assert_eq!(utc_day_key_from_ms(0), "1970-01-01");
        // 2026-12-07T00:00:00Z = 1796601600_000 ms
        assert_eq!(utc_day_key_from_ms(1_796_601_600_000), "2026-12-07");

        let now = 1_796_601_600_000;
        assert!(!should_auto_trash(now - 3_500_000, now, 1));
        assert!(should_auto_trash(now - 3_600_000, now, 1));
        assert!(!should_auto_trash(0, now, 0));

        assert!(!should_purge_trash(now - 6 * 86_400_000, now, 7));
        assert!(should_purge_trash(now - 7 * 86_400_000, now, 7));
        assert!(should_purge_trash(now - 30 * 86_400_000, now, 30));
    }

    #[test]
    fn extract_ai_text_handles_gemini_parts_and_openrouter_reasoning_and_blocks() {
        let gemini = serde_json::json!({
            "candidates": [{
                "content": {
                    "parts": [
                        { "text": "thinking...", "thought": true },
                        { "text": "Xin chào từ Gemini!" }
                    ]
                }
            }]
        });
        assert_eq!(extract_ai_text(&gemini).as_deref(), Some("Xin chào từ Gemini!"));

        let or_blocks = serde_json::json!({
            "choices": [{
                "message": {
                    "content": [{ "type": "text", "text": "Part 1 " }, { "type": "text", "text": "Part 2" }]
                }
            }]
        });
        assert_eq!(extract_ai_text(&or_blocks).as_deref(), Some("Part 1 Part 2"));

        let or_reasoning = serde_json::json!({
            "choices": [{
                "message": {
                    "content": "",
                    "reasoning": "Reasoning answer fallback"
                }
            }]
        });
        assert_eq!(extract_ai_text(&or_reasoning).as_deref(), Some("Reasoning answer fallback"));
    }

    #[test]
    fn normalize_messages_for_gemma_folds_system_into_first_user() {
        let msgs = vec![
            serde_json::json!({ "role": "system", "content": "Bạn là trợ lý." }),
            serde_json::json!({ "role": "user", "content": "Xin chào" }),
        ];
        let out = normalize_messages_for_model("google/gemma-4-26b-a4b-it:free", &msgs);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["role"], "user");
        assert!(out[0]["content"].as_str().unwrap().contains("Bạn là trợ lý."));
        assert!(out[0]["content"].as_str().unwrap().contains("Xin chào"));
    }

    #[test]
    fn ai_config_deserializes_and_dedups_multi_provider_enabled_models() {
        let raw = r#"{
            "provider": "gemini",
            "model": "gemini-2.5-flash",
            "enabledModels": [
                { "id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash", "provider": "gemini", "free": true, "modalities": ["chat", "image"] },
                { "id": "gemini-2.5-flash", "label": "Duplicate", "provider": "google", "free": true },
                { "id": "deepseek/deepseek-r1:free", "label": "", "provider": "openrouter", "free": true },
                { "id": "   ", "label": "Empty", "provider": "cloudflare", "free": true }
            ]
        }"#;
        let parsed: AiConfigData = serde_json::from_str(raw).expect("AiConfigData parses");
        let sanitized = sanitize_enabled_models(parsed.enabled_models);
        assert_eq!(sanitized.len(), 2);
        assert_eq!(sanitized[0].provider, "gemini");
        assert_eq!(sanitized[0].id, "gemini-2.5-flash");
        assert_eq!(sanitized[1].provider, "openrouter");
        assert_eq!(sanitized[1].label, "deepseek/deepseek-r1:free");
        assert!(!sanitized[1].modalities.is_empty());
    }

    #[test]
    fn format_provider_http_error_formats_429_and_400_cleanly() {
        let err_429 = format_provider_http_error(
            "openrouter",
            "google/gemma-4-26b-a4b-it:free",
            429,
            r#"{"error":{"code":429}}"#,
        );
        assert_eq!(err_429.status(), 429);
        assert!(err_429.message().contains("HTTP 429"));
        assert!(err_429.message().contains("openrouter"));

        let err_400 = format_provider_http_error("gemini", "gemini-2.5-flash", 400, "bad payload");
        assert_eq!(err_400.status(), 400);
        assert!(err_400.message().contains("HTTP 400"));
        assert!(err_400.message().contains("bad payload"));
    }

    #[test]
    fn is_valid_gemini_model_id_blocks_path_traversal_and_query_injection() {
        assert!(is_valid_gemini_model_id("gemini-2.5-flash"));
        assert!(is_valid_gemini_model_id("models/gemini-2.0-flash-lite"));
        assert!(!is_valid_gemini_model_id("../admin"));
        assert!(!is_valid_gemini_model_id("gemini-2.5-flash?key=evil"));
        assert!(!is_valid_gemini_model_id("gemini/flash"));
        assert!(is_valid_provider_model_id("meta/llama-3.3-70b-instruct"));
        assert!(!is_valid_provider_model_id("meta/../secret"));
        assert!(!is_valid_provider_model_id("bad?query=1"));
    }
}

