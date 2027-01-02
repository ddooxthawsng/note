use std::collections::HashSet;

use serde::{de::DeserializeOwned, Serialize};
use wasm_bindgen::JsValue;
use worker::{Env, Headers, Request, Response};

use crate::error::AppError;

pub const MAX_JSON_BODY_BYTES: usize = 2 * 1024 * 1024;

pub const CORS_HEADERS: [(&str, &str); 4] = [
    (
        "Access-Control-Allow-Methods",
        "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    ),
    (
        "Access-Control-Allow-Headers",
        "Authorization,Content-Type,If-None-Match,X-Sync-Client",
    ),
    (
        "Access-Control-Expose-Headers",
        "ETag,X-Original-Bytes,X-Compressed-Bytes,X-Saved-Percent,X-Image-Width,X-Image-Height,X-Compressed",
    ),
    ("Access-Control-Max-Age", "86400"),
];

pub fn resolve_allowed_cors_origin(origin: Option<&str>, extra_csv: Option<&str>) -> Option<String> {
    let raw = origin?.trim().trim_end_matches('/');
    if raw.is_empty() {
        return None;
    }
    if let Some(csv) = extra_csv {
        for item in csv.split(',') {
            let candidate = item.trim().trim_end_matches('/');
            if !candidate.is_empty() && candidate.eq_ignore_ascii_case(raw) {
                return Some(raw.to_string());
            }
        }
    }
    let lower = raw.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "https://thangdo-note.pages.dev"
            | "tauri://localhost"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
            | "http://localhost:5173"
            | "http://127.0.0.1:5173"
            | "http://localhost:4173"
            | "http://127.0.0.1:4173"
    ) {
        return Some(raw.to_string());
    }
    if let Some(rest) = lower.strip_prefix("https://") {
        if let Some(sub) = rest.strip_suffix(".thangdo-note.pages.dev") {
            if !sub.is_empty()
                && sub.len() <= 63
                && sub.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            {
                return Some(raw.to_string());
            }
        }
    }
    None
}

pub fn apply_cors(headers: &Headers) -> worker::Result<()> {
    for (k, v) in CORS_HEADERS {
        headers.set(k, v)?;
    }
    headers.set("X-Content-Type-Options", "nosniff")?;
    headers.set("Vary", "Origin")?;
    Ok(())
}

pub fn apply_cors_for_origin(
    headers: &Headers,
    origin: Option<&str>,
    extra_csv: Option<&str>,
) -> worker::Result<()> {
    apply_cors(headers)?;
    if let Some(allowed) = resolve_allowed_cors_origin(origin, extra_csv) {
        headers.set("Access-Control-Allow-Origin", &allowed)?;
    } else {
        let _ = headers.delete("Access-Control-Allow-Origin");
    }
    Ok(())
}

pub fn cors_preflight(req: &Request, env: &Env) -> worker::Result<Response> {
    let origin = req.headers().get("Origin").ok().flatten();
    let extra_origins = env.var("ALLOWED_ORIGINS").ok().map(|v| v.to_string());
    let headers = Headers::new();
    apply_cors_for_origin(&headers, origin.as_deref(), extra_origins.as_deref())?;
    if origin.is_some() && resolve_allowed_cors_origin(origin.as_deref(), extra_origins.as_deref()).is_none() {
        return Ok(Response::builder()
            .with_status(403)
            .with_headers(headers)
            .empty());
    }
    Ok(Response::builder()
        .with_status(204)
        .with_headers(headers)
        .empty())
}

pub fn build_internal_ws_headers(
    req: &Request,
    extra: &[(&str, &str)],
) -> worker::Result<Headers> {
    let headers = Headers::new();
    for name in [
        "Upgrade",
        "Connection",
        "Sec-WebSocket-Key",
        "Sec-WebSocket-Version",
        "Sec-WebSocket-Protocol",
    ] {
        if let Ok(Some(val)) = req.headers().get(name) {
            headers.set(name, &val)?;
        }
    }
    for (k, v) in extra {
        headers.set(k, v)?;
    }
    Ok(headers)
}

pub fn json_response<T: Serialize>(data: &T, status: u16) -> Result<Response, AppError> {
    json_response_with_headers(data, status, &[])
}

pub fn json_response_with_headers<T: Serialize>(
    data: &T,
    status: u16,
    extra: &[(&str, &str)],
) -> Result<Response, AppError> {
    let body = serde_json::to_string(data)?;
    let headers = Headers::new();
    headers.set("Content-Type", "application/json; charset=utf-8")?;
    apply_cors(&headers)?;
    for (k, v) in extra {
        headers.set(k, v)?;
    }
    Ok(Response::builder()
        .with_status(status)
        .with_headers(headers)
        .fixed(body.into_bytes()))
}

pub fn make_weak_etag(tag_input: &str) -> String {
    let mut h1: u32 = 0x811c_9dc5;
    let mut h2: u32 = 0x9e37_79b9;
    for (i, c) in tag_input.encode_utf16().enumerate() {
        let code = c as u32;
        h1 ^= code;
        h1 = h1.wrapping_mul(0x0100_0193);
        h2 ^= code.wrapping_add((i as u32) & 0xff);
        h2 = h2.wrapping_mul(0x85eb_ca6b);
    }
    format!(r#"W/"{h1:x}-{h2:x}""#)
}

pub fn is_etag_match(if_none_match: Option<&str>, etag: &str) -> bool {
    match if_none_match {
        Some(val) => val.trim() == etag,
        None => false,
    }
}

pub fn etag_json_response<T: Serialize>(
    req: &Request,
    data: &T,
    tag_seed: &str,
    status: u16,
) -> Result<Response, AppError> {
    let etag = make_weak_etag(tag_seed);
    let if_none_match = req.headers().get("If-None-Match")?;
    if is_etag_match(if_none_match.as_deref(), &etag) {
        let headers = Headers::new();
        apply_cors(&headers)?;
        headers.set("ETag", &etag)?;
        headers.set("Cache-Control", "private, no-cache")?;
        return Ok(Response::builder()
            .with_status(304)
            .with_headers(headers)
            .empty());
    }
    json_response_with_headers(
        data,
        status,
        &[("ETag", &etag), ("Cache-Control", "private, no-cache")],
    )
}

pub fn now_ms() -> i64 {
    #[cfg(target_arch = "wasm32")]
    {
        js_sys::Date::now() as i64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }
}

pub fn now_secs() -> i64 {
    now_ms() / 1000
}

pub async fn read_json_body<T: DeserializeOwned>(req: &mut Request) -> Result<T, AppError> {
    if let Ok(Some(len_str)) = req.headers().get("Content-Length") {
        if let Ok(declared) = len_str.trim().parse::<usize>() {
            if declared > MAX_JSON_BODY_BYTES {
                return Err(AppError::PayloadTooLarge(
                    "Request JSON body exceeds 2 MB limit".to_string(),
                ));
            }
        }
    }
    let text = req
        .text()
        .await
        .map_err(|_| AppError::BadRequest("Invalid JSON body".to_string()))?;
    if text.len() > MAX_JSON_BODY_BYTES {
        return Err(AppError::PayloadTooLarge(
            "Request JSON body exceeds 2 MB limit".to_string(),
        ));
    }
    serde_json::from_str::<T>(&text)
        .map_err(|_| AppError::BadRequest("Invalid JSON body".to_string()))
}

pub fn decode_uri_component(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn d1_str(v: &str) -> JsValue {
    JsValue::from_str(v)
}

pub fn d1_opt_str(v: Option<&str>) -> JsValue {
    match v {
        Some(s) => JsValue::from_str(s),
        None => JsValue::NULL,
    }
}

pub fn d1_i64(v: i64) -> JsValue {
    JsValue::from_f64(v as f64)
}

pub fn d1_opt_i64(v: Option<i64>) -> JsValue {
    match v {
        Some(n) => JsValue::from_f64(n as f64),
        None => JsValue::NULL,
    }
}

pub fn d1_opt_f64(v: Option<f64>) -> JsValue {
    match v {
        Some(n) => JsValue::from_f64(n),
        None => JsValue::NULL,
    }
}

pub fn d1_bool(v: bool) -> JsValue {
    JsValue::from_f64(if v { 1.0 } else { 0.0 })
}

pub fn build_in_placeholders(len: usize) -> String {
    vec!["?"; len].join(",")
}

pub fn dedup_trim_ids(ids: Vec<String>, max_len: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    ids.into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && seen.insert(s.clone()))
        .take(max_len)
        .collect()
}

pub fn is_missing_column_error(err_msg: &str, col: Option<&str>) -> bool {
    let lower = err_msg.to_ascii_lowercase();
    let has_missing_marker =
        lower.contains("no such column") || lower.contains("has no column named");
    match col {
        Some(c) => has_missing_marker && lower.contains(&c.to_ascii_lowercase()),
        None => has_missing_marker,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weak_etag_format_and_determinism() {
        let seed1 = r#"[{"id":"n-1","title":"Hello"}]"#;
        let seed2 = r#"[{"id":"n-1","title":"Changed"}]"#;
        let e1 = make_weak_etag(seed1);
        let e1_again = make_weak_etag(seed1);
        let e2 = make_weak_etag(seed2);

        assert!(e1.starts_with(r#"W/""#));
        assert!(e1.ends_with('"'));
        assert_eq!(e1, e1_again);
        assert_ne!(e1, e2);

        assert!(is_etag_match(Some(&e1), &e1));
        assert!(is_etag_match(Some(&format!("  {e1}  ")), &e1));
        assert!(!is_etag_match(Some(&e2), &e1));
        assert!(!is_etag_match(None, &e1));
    }

    #[test]
    fn decode_uri_component_preserves_plus_and_utf8() {
        assert_eq!(decode_uri_component("hello%20world+1"), "hello world+1");
        assert_eq!(decode_uri_component("u-1%2Fabc%20def.png"), "u-1/abc def.png");
    }

    #[test]
    fn resolve_allowed_cors_origin_allows_known_origins_and_blocks_unknown() {
        assert_eq!(
            resolve_allowed_cors_origin(Some("https://thangdo-note.pages.dev"), None).as_deref(),
            Some("https://thangdo-note.pages.dev")
        );
        assert_eq!(
            resolve_allowed_cors_origin(Some("https://abc-123.thangdo-note.pages.dev"), None).as_deref(),
            Some("https://abc-123.thangdo-note.pages.dev")
        );
        assert_eq!(
            resolve_allowed_cors_origin(Some("tauri://localhost"), None).as_deref(),
            Some("tauri://localhost")
        );
        assert_eq!(
            resolve_allowed_cors_origin(Some("http://localhost:5173"), None).as_deref(),
            Some("http://localhost:5173")
        );
        assert_eq!(
            resolve_allowed_cors_origin(Some("https://custom.example.com"), Some("https://custom.example.com")).as_deref(),
            Some("https://custom.example.com")
        );
        assert!(resolve_allowed_cors_origin(Some("https://evil.example.com"), None).is_none());
        assert!(resolve_allowed_cors_origin(Some("https://a.b.thangdo-note.pages.dev"), None).is_none());
        assert!(resolve_allowed_cors_origin(Some("http://localhost:9999"), None).is_none());
    }

    #[test]
    fn dedup_trim_ids_trims_dedups_and_caps() {
        let input = vec![
            " a ".to_string(),
            "".to_string(),
            "b".to_string(),
            "a".to_string(),
            "  ".to_string(),
            "c".to_string(),
            "d".to_string(),
        ];
        assert_eq!(
            dedup_trim_ids(input, 3),
            vec!["a".to_string(), "b".to_string(), "c".to_string()]
        );
    }

    #[test]
    fn build_in_placeholders_formats_correctly() {
        assert_eq!(build_in_placeholders(0), "");
        assert_eq!(build_in_placeholders(3), "?,?,?");
    }

    #[test]
    fn missing_column_error_detection() {
        assert!(is_missing_column_error("D1_ERROR: no such column: sort_order", None));
        assert!(is_missing_column_error("table tasks has no column named status", None));
        assert!(is_missing_column_error("D1_ERROR: no such column: tags_json", Some("tags_json")));
        assert!(!is_missing_column_error("D1_ERROR: no such column: other_col", Some("tags_json")));
        assert!(!is_missing_column_error("UNIQUE constraint failed", None));
    }
}
