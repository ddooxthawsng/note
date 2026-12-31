use std::cell::RefCell;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{Env, Fetch, Headers, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::crypto::{
    decrypt_if_encrypted_with_aad, encrypt_if_plaintext_with_aad, get_app_enc_keys,
    is_encrypted_secret,
};
use crate::domain::{safe_json_parse, AppConfigRow};
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, json_response, now_ms, read_json_body};

const TELEGRAM_CFG_CACHE_TTL_MS: i64 = 60_000;

thread_local! {
    static TG_CFG_CACHE: RefCell<Option<(TelegramDbConfig, i64)>> = const { RefCell::new(None) };
}

pub fn invalidate_telegram_config_cache() {
    TG_CFG_CACHE.with(|c| {
        *c.borrow_mut() = None;
    });
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TelegramDbConfig {
    #[serde(default)]
    bot_token: String,
    #[serde(default)]
    chat_id: String,
    #[serde(default = "default_true_tg")]
    enabled: bool,
}

fn default_true_tg() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveTelegramConfigBody {
    #[serde(default)]
    bot_token: Option<String>,
    #[serde(default)]
    chat_id: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TestTelegramConfigBody {
    #[serde(default)]
    bot_token: Option<String>,
    #[serde(default)]
    chat_id: Option<String>,
}

pub fn is_valid_telegram_bot_token(token: &str) -> bool {
    let trimmed = token.trim();
    let Some((digits, secret)) = trimmed.split_once(':') else {
        return false;
    };
    !digits.is_empty()
        && digits.chars().all(|c| c.is_ascii_digit())
        && secret.len() >= 20
        && secret
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

pub fn mask_secret(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    if chars.len() <= 8 {
        return "•".repeat(chars.len());
    }
    let head: String = chars.iter().take(6).collect();
    let tail: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{head}••••••{tail}")
}

fn get_env_telegram_creds(env: &Env) -> Option<(String, String)> {
    let token = env
        .secret("TELEGRAM_BOT_TOKEN")
        .or_else(|_| env.var("TELEGRAM_BOT_TOKEN"))
        .ok()
        .map(|v| v.to_string().trim().to_string())
        .filter(|s| !s.is_empty())?;
    let chat_id = env
        .secret("TELEGRAM_CHAT_ID")
        .or_else(|_| env.var("TELEGRAM_CHAT_ID"))
        .ok()
        .map(|v| v.to_string().trim().to_string())
        .filter(|s| !s.is_empty())?;
    Some((token, chat_id))
}

async fn load_db_telegram_config(env: &Env) -> TelegramDbConfig {
    let now = now_ms();
    if let Some(cached) = TG_CFG_CACHE.with(|c| {
        c.borrow()
            .as_ref()
            .filter(|(_, exp)| *exp > now)
            .map(|(cfg, _)| cfg.clone())
    }) {
        return cached;
    }

    let Ok(db) = env.d1("DB") else {
        return TelegramDbConfig::default();
    };
    let row = db
        .prepare("SELECT * FROM app_config WHERE doc_id = 'telegram' LIMIT 1")
        .first::<AppConfigRow>(None)
        .await
        .ok()
        .flatten();
    let mut cfg = row
        .and_then(|r| r.data_json)
        .map(|raw| safe_json_parse::<TelegramDbConfig>(Some(&raw), TelegramDbConfig::default()))
        .unwrap_or_default();
    if is_encrypted_secret(&cfg.bot_token) {
        if let Ok(enc_keys) = get_app_enc_keys(env) {
            cfg.bot_token = decrypt_if_encrypted_with_aad(
                &cfg.bot_token,
                &enc_keys.current,
                enc_keys.prev.as_deref(),
                "app_config:telegram:bot_token",
            )
            .unwrap_or_default();
        }
    }
    TG_CFG_CACHE.with(|c| {
        *c.borrow_mut() = Some((cfg.clone(), now + TELEGRAM_CFG_CACHE_TTL_MS));
    });
    cfg
}

pub async fn get_telegram_creds(env: &Env) -> Option<(String, String)> {
    if let Some(pair) = get_env_telegram_creds(env) {
        return Some(pair);
    }
    let db_cfg = load_db_telegram_config(env).await;
    if !db_cfg.enabled {
        return None;
    }
    let token = db_cfg.bot_token.trim().to_string();
    let chat_id = db_cfg.chat_id.trim().to_string();
    if token.is_empty() || chat_id.is_empty() {
        return None;
    }
    Some((token, chat_id))
}

pub async fn is_telegram_configured(env: &Env) -> bool {
    get_telegram_creds(env).await.is_some()
}

pub async fn handle_telegram_admin_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/admin/telegram/config" && method == Method::Get {
        let _admin = authenticate(req, env, false, true, true).await?;
        let env_pair = get_env_telegram_creds(env);
        let db_cfg = load_db_telegram_config(env).await;

        let (source, configured, token_val, chat_id, enabled) = if let Some((tok, cid)) = env_pair {
            ("secret", true, tok, cid, true)
        } else {
            let tok = db_cfg.bot_token.trim().to_string();
            let cid = db_cfg.chat_id.trim().to_string();
            let has_both = !tok.is_empty() && !cid.is_empty();
            let src = if has_both { "db" } else { "none" };
            (src, has_both && db_cfg.enabled, tok, cid, db_cfg.enabled)
        };

        return Ok(Some(json_response(
            &serde_json::json!({
                "configured": configured,
                "source": source,
                "hasBotToken": !token_val.is_empty(),
                "maskedToken": mask_secret(&token_val),
                "chatId": chat_id,
                "enabled": enabled,
            }),
            200,
        )?));
    }

    if pathname == "/api/admin/telegram/config" && method == Method::Put {
        let admin = authenticate(req, env, false, true, true).await?;
        let body: SaveTelegramConfigBody = read_json_body(req).await?;
        let db = env.d1("DB")?;
        let existing = load_db_telegram_config(env).await;

        let next_token = match body.bot_token {
            Some(ref s) if !s.trim().is_empty() => s.trim().to_string(),
            _ => existing.bot_token.trim().to_string(),
        };
        let next_chat_id = body
            .chat_id
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| existing.chat_id.trim().to_string());
        let next_enabled = body.enabled.unwrap_or(existing.enabled);

        if next_enabled && (next_token.is_empty() || next_chat_id.is_empty()) {
            return Err(AppError::BadRequest(
                "Vui lòng nhập đầy đủ Bot Token và Chat ID (hoặc giữ nguyên Token cũ nếu đã lưu)."
                    .to_string(),
            ));
        }

        if !next_token.is_empty() && !is_valid_telegram_bot_token(&next_token) {
            return Err(AppError::BadRequest(
                "Telegram Bot Token không đúng định dạng.".to_string(),
            ));
        }

        let enc_keys = get_app_enc_keys(env)?;
        let stored_token = if next_token.is_empty() {
            String::new()
        } else {
            encrypt_if_plaintext_with_aad(
                &next_token,
                &enc_keys.current,
                &enc_keys.kid,
                "app_config:telegram:bot_token",
            )?
        };
        let next_cfg = TelegramDbConfig {
            bot_token: stored_token,
            chat_id: next_chat_id.clone(),
            enabled: next_enabled,
        };
        let data_json = serde_json::to_string(&next_cfg)?;
        let now = now_ms();
        let updated_by = if !admin.email.is_empty() {
            admin.email.clone()
        } else {
            admin.uid.clone()
        };

        db.prepare(
            "INSERT INTO app_config (doc_id, data_json, updated_by, updated_at)
             VALUES ('telegram', ?, ?, ?)
             ON CONFLICT(doc_id) DO UPDATE SET data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
        )
        .bind(&[d1_str(&data_json), d1_str(&updated_by), d1_i64(now)])?
        .run()
        .await?;

        invalidate_telegram_config_cache();
        crate::storage::invalidate_quota_cache(None);

        let env_pair = get_env_telegram_creds(env);
        let source = if env_pair.is_some() {
            "secret"
        } else if !next_token.is_empty() && !next_chat_id.is_empty() {
            "db"
        } else {
            "none"
        };

        return Ok(Some(json_response(
            &serde_json::json!({
                "configured": next_enabled && !next_token.is_empty() && !next_chat_id.is_empty(),
                "source": source,
                "hasBotToken": !next_token.is_empty(),
                "maskedToken": mask_secret(&next_token),
                "chatId": next_chat_id,
                "enabled": next_enabled,
            }),
            200,
        )?));
    }

    if pathname == "/api/admin/telegram/test" && method == Method::Post {
        let _admin = authenticate(req, env, false, true, true).await?;
        let body: TestTelegramConfigBody = read_json_body(req).await.unwrap_or(TestTelegramConfigBody {
            bot_token: None,
            chat_id: None,
        });

        let saved_pair = get_telegram_creds(env).await;
        let db_cfg = load_db_telegram_config(env).await;

        let token = body
            .bot_token
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| saved_pair.as_ref().map(|(t, _)| t.clone()))
            .or_else(|| {
                let t = db_cfg.bot_token.trim().to_string();
                if t.is_empty() { None } else { Some(t) }
            })
            .ok_or_else(|| {
                AppError::BadRequest("Chưa có Telegram Bot Token để kiểm tra.".to_string())
            })?;
        if !is_valid_telegram_bot_token(&token) {
            return Err(AppError::BadRequest(
                "Telegram Bot Token không đúng định dạng.".to_string(),
            ));
        }

        let chat_id = body
            .chat_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| saved_pair.map(|(_, c)| c))
            .or_else(|| {
                let c = db_cfg.chat_id.trim().to_string();
                if c.is_empty() { None } else { Some(c) }
            })
            .ok_or_else(|| {
                AppError::BadRequest("Chưa có Telegram Chat ID (-100...) để kiểm tra.".to_string())
            })?;

        let me_url = format!("https://api.telegram.org/bot{token}/getMe");
        let mut me_res = Fetch::Url(url::Url::parse(&me_url)?).send().await?;
        let me_text = me_res.text().await.unwrap_or_default();
        let me_json: Value = serde_json::from_str(&me_text).unwrap_or(Value::Null);
        if me_json.get("ok").and_then(|v| v.as_bool()) != Some(true) {
            let desc = me_json
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("Bot Token không hợp lệ");
            return Err(AppError::BadRequest(format!("Telegram getMe lỗi: {desc}")));
        }

        let bot_username = me_json
            .pointer("/result/username")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let bot_name = me_json
            .pointer("/result/first_name")
            .and_then(|v| v.as_str())
            .unwrap_or("Bot")
            .to_string();

        let encoded_cid = url::form_urlencoded::byte_serialize(chat_id.as_bytes()).collect::<String>();
        let chat_url = format!("https://api.telegram.org/bot{token}/getChat?chat_id={encoded_cid}");
        let mut chat_res = Fetch::Url(url::Url::parse(&chat_url)?).send().await?;
        let chat_text = chat_res.text().await.unwrap_or_default();
        let chat_json: Value = serde_json::from_str(&chat_text).unwrap_or(Value::Null);
        if chat_json.get("ok").and_then(|v| v.as_bool()) != Some(true) {
            let desc = chat_json
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("Bot chưa vào được Channel/Group hoặc Chat ID sai");
            return Err(AppError::BadRequest(format!("Telegram getChat lỗi: {desc}")));
        }

        let chat_title = chat_json
            .pointer("/result/title")
            .or_else(|| chat_json.pointer("/result/username"))
            .and_then(|v| v.as_str())
            .unwrap_or(&chat_id)
            .to_string();
        let chat_type = chat_json
            .pointer("/result/type")
            .and_then(|v| v.as_str())
            .unwrap_or("channel")
            .to_string();

        return Ok(Some(json_response(
            &serde_json::json!({
                "ok": true,
                "botUsername": bot_username,
                "botName": bot_name,
                "chatTitle": chat_title,
                "chatType": chat_type,
            }),
            200,
        )?));
    }

    Ok(None)
}

pub fn should_use_telegram_fallback(file_size_bytes: i64, threshold_bytes: i64) -> bool {
    file_size_bytes > threshold_bytes.max(1)
}

pub fn parse_retry_after_from_429(status: u16, body: &str) -> Option<u64> {
    if status != 429 && !body.contains("retry_after") {
        return None;
    }
    serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.pointer("/parameters/retry_after").and_then(|n| n.as_u64()))
        .or(if status == 429 { Some(5) } else { None })
}

pub fn parse_send_document_result(body: &str) -> Result<(String, i64), AppError> {
    let json: Value = serde_json::from_str(body)
        .map_err(|_| AppError::Internal("Telegram API returned invalid JSON".to_string()))?;
    if json.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let desc = json
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("Telegram sendDocument failed");
        return Err(AppError::Internal(format!("Telegram error: {desc}")));
    }
    let message_id = json
        .pointer("/result/message_id")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| AppError::Internal("Telegram response missing message_id".to_string()))?;

    let file_id = json
        .pointer("/result/document/file_id")
        .or_else(|| json.pointer("/result/video/file_id"))
        .or_else(|| json.pointer("/result/audio/file_id"))
        .or_else(|| json.pointer("/result/voice/file_id"))
        .and_then(|v| v.as_str())
        .or_else(|| {
            json.pointer("/result/photo")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.last())
                .and_then(|item| item.get("file_id"))
                .and_then(|v| v.as_str())
        })
        .map(|s| s.to_string())
        .ok_or_else(|| AppError::Internal("Telegram response missing file_id".to_string()))?;

    Ok((file_id, message_id))
}

pub fn parse_get_file_path(body: &str) -> Result<String, AppError> {
    let json: Value = serde_json::from_str(body)
        .map_err(|_| AppError::Internal("Telegram getFile returned invalid JSON".to_string()))?;
    if json.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let desc = json
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("Telegram getFile failed");
        return Err(AppError::Internal(format!("Telegram getFile error: {desc}")));
    }
    json.pointer("/result/file_path")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Internal("Telegram getFile missing file_path".to_string()))
}

fn build_multipart_document_body(
    boundary: &str,
    chat_id: &str,
    file_name: &str,
    mime_type: &str,
    bytes: &[u8],
    caption: Option<&str>,
) -> Vec<u8> {
    let mut body = Vec::with_capacity(bytes.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"chat_id\"\r\n\r\n{chat_id}\r\n"
        )
        .as_bytes(),
    );
    if let Some(cap) = caption.filter(|c| !c.trim().is_empty()) {
        let clean_cap = cap.replace(['\r', '\n'], " ");
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"caption\"\r\n\r\n{clean_cap}\r\n"
            )
            .as_bytes(),
        );
    }
    let clean_name = file_name.replace(['"', '\r', '\n'], "_");
    let clean_mime = {
        let stripped = mime_type.trim().replace(['\r', '\n'], "");
        if stripped.is_empty() {
            "application/octet-stream".to_string()
        } else {
            stripped
        }
    };
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"document\"; filename=\"{clean_name}\"\r\nContent-Type: {clean_mime}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

pub async fn send_document_chunk(
    env: &Env,
    file_name: &str,
    mime_type: &str,
    bytes: &[u8],
    caption: Option<&str>,
) -> Result<(String, i64), AppError> {
    let (token, chat_id) = get_telegram_creds(env).await.ok_or_else(|| {
        AppError::BadRequest(
            "Telegram Bot chưa được cấu hình (thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID)."
                .to_string(),
        )
    })?;

    let boundary = format!("----ToolNoteTg{}", uuid::Uuid::new_v4().simple());
    let multipart =
        build_multipart_document_body(&boundary, &chat_id, file_name, mime_type, bytes, caption);

    let headers = Headers::new();
    headers.set(
        "Content-Type",
        &format!("multipart/form-data; boundary={boundary}"),
    )?;

    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_headers(headers);
    let js_bytes = js_sys::Uint8Array::from(multipart.as_slice());
    init.with_body(Some(js_bytes.into()));

    let url = format!("https://api.telegram.org/bot{token}/sendDocument");
    let req = Request::new_with_init(&url, &init)?;
    let mut res = Fetch::Request(req).send().await?;
    let status = res.status_code();
    let text = res.text().await.unwrap_or_default();

    if let Some(retry_after) = parse_retry_after_from_429(status, &text) {
        return Err(AppError::TooManyRequests(format!(
            "Telegram đang giới hạn tốc độ (429). Vui lòng thử lại sau {retry_after} giây."
        )));
    }
    if !(200..300).contains(&status) {
        let snippet: String = text.chars().take(240).collect();
        return Err(AppError::Internal(format!(
            "Telegram sendDocument HTTP {status}: {snippet}"
        )));
    }

    parse_send_document_result(&text)
}

pub async fn get_file_download_url(env: &Env, file_id: &str) -> Result<String, AppError> {
    let (token, _) = get_telegram_creds(env).await.ok_or_else(|| {
        AppError::BadRequest(
            "Telegram Bot chưa được cấu hình (thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID)."
                .to_string(),
        )
    })?;
    let encoded_id = url::form_urlencoded::byte_serialize(file_id.as_bytes()).collect::<String>();
    let url = format!("https://api.telegram.org/bot{token}/getFile?file_id={encoded_id}");
    let mut res = Fetch::Url(url::Url::parse(&url)?).send().await?;
    let status = res.status_code();
    let text = res.text().await.unwrap_or_default();

    if let Some(retry_after) = parse_retry_after_from_429(status, &text) {
        return Err(AppError::TooManyRequests(format!(
            "Telegram đang giới hạn tải (429). Vui lòng thử lại sau {retry_after} giây."
        )));
    }
    if !(200..300).contains(&status) {
        let snippet: String = text.chars().take(240).collect();
        return Err(AppError::Internal(format!(
            "Telegram getFile HTTP {status}: {snippet}"
        )));
    }
    let file_path = parse_get_file_path(&text)?;
    Ok(format!(
        "https://api.telegram.org/file/bot{token}/{file_path}"
    ))
}

pub async fn fetch_telegram_file_bytes(env: &Env, file_id: &str) -> Result<Vec<u8>, AppError> {
    let download_url = get_file_download_url(env, file_id).await?;
    let mut res = Fetch::Url(url::Url::parse(&download_url)?).send().await?;
    let status = res.status_code();
    if status == 429 {
        return Err(AppError::TooManyRequests(
            "Telegram đang giới hạn băng thông tải file (429). Thử lại sau vài giây.".to_string(),
        ));
    }
    if !(200..300).contains(&status) {
        return Err(AppError::Internal(format!(
            "Telegram file download failed with HTTP {status}"
        )));
    }
    Ok(res.bytes().await?)
}

pub async fn delete_message_best_effort(env: &Env, message_id: i64) {
    let Some((token, chat_id)) = get_telegram_creds(env).await else {
        return;
    };
    let headers = Headers::new();
    if headers.set("Content-Type", "application/json").is_err() {
        return;
    }
    let payload = serde_json::json!({
        "chat_id": chat_id,
        "message_id": message_id,
    })
    .to_string();
    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_headers(headers);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
    let url = format!("https://api.telegram.org/bot{token}/deleteMessage");
    if let Ok(req) = Request::new_with_init(&url, &init) {
        let _ = Fetch::Request(req).send().await;
    }
}

pub async fn archive_text_to_telegram(
    env: &Env,
    file_name: &str,
    text: &str,
) -> Result<Option<(String, i64)>, AppError> {
    if !is_telegram_configured(env).await {
        return Ok(None);
    }
    let res = send_document_chunk(
        env,
        file_name,
        "text/plain; charset=utf-8",
        text.as_bytes(),
        Some("AI Chat Trash Archive (Text-only)"),
    )
    .await?;
    Ok(Some(res))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_send_document_result_extracts_file_and_message_id() {
        let raw = r#"{"ok":true,"result":{"message_id":4281,"document":{"file_id":"BQACAgUAAyE","file_size":1024}}}"#;
        let (fid, mid) = parse_send_document_result(raw).expect("should parse");
        assert_eq!(fid, "BQACAgUAAyE");
        assert_eq!(mid, 4281);

        let video_raw = r#"{"ok":true,"result":{"message_id":99,"video":{"file_id":"BAACAg"}}}"#;
        let (vfid, vmid) = parse_send_document_result(video_raw).expect("should parse video");
        assert_eq!(vfid, "BAACAg");
        assert_eq!(vmid, 99);
    }

    #[test]
    fn parse_retry_after_from_429_detects_rate_limit() {
        let body = r#"{"ok":false,"error_code":429,"description":"Too Many Requests","parameters":{"retry_after":17}}"#;
        assert_eq!(parse_retry_after_from_429(429, body), Some(17));
        assert_eq!(parse_retry_after_from_429(200, r#"{"ok":true}"#), None);
    }

    #[test]
    fn should_use_telegram_fallback_respects_threshold() {
        let threshold = 5 * 1024 * 1024;
        assert!(!should_use_telegram_fallback(threshold, threshold));
        assert!(should_use_telegram_fallback(threshold + 1, threshold));
    }

    #[test]
    fn mask_secret_redacts_middle_cleanly() {
        assert_eq!(mask_secret(""), "");
        assert_eq!(mask_secret("short"), "•••••");
        assert_eq!(mask_secret("123456:ABCDEF_SECRET_9876"), "123456••••••9876");
    }
}
