use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{D1Database, Env, Fetch, Headers, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::domain::{
    compute_quota_status, generate_id, map_note_row, normalize_email, require_feature_permission,
    resolve_access_role, safe_json_parse, AccessRole, AppConfigRow, AuthUser, FeaturePermission,
    NoteRow, SkillRow, StorageFileRow, AI_DAILY_NEURONS_LIMIT, QUOTA_BLOCK_PERCENT,
    QUOTA_WARN_PERCENT,
};
use crate::error::AppError;
use crate::http::{d1_bool, d1_i64, d1_opt_i64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms, read_json_body};
use crate::notes::NOTE_LIST_COLUMNS;

pub const DEFAULT_CF_MODEL: &str = "@cf/meta/llama-3.1-8b-instruct-fast";
pub const VISION_CF_MODEL: &str = "@cf/google/gemma-3-12b-it";
const MAX_CHAT_IMAGES_PER_MSG: usize = 3;
const MAX_CHAT_IMAGE_BASE64_LEN: usize = 1_000_000;

const ALLOWED_FREE_CF_MODELS: &[&str] = &[
    "@cf/meta/llama-3.1-8b-instruct-fast",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "@cf/qwen/qwen2.5-coder-32b-instruct",
    "@cf/google/gemma-3-12b-it",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct EnabledChatModelDto {
    id: String,
    #[serde(default)]
    label: String,
    provider: String,
    #[serde(default = "default_true_flag")]
    free: bool,
    #[serde(default)]
    modalities: Vec<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiConfigData {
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
struct AvailableModelDto {
    id: String,
    label: String,
    provider: String,
    free: bool,
    modalities: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    context_window: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiQuotaStatusDto {
    day_key: String,
    used_neurons: i64,
    limit_neurons: i64,
    requests_today: i64,
    used_percent: f64,
    warn_percent: f64,
    block_percent: f64,
    status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiRankingEntryDto {
    rank: usize,
    id: String,
    name: String,
    provider: String,
    is_free: bool,
    modalities: Vec<&'static str>,
    context_window: &'static str,
    overall_score: u8,
    coding_score: u8,
    reasoning_score: u8,
    vision_score: u8,
    speed_label: &'static str,
    summary: &'static str,
}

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

pub fn classify_model_modalities(
    provider: &str,
    model_id: &str,
    raw_modalities: &[String],
) -> Vec<&'static str> {
    let lower = model_id.to_lowercase();
    let joined_raw = raw_modalities
        .iter()
        .map(|s| s.to_lowercase())
        .collect::<Vec<_>>()
        .join(",");

    let mut has_chat = true;
    let mut has_image = joined_raw.contains("image")
        || joined_raw.contains("vision")
        || lower.contains("vision")
        || lower.contains("-vl")
        || lower.contains("gemma-3")
        || lower.contains("pixtral")
        || lower.contains("gemini")
        || lower.contains("llama-3.2-11b")
        || lower.contains("llama-3.2-90b")
        || lower.contains("llama-4")
        || lower.contains("gpt-4o")
        || lower.contains("gpt-4.1")
        || lower.contains("claude-3")
        || lower.contains("neva")
        || lower.contains("internvl")
        || lower.contains("phi-4-multimodal");

    let mut has_video = joined_raw.contains("video")
        || lower.contains("video")
        || (provider == "gemini"
            && (lower.contains("gemini-1.5")
                || lower.contains("gemini-2.")
                || lower.contains("gemini-2.5")
                || lower.contains("gemini-flash")
                || lower.contains("gemini-pro")));

    let mut has_audio = joined_raw.contains("audio")
        || joined_raw.contains("speech")
        || lower.contains("whisper")
        || lower.contains("audio")
        || lower.contains("voxtral")
        || (provider == "gemini"
            && (lower.contains("gemini-1.5")
                || lower.contains("gemini-2.")
                || lower.contains("gemini-2.5")
                || lower.contains("gemini-flash")
                || lower.contains("gemini-pro")));

    if lower.contains("whisper") && !lower.contains("chat") {
        has_chat = false;
        has_audio = true;
        has_image = false;
        has_video = false;
    }

    let mut out = Vec::with_capacity(4);
    if has_chat {
        out.push("chat");
    }
    if has_image {
        out.push("image");
    }
    if has_video {
        out.push("video");
    }
    if has_audio {
        out.push("audio");
    }
    if out.is_empty() {
        out.push("chat");
    }
    out
}

pub fn is_model_free(provider: &str, model_id: &str, price_hint: Option<f64>) -> bool {
    let lower = model_id.to_lowercase();
    if let Some(p) = price_hint {
        if p > 0.0 {
            return false;
        }
        if p == 0.0 {
            return true;
        }
    }
    match provider {
        "cloudflare" | "groq" | "cerebras" | "mistral" | "nvidia" => true,
        "gemini" => !(lower.contains("imagen") || lower.contains("veo") || lower.contains("ultra")),
        "openrouter" => lower.ends_with(":free") || lower.contains(":free"),
        _ => false,
    }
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
struct ChatImageInput {
    #[serde(default)]
    mime_type: String,
    #[serde(default)]
    data_base64: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatTurnInput {
    #[serde(default)]
    role: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    images: Vec<ChatImageInput>,
}

fn validate_chat_images(images: &[ChatImageInput]) -> Result<Vec<(String, String)>, AppError> {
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

fn resolve_effective_chat_model(requested: Option<&str>, has_images: bool) -> Option<String> {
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceItemRef {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub reason: String,
    pub folder_id: Option<String>,
    pub updated_at: i64,
    #[serde(skip)]
    score: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedAiSearchOutput {
    pub answer: String,
    pub matches: Vec<(String, String, String)>, // (kind, id, reason)
}

fn curated_models() -> Vec<AvailableModelDto> {
    vec![
        AvailableModelDto {
            id: "@cf/meta/llama-3.1-8b-instruct-fast".to_string(),
            label: "Llama 3.1 8B Instruct Fast".to_string(),
            provider: "cloudflare".to_string(),
            free: true,
            modalities: vec!["chat"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast".to_string(),
            label: "Llama 3.3 70B Instruct FP8 Fast".to_string(),
            provider: "cloudflare".to_string(),
            free: true,
            modalities: vec!["chat"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "@cf/qwen/qwen2.5-coder-32b-instruct".to_string(),
            label: "Qwen 2.5 Coder 32B Instruct".to_string(),
            provider: "cloudflare".to_string(),
            free: true,
            modalities: vec!["chat"],
            context_window: Some(32_768),
        },
        AvailableModelDto {
            id: "@cf/google/gemma-3-12b-it".to_string(),
            label: "Gemma 3 12B IT (Vision)".to_string(),
            provider: "cloudflare".to_string(),
            free: true,
            modalities: vec!["chat", "image"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "gemini-2.5-flash".to_string(),
            label: "Gemini 2.5 Flash".to_string(),
            provider: "gemini".to_string(),
            free: true,
            modalities: vec!["chat", "image", "video", "audio"],
            context_window: Some(1_048_576),
        },
        AvailableModelDto {
            id: "llama-3.3-70b-versatile".to_string(),
            label: "Llama 3.3 70B Versatile".to_string(),
            provider: "groq".to_string(),
            free: true,
            modalities: vec!["chat"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "llama3.1-8b".to_string(),
            label: "Cerebras Llama 3.1 8B".to_string(),
            provider: "cerebras".to_string(),
            free: true,
            modalities: vec!["chat"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "mistral-small-latest".to_string(),
            label: "Mistral Small Latest".to_string(),
            provider: "mistral".to_string(),
            free: true,
            modalities: vec!["chat", "image"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "deepseek-ai/deepseek-r1".to_string(),
            label: "NVIDIA NIM DeepSeek R1".to_string(),
            provider: "nvidia".to_string(),
            free: true,
            modalities: vec!["chat"],
            context_window: Some(128_000),
        },
        AvailableModelDto {
            id: "openrouter/auto".to_string(),
            label: "OpenRouter Auto".to_string(),
            provider: "openrouter".to_string(),
            free: false,
            modalities: vec!["chat"],
            context_window: Some(128_000),
        },
    ]
}

fn ranked_models_catalog() -> Vec<AiRankingEntryDto> {
    vec![
        AiRankingEntryDto {
            rank: 1,
            id: "gemini-2.5-pro".to_string(),
            name: "Gemini 2.5 Pro (AI Studio)".to_string(),
            provider: "gemini".to_string(),
            is_free: true,
            modalities: vec!["chat", "image", "video", "audio"],
            context_window: "1M",
            overall_score: 96,
            coding_score: 96,
            reasoning_score: 97,
            vision_score: 95,
            speed_label: "Nhanh",
            summary: "Đa phương thức mạnh nhất (Chat + Ảnh + Video + Audio), suy luận & lập trình top đầu, có gói Free AI Studio.",
        },
        AiRankingEntryDto {
            rank: 2,
            id: "gemini-2.5-flash".to_string(),
            name: "Gemini 2.5 Flash".to_string(),
            provider: "gemini".to_string(),
            is_free: true,
            modalities: vec!["chat", "image", "video", "audio"],
            context_window: "1M",
            overall_score: 93,
            coding_score: 91,
            reasoning_score: 92,
            vision_score: 93,
            speed_label: "Rất nhanh",
            summary: "Tốc độ cao, hiểu video/audio/ảnh trực tiếp, context 1M token, free RPM ổn định.",
        },
        AiRankingEntryDto {
            rank: 3,
            id: "deepseek/deepseek-r1:free".to_string(),
            name: "DeepSeek R1 (OpenRouter / NIM)".to_string(),
            provider: "openrouter".to_string(),
            is_free: true,
            modalities: vec!["chat"],
            context_window: "128K",
            overall_score: 92,
            coding_score: 94,
            reasoning_score: 96,
            vision_score: 0,
            speed_label: "Trung bình",
            summary: "Suy luận logic & thuật toán xuất sắc ngang nhóm flagship, có bản :free trên OpenRouter & NVIDIA NIM.",
        },
        AiRankingEntryDto {
            rank: 4,
            id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast".to_string(),
            name: "Llama 3.3 70B FP8 (Cloudflare Built-in)".to_string(),
            provider: "cloudflare".to_string(),
            is_free: true,
            modalities: vec!["chat"],
            context_window: "128K",
            overall_score: 89,
            coding_score: 88,
            reasoning_score: 89,
            vision_score: 0,
            speed_label: "Rất nhanh",
            summary: "Chạy sẵn 0đ trên Cloudflare Workers AI không cần API key ngoài.",
        },
        AiRankingEntryDto {
            rank: 5,
            id: "@cf/qwen/qwen2.5-coder-32b-instruct".to_string(),
            name: "Qwen 2.5 Coder 32B (Cloudflare Built-in)".to_string(),
            provider: "cloudflare".to_string(),
            is_free: true,
            modalities: vec!["chat"],
            context_window: "32K",
            overall_score: 88,
            coding_score: 93,
            reasoning_score: 86,
            vision_score: 0,
            speed_label: "Nhanh",
            summary: "Chuyên lập trình TypeScript/Rust/SQL tích hợp sẵn trên Cloudflare Workers AI.",
        },
        AiRankingEntryDto {
            rank: 6,
            id: "qwen-2.5-32b".to_string(),
            name: "Qwen 2.5 / Llama 3.3 70B (Cerebras)".to_string(),
            provider: "cerebras".to_string(),
            is_free: true,
            modalities: vec!["chat"],
            context_window: "128K",
            overall_score: 88,
            coding_score: 89,
            reasoning_score: 88,
            vision_score: 0,
            speed_label: "Siêu tốc (~2000 tok/s)",
            summary: "Tốc độ sinh code & phản hồi nhanh nhất hiện nay với gói 1M token/ngày miễn phí.",
        },
        AiRankingEntryDto {
            rank: 7,
            id: "llama-3.3-70b-versatile".to_string(),
            name: "Llama 3.3 70B Versatile (Groq)".to_string(),
            provider: "groq".to_string(),
            is_free: true,
            modalities: vec!["chat"],
            context_window: "128K",
            overall_score: 87,
            coding_score: 86,
            reasoning_score: 87,
            vision_score: 0,
            speed_label: "Siêu tốc",
            summary: "Độ trễ cực thấp trên Groq LPU, phù hợp chat realtime và refactor nhanh.",
        },
        AiRankingEntryDto {
            rank: 8,
            id: "@cf/google/gemma-3-12b-it".to_string(),
            name: "Gemma 3 12B IT Vision (Cloudflare Built-in)".to_string(),
            provider: "cloudflare".to_string(),
            is_free: true,
            modalities: vec!["chat", "image"],
            context_window: "128K",
            overall_score: 85,
            coding_score: 81,
            reasoning_score: 83,
            vision_score: 88,
            speed_label: "Nhanh",
            summary: "Hỗ trợ phân tích ảnh dán (Vision) miễn phí mặc định không cần key ngoài.",
        },
        AiRankingEntryDto {
            rank: 9,
            id: "mistral-small-latest".to_string(),
            name: "Mistral Small 3.1 / Pixtral (Mistral)".to_string(),
            provider: "mistral".to_string(),
            is_free: true,
            modalities: vec!["chat", "image"],
            context_window: "128K",
            overall_score: 86,
            coding_score: 86,
            reasoning_score: 85,
            vision_score: 87,
            speed_label: "Nhanh",
            summary: "Gói Experiment miễn phí của Mistral AI, hỗ trợ tốt tiếng Việt và đọc ảnh.",
        },
        AiRankingEntryDto {
            rank: 10,
            id: "whisper-large-v3-turbo".to_string(),
            name: "Whisper Large v3 Turbo (Groq Audio)".to_string(),
            provider: "groq".to_string(),
            is_free: true,
            modalities: vec!["audio"],
            context_window: "Audio",
            overall_score: 84,
            coding_score: 0,
            reasoning_score: 0,
            vision_score: 0,
            speed_label: "Siêu tốc",
            summary: "Nhận dạng giọng nói đa ngôn ngữ (bao gồm tiếng Việt) miễn phí trên Groq.",
        },
        AiRankingEntryDto {
            rank: 11,
            id: "anthropic/claude-sonnet-4".to_string(),
            name: "Claude Sonnet 4 (OpenRouter Paid)".to_string(),
            provider: "openrouter".to_string(),
            is_free: false,
            modalities: vec!["chat", "image"],
            context_window: "200K",
            overall_score: 97,
            coding_score: 98,
            reasoning_score: 96,
            vision_score: 94,
            speed_label: "Nhanh",
            summary: "Top đầu viết code kiến trúc lớn & sửa lỗi đa tệp (yêu cầu nạp credit OpenRouter).",
        },
        AiRankingEntryDto {
            rank: 12,
            id: "openai/gpt-4o".to_string(),
            name: "GPT-4o (OpenRouter Paid)".to_string(),
            provider: "openrouter".to_string(),
            is_free: false,
            modalities: vec!["chat", "image", "audio"],
            context_window: "128K",
            overall_score: 94,
            coding_score: 93,
            reasoning_score: 93,
            vision_score: 95,
            speed_label: "Nhanh",
            summary: "Đa phương thức ổn định trên OpenRouter (trả phí theo token).",
        },
    ]
}

fn sanitize_enabled_models(items: Vec<EnabledChatModelDto>) -> Vec<EnabledChatModelDto> {
    let mut out: Vec<EnabledChatModelDto> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let id = item.id.trim().to_string();
        if id.is_empty() {
            continue;
        }
        let provider = normalize_provider_name(&item.provider);
        let key = format!("{provider}::{id}");
        if !seen.insert(key) {
            continue;
        }
        let label = if item.label.trim().is_empty() {
            id.clone()
        } else {
            item.label.trim().to_string()
        };
        let modalities = if item.modalities.is_empty() {
            classify_model_modalities(&provider, &id, &[])
                .into_iter()
                .map(|m| m.to_string())
                .collect()
        } else {
            item.modalities
                .into_iter()
                .map(|m| m.trim().to_lowercase())
                .filter(|m| !m.is_empty())
                .collect()
        };
        out.push(EnabledChatModelDto {
            id,
            label,
            provider,
            free: item.free,
            modalities,
        });
    }
    out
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
    let api_key = cfg
        .api_key
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let mut provider_keys = HashMap::new();
    for (k, v) in cfg.provider_keys {
        let trimmed = v.trim().to_string();
        if !trimmed.is_empty() {
            provider_keys.insert(normalize_provider_name(&k), trimmed);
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

async fn run_gemini_native(
    api_key: &str,
    model: &str,
    messages: &[Value],
    max_tokens: u32,
) -> Result<String, AppError> {
    let clean_model = model.trim().strip_prefix("models/").unwrap_or(model.trim());
    if clean_model.is_empty() {
        return Err(AppError::BadRequest("Chưa chọn model Google Gemini hợp lệ.".to_string()));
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

async fn run_workers_ai(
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

    let cf_model = if ALLOWED_FREE_CF_MODELS.contains(&model) || model.starts_with("@cf/") {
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

async fn run_openai_compatible(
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

pub(crate) async fn run_configured_ai(
    env: &Env,
    req_provider: Option<&str>,
    req_model: Option<&str>,
    messages: &[Value],
    max_tokens: u32,
) -> Result<(String, String, String), AppError> {
    let clean_req_model = req_model
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let cfg = load_ai_config(env).await?;

    let requested_provider = req_provider
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_provider_name);

    // Explicit Cloudflare provider or @cf/ model always uses Workers AI binding
    if requested_provider.as_deref() == Some("cloudflare")
        || (requested_provider.is_none()
            && clean_req_model
                .map(|m| ALLOWED_FREE_CF_MODELS.contains(&m) || m.starts_with("@cf/"))
                .unwrap_or(false))
    {
        let chosen = clean_req_model.unwrap_or(&cfg.model);
        let (text, used_model) = run_workers_ai(env, chosen, messages, max_tokens).await?;
        return Ok((text, "cloudflare".to_string(), used_model));
    }

    let provider = requested_provider.unwrap_or_else(|| cfg.provider.clone());
    let chosen_model = clean_req_model.unwrap_or(&cfg.model);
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

pub fn strip_html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut last_space = true;
    for ch in html.chars() {
        match ch {
            '<' => {
                in_tag = true;
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            '>' => {
                in_tag = false;
            }
            _ if !in_tag => {
                if ch.is_whitespace() {
                    if !last_space {
                        out.push(' ');
                        last_space = true;
                    }
                } else {
                    out.push(ch);
                    last_space = false;
                }
            }
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .trim()
        .to_string()
}

fn char_snippet(text: &str, max_chars: usize) -> String {
    let mut iter = text.chars();
    let collected: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

fn tokenize_query(query: &str) -> Vec<String> {
    query
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.chars().count() >= 2)
        .map(|s| s.to_string())
        .collect()
}

fn score_text(haystack: &str, query_lower: &str, tokens: &[String]) -> usize {
    if haystack.is_empty() {
        return 0;
    }
    let lower = haystack.to_lowercase();
    let mut score = 0;
    if !query_lower.is_empty() && lower.contains(query_lower) {
        score += 10;
    }
    for tok in tokens {
        if lower.contains(tok.as_str()) {
            score += 3;
        }
    }
    score
}

async fn collect_workspace_candidates(
    db: &D1Database,
    user: &AuthUser,
    query: &str,
    include_skills_and_files: bool,
    folder_id: Option<&str>,
    limit: usize,
) -> Result<Vec<WorkspaceItemRef>, AppError> {
    let query_lower = query.trim().to_lowercase();
    let tokens = tokenize_query(query);
    let email_like = format!("%{}%", normalize_email(Some(&user.email)));

    let note_sql = format!(
        "SELECT {NOTE_LIST_COLUMNS} FROM notes WHERE is_deleted = 0 AND (user_id = ? OR LOWER(shared_with_json) LIKE ?) ORDER BY updated_at DESC LIMIT 120"
    );
    let note_rows = db
        .prepare(note_sql)
        .bind(&[d1_str(&user.uid), d1_str(&email_like)])?
        .all()
        .await?
        .results::<NoteRow>()?;

    let mut candidates: Vec<WorkspaceItemRef> = Vec::new();
    for row in note_rows {
        let dto = map_note_row(row);
        if resolve_access_role(
            &dto.user_id,
            &dto.shared_with,
            &dto.shared_permissions,
            Some(&user.uid),
            Some(&user.email),
        ) == AccessRole::None
        {
            continue;
        }
        if let Some(fid) = folder_id {
            if dto.folder_id.as_deref() != Some(fid) {
                continue;
            }
        }
        let plain = strip_html_to_text(&dto.content);
        let tags_joined = dto.tags.join(" ");
        let score = score_text(&dto.title, &query_lower, &tokens) * 3
            + score_text(&tags_joined, &query_lower, &tokens) * 2
            + score_text(&plain, &query_lower, &tokens);
        let snippet = char_snippet(&plain, 220);
        candidates.push(WorkspaceItemRef {
            kind: "note".to_string(),
            id: dto.id,
            title: if dto.title.trim().is_empty() {
                "Untitled Note".to_string()
            } else {
                dto.title
            },
            snippet,
            reason: String::new(),
            folder_id: dto.folder_id,
            updated_at: dto.updated_at.unwrap_or(0),
            score,
        });
    }

    if include_skills_and_files {
        if let Ok(skill_res) = db
            .prepare("SELECT * FROM skills ORDER BY updated_at DESC LIMIT 80")
            .all()
            .await
        {
            if let Ok(skill_rows) = skill_res.results::<SkillRow>() {
                for s in skill_rows {
                    let desc = s.description.unwrap_or_default();
                    let cat = s.category.unwrap_or_default();
                    let score = score_text(&s.name, &query_lower, &tokens) * 3
                        + score_text(&s.slug, &query_lower, &tokens) * 2
                        + score_text(&cat, &query_lower, &tokens) * 2
                        + score_text(&desc, &query_lower, &tokens);
                    candidates.push(WorkspaceItemRef {
                        kind: "skill".to_string(),
                        id: s.id,
                        title: format!("{} ({})", s.name, cat),
                        snippet: char_snippet(&desc, 180),
                        reason: String::new(),
                        folder_id: None,
                        updated_at: s.updated_at.unwrap_or(0),
                        score,
                    });
                }
            }
        }

        if let Ok(file_res) = db
            .prepare(
                "SELECT * FROM storage_files WHERE user_id = ? AND COALESCE(is_deleted, 0) = 0 ORDER BY updated_at DESC LIMIT 80",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await
        {
            if let Ok(file_rows) = file_res.results::<StorageFileRow>() {
                for f in file_rows {
                    let score = score_text(&f.file_name, &query_lower, &tokens) * 3
                        + score_text(&f.mime_type, &query_lower, &tokens);
                    let size_kb = (f.size_bytes.unwrap_or(0) as f64 / 1024.0).round() as i64;
                    candidates.push(WorkspaceItemRef {
                        kind: "file".to_string(),
                        id: f.id,
                        title: f.file_name,
                        snippet: format!("{} · {} KB", f.mime_type, size_kb.max(1)),
                        reason: String::new(),
                        folder_id: f.folder_id,
                        updated_at: f.updated_at.unwrap_or(0),
                        score,
                    });
                }
            }
        }
    }

    candidates.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    candidates.truncate(limit);
    Ok(candidates)
}

pub fn parse_ai_search_json(raw: &str) -> ParsedAiSearchOutput {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```JSON"))
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed)
        .trim();
    let stripped = stripped.strip_suffix("```").unwrap_or(stripped).trim();

    let json_slice = if let (Some(start), Some(end)) = (stripped.find('{'), stripped.rfind('}')) {
        if end >= start {
            &stripped[start..=end]
        } else {
            stripped
        }
    } else {
        stripped
    };

    if let Ok(val) = serde_json::from_str::<Value>(json_slice) {
        let answer = val
            .get("answer")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let mut matches = Vec::new();
        if let Some(arr) = val.get("matches").and_then(|v| v.as_array()) {
            for item in arr {
                let id = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                if id.is_empty() {
                    continue;
                }
                let kind = item
                    .get("kind")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("note")
                    .to_string();
                let reason = item
                    .get("reason")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("")
                    .to_string();
                matches.push((kind, id.to_string(), reason));
            }
        }
        return ParsedAiSearchOutput {
            answer: if answer.is_empty() {
                trimmed.to_string()
            } else {
                answer
            },
            matches,
        };
    }

    ParsedAiSearchOutput {
        answer: trimmed.to_string(),
        matches: Vec::new(),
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

async fn fetch_live_provider_models(
    provider: &str,
    api_key: &str,
) -> Result<Vec<AvailableModelDto>, AppError> {
    if provider == "cloudflare" {
        return Ok(curated_models()
            .into_iter()
            .filter(|m| m.provider == "cloudflare")
            .collect());
    }
    if api_key.trim().is_empty() {
        return Err(AppError::BadRequest(format!(
            "Vui lòng nhập API key cho '{provider}' để tải danh sách model."
        )));
    }

    if provider == "gemini" {
        let encoded_key = url::form_urlencoded::byte_serialize(api_key.trim().as_bytes()).collect::<String>();
        let url = format!("https://generativelanguage.googleapis.com/v1beta/models?key={encoded_key}&pageSize=100");
        let mut res = Fetch::Url(url::Url::parse(&url)?).send().await?;
        let status = res.status_code();
        let text = res.text().await.unwrap_or_default();
        if !(200..300).contains(&status) {
            let snippet: String = text.chars().take(240).collect();
            return Err(AppError::BadRequest(format!(
                "Gemini API HTTP {status}: {snippet}"
            )));
        }
        let json: Value = serde_json::from_str(&text)
            .map_err(|_| AppError::Internal("Invalid JSON from Gemini models endpoint".to_string()))?;
        let mut models = Vec::new();
        if let Some(arr) = json.get("models").and_then(|v| v.as_array()) {
            for item in arr {
                let raw_name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let id = raw_name.strip_prefix("models/").unwrap_or(raw_name).trim();
                if id.is_empty() {
                    continue;
                }
                let supports_gen = item
                    .get("supportedGenerationMethods")
                    .and_then(|v| v.as_array())
                    .map(|methods| {
                        methods
                            .iter()
                            .any(|m| m.as_str() == Some("generateContent"))
                    })
                    .unwrap_or(true);
                if !supports_gen {
                    continue;
                }
                let label = item
                    .get("displayName")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(id)
                    .to_string();
                let ctx = item.get("inputTokenLimit").and_then(|v| v.as_u64());
                let modalities = classify_model_modalities("gemini", id, &[]);
                let free = is_model_free("gemini", id, None);
                models.push(AvailableModelDto {
                    id: id.to_string(),
                    label,
                    provider: "gemini".to_string(),
                    free,
                    modalities,
                    context_window: ctx,
                });
            }
        }
        return Ok(models);
    }

    let endpoint = match provider {
        "groq" => "https://api.groq.com/openai/v1/models",
        "openrouter" => "https://openrouter.ai/api/v1/models",
        "cerebras" => "https://api.cerebras.ai/v1/models",
        "mistral" => "https://api.mistral.ai/v1/models",
        "nvidia" => "https://integrate.api.nvidia.com/v1/models",
        _ => return Err(AppError::BadRequest(format!("Unsupported provider: {provider}"))),
    };

    let headers = Headers::new();
    headers.set("Authorization", &format!("Bearer {}", api_key.trim()))?;
    headers.set("User-Agent", "tool-note-cloudflare-worker")?;
    let mut init = RequestInit::new();
    init.with_method(Method::Get);
    init.with_headers(headers);
    let req = Request::new_with_init(endpoint, &init)?;
    let mut res = Fetch::Request(req).send().await?;
    let status = res.status_code();
    let text = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        let snippet: String = text.chars().take(240).collect();
        return Err(AppError::BadRequest(format!(
            "Provider '{provider}' /models HTTP {status}: {snippet}"
        )));
    }
    let json: Value = serde_json::from_str(&text)
        .map_err(|_| AppError::Internal(format!("Invalid JSON from '{provider}' /models")))?;
    let mut models = Vec::new();
    if let Some(arr) = json.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            if id.is_empty() {
                continue;
            }
            let label = item
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(id)
                .to_string();

            let mut raw_mods: Vec<String> = Vec::new();
            if let Some(mods) = item.pointer("/architecture/input_modalities").and_then(|v| v.as_array()) {
                for m in mods {
                    if let Some(s) = m.as_str() {
                        raw_mods.push(s.to_string());
                    }
                }
            }
            if let Some(caps) = item.get("capabilities").and_then(|v| v.as_object()) {
                if caps.get("vision").and_then(|v| v.as_bool()) == Some(true) {
                    raw_mods.push("image".to_string());
                }
                if caps.get("audio").and_then(|v| v.as_bool()) == Some(true) {
                    raw_mods.push("audio".to_string());
                }
                if caps.get("video").and_then(|v| v.as_bool()) == Some(true) {
                    raw_mods.push("video".to_string());
                }
            }

            let price_hint = item
                .pointer("/pricing/prompt")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<f64>().ok())
                .or_else(|| item.pointer("/pricing/prompt").and_then(|v| v.as_f64()));

            let ctx = item
                .get("context_length")
                .or_else(|| item.get("context_window"))
                .or_else(|| item.get("max_context_length"))
                .and_then(|v| v.as_u64());

            let modalities = classify_model_modalities(provider, id, &raw_mods);
            let free = is_model_free(provider, id, price_hint);
            models.push(AvailableModelDto {
                id: id.to_string(),
                label,
                provider: provider.to_string(),
                free,
                modalities,
                context_window: ctx,
            });
        }
    }
    models.sort_by(|a, b| b.free.cmp(&a.free).then_with(|| a.id.cmp(&b.id)));
    Ok(models)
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
                    .prepare("SELECT * FROM ai_chat_messages WHERE session_id = ? ORDER BY created_at ASC")
                    .bind(&[d1_str(&session_id)])?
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
                     ON CONFLICT(id) DO UPDATE SET model = excluded.model, updated_at = excluded.updated_at",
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
            run_configured_ai(env, None, body.model.as_deref(), &messages, 900).await?;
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
}
