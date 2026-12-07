use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::HashSet;
use wasm_bindgen::prelude::*;

pub mod chat;
pub mod compress;
pub mod history;
pub mod markdown_convert;
pub mod office_preview;
pub mod skills;

pub const MAX_TELEGRAM_PART_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TelegramPart {
    pub index: u32,
    #[serde(rename = "fileId")]
    pub file_id: String,
    #[serde(rename = "uniqueId", skip_serializing_if = "Option::is_none")]
    pub unique_id: Option<String>,
    #[serde(rename = "fileName")]
    pub file_name: String,
    pub size: u64,
    #[serde(rename = "messageId", skip_serializing_if = "Option::is_none")]
    pub message_id: Option<i64>,
    #[serde(rename = "chatId", skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TelegramManifest {
    pub version: u32,
    pub tool: String,
    #[serde(rename = "fileName")]
    pub file_name: String,
    #[serde(rename = "mimeType")]
    pub mime_type: String,
    pub size: u64,
    #[serde(rename = "partSize")]
    pub part_size: u64,
    #[serde(rename = "createdAt")]
    pub created_at: String,
    pub parts: Vec<TelegramPart>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TelegramPartRange {
    pub index: u32,
    pub start: u64,
    pub end: u64,
}

#[wasm_bindgen]
pub fn format_bytes(bytes: f64) -> String {
    if bytes < 1024.0 {
        format!("{} B", bytes as i64)
    } else if bytes < 1024.0 * 1024.0 {
        format!("{:.1} KB", bytes / 1024.0)
    } else if bytes < 1024.0 * 1024.0 * 1024.0 {
        format!("{:.1} MB", bytes / (1024.0 * 1024.0))
    } else {
        format!("{:.2} GB", bytes / (1024.0 * 1024.0 * 1024.0))
    }
}

#[wasm_bindgen]
pub fn part_count(size: f64, part_size: Option<f64>) -> u32 {
    let ps = part_size.unwrap_or(MAX_TELEGRAM_PART_BYTES as f64);
    if size <= 0.0 || ps <= 0.0 {
        return 1;
    }
    ((size / ps).ceil() as u32).max(1)
}

pub fn plan_telegram_parts_native(size: u64, part_size: u64) -> Vec<TelegramPartRange> {
    let ps = if part_size == 0 { MAX_TELEGRAM_PART_BYTES } else { part_size };
    let count = part_count(size as f64, Some(ps as f64));
    (0..count)
        .map(|index| {
            let start = (index as u64) * ps;
            let end = size.min(start + ps);
            TelegramPartRange { index, start, end }
        })
        .collect()
}

#[wasm_bindgen]
pub fn plan_telegram_parts_json(size: f64, part_size: Option<f64>) -> String {
    let ps = part_size.unwrap_or(MAX_TELEGRAM_PART_BYTES as f64) as u64;
    let ranges = plan_telegram_parts_native(size.max(0.0) as u64, ps);
    serde_json::to_string(&ranges).unwrap_or_else(|_| "[]".to_string())
}

#[wasm_bindgen]
pub fn infer_mime_type(file_name: &str, provided: &str) -> String {
    if !provided.trim().is_empty() {
        return provided.to_string();
    }
    let ext = file_name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "jpeg" | "jpg" => "image/jpeg",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
    .to_string()
}

pub fn parse_manifest_native(raw: &str) -> Result<TelegramManifest, String> {
    let manifest: TelegramManifest =
        serde_json::from_str(raw).map_err(|_| "Invalid Telegram manifest.".to_string())?;

    if manifest.version != 1
        || manifest.tool != "telegram-drive"
        || manifest.size == 0
        || manifest.part_size == 0
        || manifest.part_size > MAX_TELEGRAM_PART_BYTES
        || manifest.parts.is_empty()
    {
        return Err("Invalid Telegram manifest.".to_string());
    }

    let mut total_size: u64 = 0;
    for (idx, part) in manifest.parts.iter().enumerate() {
        if part.index != idx as u32
            || part.file_id.is_empty()
            || part.size == 0
            || part.size > manifest.part_size
        {
            return Err("Invalid Telegram manifest.".to_string());
        }
        total_size = total_size
            .checked_add(part.size)
            .ok_or_else(|| "Invalid Telegram manifest.".to_string())?;
    }

    if total_size != manifest.size {
        return Err("Invalid Telegram manifest.".to_string());
    }

    Ok(manifest)
}

#[wasm_bindgen]
pub fn validate_manifest_json(raw: &str) -> Result<String, JsValue> {
    let manifest = parse_manifest_native(raw).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&manifest).map_err(|e| JsValue::from_str(&e.to_string()))
}

fn is_js_whitespace(ch: char) -> bool {
    ch != '\u{0085}' && (ch.is_whitespace() || ch == '\u{FEFF}')
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_whitespace)
}

fn parse_json_array<T: for<'de> Deserialize<'de>>(raw: &str) -> Vec<T> {
    if js_trim(raw).is_empty() {
        return Vec::new();
    }
    serde_json::from_str::<Vec<T>>(raw).unwrap_or_default()
}

fn parse_json_map(raw: &str) -> Map<String, Value> {
    if js_trim(raw).is_empty() {
        return Map::new();
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

fn lookup_permission(perms: &Map<String, Value>, target_email: &str) -> &'static str {
    if let Some(val) = perms.get(target_email).and_then(Value::as_str) {
        if val == "edit" {
            return "edit";
        }
        if val == "view" {
            return "view";
        }
    }
    for (k, v) in perms {
        if js_trim(k).to_lowercase() == target_email {
            return if v.as_str() == Some("edit") {
                "edit"
            } else {
                "view"
            };
        }
    }
    "view"
}

fn compare_utf16(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn compare_text(a: &str, b: &str) -> Ordering {
    let al = a.to_lowercase();
    let bl = b.to_lowercase();
    match compare_utf16(&al, &bl) {
        Ordering::Equal => compare_utf16(a, b),
        ord => ord,
    }
}

#[wasm_bindgen]
pub fn normalize_email(email: &str) -> String {
    js_trim(email).to_lowercase()
}

#[wasm_bindgen]
pub fn resolve_access_role(
    owner_id: &str,
    shared_with_json: &str,
    shared_permissions_json: &str,
    user_id: &str,
    user_email: &str,
) -> String {
    if !user_id.is_empty() && !owner_id.is_empty() && user_id == owner_id {
        return "owner".to_string();
    }
    let normalized_user = js_trim(user_email).to_lowercase();
    if normalized_user.is_empty() {
        return "none".to_string();
    }
    let raw_shared: Vec<Value> = parse_json_array(shared_with_json);
    let is_shared = raw_shared.iter().any(|item| {
        item.as_str()
            .map(|s| js_trim(s).to_lowercase())
            .filter(|s| !s.is_empty())
            .is_some_and(|s| s == normalized_user)
    });
    if !is_shared {
        return "none".to_string();
    }
    let perms = parse_json_map(shared_permissions_json);
    lookup_permission(&perms, &normalized_user).to_string()
}

#[wasm_bindgen]
pub fn normalize_share_payload_json(
    shared_with_json: &str,
    shared_permissions_json: &str,
    owner_email: &str,
) -> String {
    let owner = js_trim(owner_email).to_lowercase();
    let raw_list: Vec<Value> = parse_json_array(shared_with_json);
    let perms_in = parse_json_map(shared_permissions_json);

    let mut seen = HashSet::new();
    let mut shared_with = Vec::new();
    let mut shared_permissions = Map::new();

    for item in raw_list {
        let Some(raw_email) = item.as_str() else {
            continue;
        };
        let clean = js_trim(raw_email).to_lowercase();
        if clean.is_empty() || clean == owner || !seen.insert(clean.clone()) {
            continue;
        }
        let perm = lookup_permission(&perms_in, &clean);
        shared_with.push(Value::String(clean.clone()));
        shared_permissions.insert(clean, Value::String(perm.to_string()));
    }

    let mut out = Map::new();
    out.insert("sharedWith".to_string(), Value::Array(shared_with));
    out.insert(
        "sharedPermissions".to_string(),
        Value::Object(shared_permissions),
    );
    Value::Object(out).to_string()
}

#[wasm_bindgen]
pub fn build_inherited_folder_share_json(
    folder_owner_email: &str,
    folder_shared_with_json: &str,
    folder_shared_permissions_json: &str,
    creator_email: &str,
) -> String {
    let owner = js_trim(folder_owner_email).to_lowercase();
    let creator = js_trim(creator_email).to_lowercase();
    let raw_list: Vec<Value> = parse_json_array(folder_shared_with_json);
    let perms_in = parse_json_map(folder_shared_permissions_json);

    let mut seen = HashSet::new();
    let mut shared_with = Vec::new();
    let mut shared_permissions = Map::new();

    let mut add_entry = |raw_email: &str, force_edit: bool| {
        let clean = js_trim(raw_email).to_lowercase();
        if clean.is_empty() || clean == creator || !seen.insert(clean.clone()) {
            return;
        }
        let perm = if force_edit {
            "edit"
        } else {
            lookup_permission(&perms_in, &clean)
        };
        shared_with.push(Value::String(clean.clone()));
        shared_permissions.insert(clean, Value::String(perm.to_string()));
    };

    if !owner.is_empty() {
        add_entry(&owner, true);
    }
    for item in raw_list {
        if let Some(raw_email) = item.as_str() {
            add_entry(raw_email, false);
        }
    }

    let mut out = Map::new();
    out.insert("sharedWith".to_string(), Value::Array(shared_with));
    out.insert(
        "sharedPermissions".to_string(),
        Value::Object(shared_permissions),
    );
    Value::Object(out).to_string()
}

#[wasm_bindgen]
pub fn extract_html_preview(html: &str) -> String {
    let bytes = html.as_bytes();
    let mut stripped = String::with_capacity(html.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some(rel_end) = bytes[i + 1..].iter().position(|&b| b == b'>') {
                stripped.push(' ');
                i += rel_end + 2;
                continue;
            }
        }
        if let Some(ch) = html[i..].chars().next() {
            stripped.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }

    let cleaned = stripped.replace("&nbsp;", " ");
    cleaned
        .split(is_js_whitespace)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

#[wasm_bindgen]
pub fn count_words(html: &str) -> u32 {
    let text = extract_html_preview(html);
    if text.is_empty() {
        return 0;
    }
    text.split(' ').count() as u32
}

#[derive(Deserialize)]
struct FilterableNote {
    id: Option<Value>,
    title: Option<Value>,
    content: Option<Value>,
    tags: Option<Value>,
    #[serde(rename = "isPinned")]
    is_pinned: Option<Value>,
    order: Option<f64>,
    #[serde(rename = "updatedAt")]
    updated_at: Option<f64>,
    #[serde(rename = "createdAt")]
    created_at: Option<f64>,
}

#[wasm_bindgen]
pub fn filter_and_sort_note_ids_json(
    notes_json: &str,
    search: &str,
    sort_by: &str,
    now_ms: f64,
) -> String {
    let raw_notes: Vec<FilterableNote> = parse_json_array(notes_json);
    let q = js_trim(search).to_lowercase();

    let mut indexed: Vec<(usize, String, FilterableNote)> = Vec::new();
    for note in raw_notes {
        let Some(Value::String(id)) = note.id.clone() else {
            continue;
        };
        if !q.is_empty() {
            let title = note
                .title
                .as_ref()
                .and_then(Value::as_str)
                .map(str::to_lowercase)
                .unwrap_or_default();
            let content = note
                .content
                .as_ref()
                .and_then(Value::as_str)
                .map(str::to_lowercase)
                .unwrap_or_default();
            let tag_match = note
                .tags
                .as_ref()
                .and_then(Value::as_array)
                .is_some_and(|arr| {
                    arr.iter().any(|t| {
                        t.as_str()
                            .is_some_and(|s| s.to_lowercase().contains(&q))
                    })
                });
            if !title.contains(&q) && !content.contains(&q) && !tag_match {
                continue;
            }
        }
        let idx = indexed.len();
        indexed.push((idx, id, note));
    }

    indexed.sort_by(|ea, eb| {
        let a = &ea.2;
        let b = &eb.2;
        let pin_a = if a.is_pinned.as_ref().and_then(Value::as_bool).unwrap_or(false) {
            1
        } else {
            0
        };
        let pin_b = if b.is_pinned.as_ref().and_then(Value::as_bool).unwrap_or(false) {
            1
        } else {
            0
        };
        let pin_cmp = pin_b.cmp(&pin_a);
        if pin_cmp != Ordering::Equal {
            return pin_cmp;
        }

        let cmp = if sort_by == "title" {
            let ta = a.title.as_ref().and_then(Value::as_str).unwrap_or("");
            let tb = b.title.as_ref().and_then(Value::as_str).unwrap_or("");
            compare_text(ta, tb)
        } else if sort_by == "custom" {
            let va = a.order.or(a.updated_at).or(a.created_at).unwrap_or(0.0);
            let vb = b.order.or(b.updated_at).or(b.created_at).unwrap_or(0.0);
            vb.partial_cmp(&va).unwrap_or(Ordering::Equal)
        } else if sort_by == "createdAt" {
            let va = a.created_at.unwrap_or(now_ms);
            let vb = b.created_at.unwrap_or(now_ms);
            vb.partial_cmp(&va).unwrap_or(Ordering::Equal)
        } else {
            let va = a.updated_at.unwrap_or(now_ms);
            let vb = b.updated_at.unwrap_or(now_ms);
            vb.partial_cmp(&va).unwrap_or(Ordering::Equal)
        };

        if cmp != Ordering::Equal {
            cmp
        } else {
            ea.0.cmp(&eb.0)
        }
    });

    let ids: Vec<String> = indexed.into_iter().map(|(_, id, _)| id).collect();
    serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_string())
}

#[derive(Deserialize)]
struct SortableFolder {
    id: Option<Value>,
    name: Option<Value>,
    order: Option<f64>,
    #[serde(rename = "createdAt")]
    created_at: Option<f64>,
}

#[wasm_bindgen]
pub fn sort_folder_ids_json(folders_json: &str) -> String {
    let raw_folders: Vec<SortableFolder> = parse_json_array(folders_json);
    let mut indexed: Vec<(usize, String, SortableFolder)> = Vec::new();
    for folder in raw_folders {
        let Some(Value::String(id)) = folder.id.clone() else {
            continue;
        };
        let idx = indexed.len();
        indexed.push((idx, id, folder));
    }

    indexed.sort_by(|ea, eb| {
        let a = &ea.2;
        let b = &eb.2;
        let oa = a.order.or(a.created_at).unwrap_or(0.0);
        let ob = b.order.or(b.created_at).unwrap_or(0.0);
        let ord_cmp = oa.partial_cmp(&ob).unwrap_or(Ordering::Equal);
        if ord_cmp != Ordering::Equal {
            return ord_cmp;
        }
        let na = a.name.as_ref().and_then(Value::as_str).unwrap_or("");
        let nb = b.name.as_ref().and_then(Value::as_str).unwrap_or("");
        let name_cmp = compare_text(na, nb);
        if name_cmp != Ordering::Equal {
            name_cmp
        } else {
            ea.0.cmp(&eb.0)
        }
    });

    let ids: Vec<String> = indexed.into_iter().map(|(_, id, _)| id).collect();
    serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_string())
}

#[wasm_bindgen]
pub fn compute_folder_insert_order(
    sibling_orders_json: &str,
    target_index: f64,
    after: bool,
    fallback_now: f64,
) -> f64 {
    let orders: Vec<f64> = parse_json_array::<Value>(sibling_orders_json)
        .into_iter()
        .filter_map(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .collect();

    if !target_index.is_finite()
        || target_index.fract() != 0.0
        || target_index < 0.0
        || (target_index as usize) >= orders.len()
    {
        return fallback_now;
    }

    let idx = target_index as usize;
    let insert_at = idx + usize::from(after);
    let prev = insert_at.checked_sub(1).and_then(|i| orders.get(i));
    let next = orders.get(insert_at);

    match (prev, next) {
        (Some(&p), Some(&n)) => (p + n) / 2.0,
        (Some(&p), None) => p + 1.0,
        (None, Some(&n)) => n - 1.0,
        (None, None) => fallback_now,
    }
}

#[wasm_bindgen]
pub fn password_strength(pw: &str) -> u32 {
    let mut score = 0u32;
    let len = pw.chars().count();
    if len >= 6 {
        score += 1;
    }
    if len >= 10 {
        score += 1;
    }
    let has_upper = pw.chars().any(|c| c.is_ascii_uppercase());
    let has_lower = pw.chars().any(|c| c.is_ascii_lowercase());
    if has_upper && has_lower {
        score += 1;
    }
    let has_digit = pw.chars().any(|c| c.is_ascii_digit());
    let has_symbol = pw.chars().any(|c| !c.is_ascii_alphanumeric());
    if has_digit && has_symbol {
        score += 1;
    }
    score
}

#[wasm_bindgen]
pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let result = hasher.finalize();
    result.iter().map(|b| format!("{:02x}", b)).collect()
}

#[wasm_bindgen]
pub fn parse_github_skill_url_json(url: &str) -> String {
    skills::parse_github_skill_url(url)
}

#[wasm_bindgen]
pub fn sanitize_relative_path(path: &str) -> Result<String, JsValue> {
    skills::sanitize_relative_path(path).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn generate_agent_stack_json(options_json: &str) -> Result<String, JsValue> {
    skills::generate_agent_stack(options_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn build_zip_bytes(files_json: &str) -> Result<Vec<u8>, JsValue> {
    skills::build_zip_bytes(files_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn plan_chat_upload_target(size_bytes: f64, threshold_bytes: Option<f64>) -> String {
    let size = if size_bytes.is_finite() && size_bytes > 0.0 {
        size_bytes as u64
    } else {
        0
    };
    let threshold = threshold_bytes
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v as u64)
        .unwrap_or(chat::DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES);
    chat::plan_chat_upload_target(size, threshold)
}

#[wasm_bindgen]
pub fn sanitize_file_name(name: &str) -> String {
    chat::sanitize_file_name(name)
}

#[wasm_bindgen]
pub fn append_note_history_json(
    current_json: &str,
    patch_json: &str,
    max_entries: u32,
    now_ms: f64,
) -> String {
    let limit = if max_entries == 0 {
        history::DEFAULT_MAX_HISTORY_ENTRIES
    } else {
        max_entries as usize
    };
    let ts = if now_ms.is_finite() { now_ms as i64 } else { 0 };
    history::append_note_history(current_json, patch_json, limit, ts)
}

#[wasm_bindgen]
pub fn preview_office_json(input: &[u8], kind: &str) -> Result<String, JsValue> {
    let result = office_preview::preview_office_bytes(input, kind)
        .map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn convert_document_to_markdown_json(
    input: &[u8],
    file_name: &str,
    mime_type: &str,
) -> Result<String, JsValue> {
    let result = markdown_convert::convert_document_to_markdown(input, file_name, mime_type)
        .map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CompressImageJsonResponse {
    mime_type: String,
    original_bytes: usize,
    compressed_bytes: usize,
    width: u32,
    height: u32,
    compressed: bool,
    saved_percent: f64,
    data_base64: String,
}

#[wasm_bindgen]
pub fn compress_image_json(
    input: &[u8],
    mime_type: &str,
    quality: u8,
    max_dimension: u32,
    format: &str,
) -> Result<String, JsValue> {
    let out = compress::compress_image_bytes(input, mime_type, quality, max_dimension, format)
        .map_err(|e| JsValue::from_str(&e))?;
    let payload = CompressImageJsonResponse {
        mime_type: out.mime_type,
        original_bytes: out.original_bytes,
        compressed_bytes: out.compressed_bytes,
        width: out.width,
        height: out.height,
        compressed: out.compressed,
        saved_percent: out.saved_percent,
        data_base64: STANDARD.encode(&out.bytes),
    };
    serde_json::to_string(&payload).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parity_format_bytes() {
        assert_eq!(format_bytes(512.0), "512 B");
        assert_eq!(format_bytes(1536.0), "1.5 KB");
        assert_eq!(format_bytes(2.5 * 1024.0 * 1024.0), "2.5 MB");
        assert_eq!(format_bytes(2.0 * 1024.0 * 1024.0 * 1024.0), "2.00 GB");
    }

    #[test]
    fn parity_part_planning() {
        assert_eq!(part_count(0.0, None), 1);
        assert_eq!(part_count(MAX_TELEGRAM_PART_BYTES as f64, None), 1);
        assert_eq!(part_count((MAX_TELEGRAM_PART_BYTES + 1) as f64, None), 2);
        let parts = plan_telegram_parts_native(MAX_TELEGRAM_PART_BYTES + 100, MAX_TELEGRAM_PART_BYTES);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0], TelegramPartRange { index: 0, start: 0, end: MAX_TELEGRAM_PART_BYTES });
        assert_eq!(parts[1], TelegramPartRange { index: 1, start: MAX_TELEGRAM_PART_BYTES, end: MAX_TELEGRAM_PART_BYTES + 100 });
    }

    #[test]
    fn parity_count_words() {
        assert_eq!(count_words(""), 0);
        assert_eq!(count_words("<p>Hello&nbsp;world</p><div>from Rust</div>"), 4);
    }

    #[test]
    fn parity_password_strength() {
        assert_eq!(password_strength("abc"), 0);
        assert_eq!(password_strength("abcdef"), 1);
        assert_eq!(password_strength("Abcdef"), 2);
        assert_eq!(password_strength("Abcdefghij"), 3);
        assert_eq!(password_strength("Abcdefgh1!"), 4);
    }

    #[test]
    fn parity_sha256_hex() {
        assert_eq!(
            sha256_hex("hello"),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
    }

    #[test]
    fn parity_manifest_validation() {
        let valid = r#"{"version":1,"tool":"telegram-drive","fileName":"a.png","mimeType":"image/png","size":100,"partSize":20971520,"createdAt":"2026-01-01T00:00:00Z","parts":[{"index":0,"fileId":"abc","fileName":"a.png","size":100}]}"#;
        assert!(parse_manifest_native(valid).is_ok());

        let bad_size = r#"{"version":1,"tool":"telegram-drive","fileName":"a.png","mimeType":"image/png","size":101,"partSize":20971520,"createdAt":"2026-01-01T00:00:00Z","parts":[{"index":0,"fileId":"abc","fileName":"a.png","size":100}]}"#;
        assert!(parse_manifest_native(bad_size).is_err());
    }

    #[test]
    fn parity_access_roles_and_share_payloads() {
        assert_eq!(normalize_email("  Alice@Gmail.COM "), "alice@gmail.com");
        assert_eq!(
            resolve_access_role("u1", r#"["bob@gmail.com"]"#, r#"{}"#, "u1", "x@gmail.com"),
            "owner"
        );
        assert_eq!(
            resolve_access_role("u1", r#"["bob@gmail.com"]"#, r#"{"bob@gmail.com":"edit"}"#, "u2", "BOB@gmail.com"),
            "edit"
        );
        assert_eq!(
            resolve_access_role("u1", r#"["bob@gmail.com"]"#, r#"{}"#, "u2", "bob@gmail.com"),
            "view"
        );
        assert_eq!(
            resolve_access_role("u1", r#"["bob@gmail.com"]"#, r#"{"bob@gmail.com":"edit"}"#, "u3", "other@gmail.com"),
            "none"
        );
        let normalized = normalize_share_payload_json(
            r#"["owner@gmail.com","Alice@gmail.com","alice@gmail.com","bob@gmail.com"]"#,
            r#"{"alice@gmail.com":"edit"}"#,
            "OWNER@gmail.com",
        );
        assert_eq!(
            normalized,
            r#"{"sharedWith":["alice@gmail.com","bob@gmail.com"],"sharedPermissions":{"alice@gmail.com":"edit","bob@gmail.com":"view"}}"#
        );
        let inherited = build_inherited_folder_share_json(
            "owner@gmail.com",
            r#"["alice@gmail.com","bob@gmail.com"]"#,
            r#"{"alice@gmail.com":"edit","bob@gmail.com":"view"}"#,
            "bob@gmail.com",
        );
        assert_eq!(
            inherited,
            r#"{"sharedWith":["owner@gmail.com","alice@gmail.com"],"sharedPermissions":{"owner@gmail.com":"edit","alice@gmail.com":"edit"}}"#
        );
    }

    #[test]
    fn parity_note_preview_and_sorting() {
        assert_eq!(extract_html_preview("<p>Hello&nbsp;world</p><div>a < b</div>"), "Hello world a");
        assert_eq!(extract_html_preview("<p>Hello</p>a < b"), "Hello a < b");
        assert_eq!(
            filter_and_sort_note_ids_json(
                r#"[{"id":"n1","title":"Zebra","content":"hello","tags":[],"isPinned":false,"order":10},{"id":"n2","title":"Alpha","content":"hello","tags":[],"isPinned":true,"order":1}]"#,
                "hello",
                "custom",
                1000.0
            ),
            r#"["n2","n1"]"#
        );
        assert_eq!(
            sort_folder_ids_json(r#"[{"id":"f2","name":"Beta","order":20},{"id":"f1","name":"Alpha","order":10}]"#),
            r#"["f1","f2"]"#
        );
        assert_eq!(compute_folder_insert_order("[100,200,300]", 1.0, true, 999.0), 250.0);
    }
}
