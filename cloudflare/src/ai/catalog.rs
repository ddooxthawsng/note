use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{Fetch, Headers, Method, Request, RequestInit};

use crate::error::AppError;
use super::providers::{
    format_provider_http_error, normalize_provider_name, DEFAULT_CF_MODEL, VISION_CF_MODEL,
};
use super::default_true_flag;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct EnabledChatModelDto {
    pub(super) id: String,
    #[serde(default)]
    pub(super) label: String,
    pub(super) provider: String,
    #[serde(default = "default_true_flag")]
    pub(super) free: bool,
    #[serde(default)]
    pub(super) modalities: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AvailableModelDto {
    pub(super) id: String,
    pub(super) label: String,
    pub(super) provider: String,
    pub(super) free: bool,
    pub(super) modalities: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) context_window: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AiRankingEntryDto {
    pub(super) rank: usize,
    pub(super) id: String,
    pub(super) name: String,
    pub(super) provider: String,
    pub(super) is_free: bool,
    pub(super) modalities: Vec<&'static str>,
    pub(super) context_window: &'static str,
    pub(super) overall_score: u8,
    pub(super) coding_score: u8,
    pub(super) reasoning_score: u8,
    pub(super) vision_score: u8,
    pub(super) speed_label: &'static str,
    pub(super) summary: &'static str,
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


pub(super) fn curated_models() -> Vec<AvailableModelDto> {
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

pub(super) fn ranked_models_catalog() -> Vec<AiRankingEntryDto> {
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

pub(super) fn sanitize_enabled_models(items: Vec<EnabledChatModelDto>) -> Vec<EnabledChatModelDto> {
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


pub(super) async fn fetch_live_provider_models(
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

