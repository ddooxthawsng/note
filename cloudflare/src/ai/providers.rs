use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{D1Database, Env, Fetch, Headers, Method, Request, RequestInit};

use crate::error::AppError;
use crate::domain::QUOTA_BLOCK_PERCENT;
use super::{get_ai_quota_status, load_ai_config, record_workers_ai_usage, LoadedAiConfig};

pub const DEFAULT_CF_MODEL: &str = "@cf/meta/llama-3.1-8b-instruct-fast";
pub const VISION_CF_MODEL: &str = "@cf/google/gemma-3-12b-it";
pub(super) const MAX_CHAT_IMAGES_PER_MSG: usize = 3;
pub(super) const MAX_CHAT_IMAGE_BASE64_LEN: usize = 1_000_000;

pub(super) const ALLOWED_FREE_CF_MODELS: &[&str] = &[
    "@cf/meta/llama-3.1-8b-instruct-fast",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "@cf/qwen/qwen2.5-coder-32b-instruct",
    "@cf/google/gemma-3-12b-it",
];

pub fn normalize_provider_name(raw: &str) -> String {
    match raw.trim().to_lowercase().as_str() {
        "gemini" | "google" => "gemini".to_string(),
        "groq" => "groq".to_string(),
        "openrouter" => "openrouter".to_string(),
        "cerebras" => "cerebras".to_string(),
        "mistral" => "mistral".to_string(),
        "nvidia" | "nim" => "nvidia".to_string(),
        _ => "cloudflare".to_string(),
    }
}

pub fn provider_chat_endpoint(provider: &str) -> Option<&'static str> {
    match provider {
        "gemini" => Some("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"),
        "groq" => Some("https://api.groq.com/openai/v1/chat/completions"),
        "openrouter" => Some("https://openrouter.ai/api/v1/chat/completions"),
        "cerebras" => Some("https://api.cerebras.ai/v1/chat/completions"),
        "mistral" => Some("https://api.mistral.ai/v1/chat/completions"),
        "nvidia" => Some("https://integrate.api.nvidia.com/v1/chat/completions"),
        _ => None,
    }
}


#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ChatImageInput {
    #[serde(default)]
    pub(super) mime_type: String,
    #[serde(default)]
    pub(super) data_base64: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ChatTurnInput {
    #[serde(default)]
    pub(super) role: String,
    #[serde(default)]
    pub(super) content: String,
    #[serde(default)]
    pub(super) images: Vec<ChatImageInput>,
}

pub(super) fn validate_chat_images(images: &[ChatImageInput]) -> Result<Vec<(String, String)>, AppError> {
    if images.len() > MAX_CHAT_IMAGES_PER_MSG {
        return Err(AppError::BadRequest(format!(
            "Tối đa {MAX_CHAT_IMAGES_PER_MSG} ảnh mỗi tin nhắn"
        )));
    }
    let mut validated = Vec::with_capacity(images.len());
    for img in images {
        let raw_mime = img.mime_type.trim().to_ascii_lowercase();
        let mime = match raw_mime.as_str() {
            "image/jpeg" | "image/jpg" => "image/jpeg",
            "image/png" => "image/png",
            "image/webp" => "image/webp",
            _ => {
                return Err(AppError::BadRequest(
                    "Chỉ hỗ trợ ảnh JPEG, PNG hoặc WEBP".to_string(),
                ));
            }
        };
        let b64 = img.data_base64.trim();
        if b64.is_empty() || b64.len() > MAX_CHAT_IMAGE_BASE64_LEN {
            return Err(AppError::BadRequest(
                "Ảnh quá lớn (giới hạn tối đa ~750KB sau nén)".to_string(),
            ));
        }
        validated.push((mime.to_string(), b64.to_string()));
    }
    Ok(validated)
}

pub(super) fn resolve_effective_chat_model(requested: Option<&str>, has_images: bool) -> Option<String> {
    let trimmed = requested.map(str::trim).filter(|s| !s.is_empty());
    if !has_images {
        return trimmed.map(|s| s.to_string());
    }
    match trimmed {
        None => Some(VISION_CF_MODEL.to_string()),
        Some(m) if ALLOWED_FREE_CF_MODELS.contains(&m) && m != VISION_CF_MODEL => {
            Some(VISION_CF_MODEL.to_string())
        }
        Some(m) => Some(m.to_string()),
    }
}

pub fn extract_ai_text(val: &Value) -> Option<String> {
    if let Some(s) = val
        .get("response")
        .and_then(|v| v.as_str())
        .or_else(|| val.pointer("/result/response").and_then(|v| v.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(s.to_string());
    }

    if let Some(msg) = val.pointer("/choices/0/message") {
        if let Some(s) = msg
            .get("content")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(s.to_string());
        }
        if let Some(arr) = msg.get("content").and_then(|v| v.as_array()) {
            let joined = arr
                .iter()
                .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("");
            if !joined.trim().is_empty() {
                return Some(joined.trim().to_string());
            }
        }
        if let Some(r) = msg
            .get("reasoning")
            .or_else(|| msg.get("reasoning_content"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(r.to_string());
        }
    }

    if let Some(parts) = val
        .pointer("/candidates/0/content/parts")
        .and_then(|v| v.as_array())
    {
        let non_thought: Vec<&str> = parts
            .iter()
            .filter(|p| p.get("thought").and_then(|t| t.as_bool()) != Some(true))
            .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
            .collect();
        let combined = non_thought.join("").trim().to_string();
        if !combined.is_empty() {
            return Some(combined);
        }
        let any_text: Vec<&str> = parts
            .iter()
            .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
            .collect();
        let fallback = any_text.join("").trim().to_string();
        if !fallback.is_empty() {
            return Some(fallback);
        }
    }

    None
}

pub fn normalize_messages_for_model(model: &str, messages: &[Value]) -> Vec<Value> {
    if !model.to_lowercase().contains("gemma") {
        return messages.to_vec();
    }
    let mut system_chunks: Vec<String> = Vec::new();
    let mut non_system: Vec<Value> = Vec::new();
    for msg in messages {
        let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("user");
        if role == "system" {
            if let Some(txt) = msg.get("content").and_then(|v| v.as_str()) {
                let clean = txt.trim();
                if !clean.is_empty() {
                    system_chunks.push(clean.to_string());
                }
            }
        } else {
            non_system.push(msg.clone());
        }
    }
    if system_chunks.is_empty() {
        return non_system;
    }
    let sys_prefix = system_chunks.join("\n\n");
    if let Some(first_user) = non_system
        .iter_mut()
        .find(|m| m.get("role").and_then(|r| r.as_str()) == Some("user"))
    {
        if let Some(obj) = first_user.as_object_mut() {
            match obj.get("content").cloned() {
                Some(Value::String(s)) => {
                    obj.insert(
                        "content".to_string(),
                        Value::String(format!("{sys_prefix}\n\n{s}")),
                    );
                }
                Some(Value::Array(mut arr)) => {
                    let mut prepended = vec![serde_json::json!({
                        "type": "text",
                        "text": sys_prefix,
                    })];
                    prepended.append(&mut arr);
                    obj.insert("content".to_string(), Value::Array(prepended));
                }
                _ => {}
            }
        }
        non_system
    } else {
        let mut out = vec![serde_json::json!({ "role": "user", "content": sys_prefix })];
        out.extend(non_system);
        out
    }
}

pub(crate) fn format_provider_http_error(
    provider: &str,
    model: &str,
    status: u16,
    body_text: &str,
) -> AppError {
    if status == 429 {
        return AppError::TooManyRequests(format!(
            "Model '{model}' trên '{provider}' đang bị giới hạn tốc độ tạm thời (HTTP 429). Hãy thử lại sau vài giây hoặc chuyển sang model khác đã bật trong Chat AI."
        ));
    }
    let snippet: String = body_text.chars().take(240).collect();
    AppError::BadRequest(format!(
        "AI provider '{provider}' ({model}) trả lỗi HTTP {status}: {snippet}"
    ))
}

pub fn is_valid_gemini_model_id(model: &str) -> bool {
    let clean = model.trim().strip_prefix("models/").unwrap_or(model.trim());
    !clean.is_empty()
        && clean.len() <= 128
        && !clean.contains("..")
        && clean
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

pub fn is_valid_provider_model_id(model: &str) -> bool {
    let clean = model.trim();
    !clean.is_empty()
        && clean.len() <= 160
        && !clean.contains("..")
        && !clean.contains('?')
        && !clean.contains('#')
        && clean
            .bytes()
            .all(|b| b.is_ascii_graphic() && b != b'\\' && b != b':')
}

pub(super) async fn run_gemini_native(
    api_key: &str,
    model: &str,
    messages: &[Value],
    max_tokens: u32,
) -> Result<String, AppError> {
    let clean_model = model.trim().strip_prefix("models/").unwrap_or(model.trim());
    if !is_valid_gemini_model_id(clean_model) {
        return Err(AppError::BadRequest("Model Google Gemini không hợp lệ.".to_string()));
    }
    let is_gemma = clean_model.to_lowercase().contains("gemma");

    let mut system_texts: Vec<String> = Vec::new();
    let mut contents: Vec<Value> = Vec::new();

    for msg in messages {
        let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("user");
        if role == "system" {
            if let Some(txt) = msg.get("content").and_then(|v| v.as_str()) {
                let clean = txt.trim();
                if !clean.is_empty() {
                    system_texts.push(clean.to_string());
                }
            }
            continue;
        }
        let gemini_role = if role == "assistant" { "model" } else { "user" };
        let mut parts: Vec<Value> = Vec::new();
        match msg.get("content") {
            Some(Value::String(s)) => {
                if !s.trim().is_empty() {
                    parts.push(serde_json::json!({ "text": s }));
                }
            }
            Some(Value::Array(arr)) => {
                for item in arr {
                    let t = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if t == "text" {
                        if let Some(txt) = item.get("text").and_then(|v| v.as_str()) {
                            if !txt.trim().is_empty() {
                                parts.push(serde_json::json!({ "text": txt }));
                            }
                        }
                    } else if t == "image_url" {
                        if let Some(data_url) = item.pointer("/image_url/url").and_then(|v| v.as_str()) {
                            if let Some(rest) = data_url.strip_prefix("data:") {
                                if let Some((meta, b64)) = rest.split_once(",") {
                                    let mime = meta.split(';').next().unwrap_or("image/jpeg").trim();
                                    parts.push(serde_json::json!({
                                        "inlineData": {
                                            "mimeType": mime,
                                            "data": b64,
                                        }
                                    }));
                                }
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        if !parts.is_empty() {
            contents.push(serde_json::json!({
                "role": gemini_role,
                "parts": parts,
            }));
        }
    }

    let mut body_obj = serde_json::Map::new();
    let sys_joined = system_texts.join("\n\n");
    if !sys_joined.is_empty() {
        if is_gemma {
            if let Some(first_user) = contents
                .iter_mut()
                .find(|c| c.get("role").and_then(|r| r.as_str()) == Some("user"))
            {
                if let Some(arr) = first_user.get_mut("parts").and_then(|p| p.as_array_mut()) {
                    arr.insert(0, serde_json::json!({ "text": sys_joined }));
                }
            } else {
                contents.insert(
                    0,
                    serde_json::json!({
                        "role": "user",
                        "parts": [{ "text": sys_joined }],
                    }),
                );
            }
        } else {
            body_obj.insert(
                "systemInstruction".to_string(),
                serde_json::json!({ "parts": [{ "text": sys_joined }] }),
            );
        }
    }
    body_obj.insert("contents".to_string(), Value::Array(contents));
    body_obj.insert(
        "generationConfig".to_string(),
        serde_json::json!({ "maxOutputTokens": max_tokens }),
    );

    let encoded_key =
        url::form_urlencoded::byte_serialize(api_key.trim().as_bytes()).collect::<String>();
    let endpoint = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{clean_model}:generateContent?key={encoded_key}"
    );
    let headers = Headers::new();
    headers.set("Content-Type", "application/json")?;
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_headers(headers);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(
        &Value::Object(body_obj).to_string(),
    )));

    let req = Request::new_with_init(&endpoint, &init)?;
    let mut res = Fetch::Request(req).send().await?;
    let status = res.status_code();
    let body_text = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(format_provider_http_error("gemini", clean_model, status, &body_text));
    }
    let json: Value = serde_json::from_str(&body_text)
        .map_err(|_| AppError::Internal("Phản hồi JSON từ Google Gemini không hợp lệ".to_string()))?;
    extract_ai_text(&json).ok_or_else(|| {
        let finish = json
            .pointer("/candidates/0/finishReason")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown");
        AppError::BadRequest(format!(
            "Google Gemini ({clean_model}) không trả về văn bản (finishReason={finish})."
        ))
    })
}

pub(super) async fn run_workers_ai(
    env: &Env,
    model: &str,
    messages: &[Value],
    max_tokens: u32,
) -> Result<(String, String), AppError> {
    let db = env.d1("DB")?;
    let quota = get_ai_quota_status(&db).await;
    if quota.used_percent >= QUOTA_BLOCK_PERCENT {
        return Err(AppError::TooManyRequests(
            "Đã đạt >= 95% giới hạn AI miễn phí trong ngày (10,000 neurons). Vui lòng nhập API Key nhà cung cấp khác (Gemini/Groq/Cerebras/Mistral/OpenRouter) trong Settings.".to_string(),
        ));
    }

    let cf_model = if ALLOWED_FREE_CF_MODELS.contains(&model) {
        model.to_string()
    } else {
        DEFAULT_CF_MODEL.to_string()
    };
    let ai = env
        .ai("AI")
        .map_err(|e| AppError::Internal(format!("Workers AI binding unavailable: {e}")))?;
    let res: Value = ai
        .run(
            &cf_model,
            serde_json::json!({
                "messages": messages,
                "max_tokens": max_tokens,
            }),
        )
        .await
        .map_err(|e| AppError::Internal(format!("Workers AI inference failed: {e}")))?;

    let has_img = messages
        .iter()
        .any(|m| m.get("content").and_then(|c| c.as_array()).is_some());
    let est = 60 + (max_tokens / 12) as i64 + if has_img { 120 } else { 0 };
    record_workers_ai_usage(&db, est).await;

    let text = extract_ai_text(&res)
        .ok_or_else(|| AppError::Internal("Workers AI returned an empty response".to_string()))?;
    Ok((text, cf_model))
}

pub(super) async fn run_openai_compatible(
    provider: &str,
    endpoint: &str,
    api_key: &str,
    model: &str,
    messages: &[Value],
    max_tokens: u32,
) -> Result<String, AppError> {
    let headers = Headers::new();
    headers.set("Content-Type", "application/json")?;
    headers.set("Authorization", &format!("Bearer {api_key}"))?;
    headers.set("User-Agent", "tool-note-cloudflare-worker")?;
    if provider == "openrouter" {
        headers.set("HTTP-Referer", "https://thangdo-note.pages.dev")?;
        headers.set("X-Title", "Tool-Note")?;
    }

    let prepared_messages = normalize_messages_for_model(model, messages);
    let payload = serde_json::json!({
        "model": model,
        "messages": prepared_messages,
        "max_tokens": max_tokens,
    })
    .to_string();

    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_headers(headers);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));

    let req = Request::new_with_init(endpoint, &init)?;
    let mut res = Fetch::Request(req).send().await?;
    let status = res.status_code();
    let body_text = res.text().await.unwrap_or_default();

    if !(200..300).contains(&status) {
        return Err(format_provider_http_error(provider, model, status, &body_text));
    }

    let json: Value = serde_json::from_str(&body_text)
        .map_err(|_| AppError::Internal(format!("Invalid JSON from AI provider '{provider}'")))?;
    extract_ai_text(&json)
        .ok_or_else(|| AppError::Internal(format!("Empty response from AI provider '{provider}'")))
}

pub(crate) fn is_model_allowed_for_user(
    cfg: &LoadedAiConfig,
    provider: &str,
    model: &str,
    is_admin: bool,
) -> bool {
    if is_admin {
        return true;
    }
    let clean_provider = normalize_provider_name(provider);
    let clean_model = model.trim();
    if clean_provider == cfg.provider && clean_model == cfg.model {
        return true;
    }
    if cfg
        .enabled_models
        .iter()
        .any(|m| normalize_provider_name(&m.provider) == clean_provider && m.id.trim() == clean_model)
    {
        return true;
    }
    if clean_provider == "cloudflare" && ALLOWED_FREE_CF_MODELS.contains(&clean_model) {
        return true;
    }
    false
}

pub(crate) async fn run_configured_ai(
    env: &Env,
    req_provider: Option<&str>,
    req_model: Option<&str>,
    messages: &[Value],
    max_tokens: u32,
    is_admin: bool,
) -> Result<(String, String, String), AppError> {
    let clean_req_model = req_model
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let cfg = load_ai_config(env).await?;

    let requested_provider = req_provider
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_provider_name);

    // Explicit Cloudflare provider or allowed free @cf/ model uses Workers AI binding
    if requested_provider.as_deref() == Some("cloudflare")
        || (requested_provider.is_none()
            && clean_req_model
                .map(|m| ALLOWED_FREE_CF_MODELS.contains(&m) || m.starts_with("@cf/"))
                .unwrap_or(false))
    {
        let chosen = clean_req_model.unwrap_or(&cfg.model);
        if !is_model_allowed_for_user(&cfg, "cloudflare", chosen, is_admin) {
            return Err(AppError::Forbidden(
                "Model AI này chưa được Admin bật cho tài khoản người dùng.".to_string(),
            ));
        }
        let (text, used_model) = run_workers_ai(env, chosen, messages, max_tokens).await?;
        return Ok((text, "cloudflare".to_string(), used_model));
    }

    let provider = requested_provider.unwrap_or_else(|| cfg.provider.clone());
    let chosen_model = clean_req_model.unwrap_or(&cfg.model);
    if !is_model_allowed_for_user(&cfg, &provider, chosen_model, is_admin) {
        return Err(AppError::Forbidden(
            "Model AI này chưa được Admin bật cho tài khoản người dùng.".to_string(),
        ));
    }
    let api_key = cfg.key_for(&provider);

    if provider != "cloudflare" {
        if chosen_model.starts_with("@cf/") {
            return Err(AppError::BadRequest(format!(
                "Model '{chosen_model}' chỉ thuộc Cloudflare Workers AI. Hãy chọn đúng model của '{provider}' trong Settings."
            )));
        }
        if api_key.is_empty() {
            return Err(AppError::BadRequest(format!(
                "Chưa có API Key cho nhà cung cấp '{provider}'. Vui lòng nhập và bấm 'Lưu cấu hình AI & API Keys' trong Settings > AI."
            )));
        }
        if provider == "gemini" {
            let text = run_gemini_native(&api_key, chosen_model, messages, max_tokens).await?;
            return Ok((text, provider, chosen_model.to_string()));
        }
        if let Some(url) = provider_chat_endpoint(&provider) {
            let text = run_openai_compatible(
                &provider,
                url,
                &api_key,
                chosen_model,
                messages,
                max_tokens,
            )
            .await?;
            return Ok((text, provider, chosen_model.to_string()));
        }
    }

    let (text, used_model) = run_workers_ai(env, chosen_model, messages, max_tokens).await?;
    Ok((text, "cloudflare".to_string(), used_model))
}

