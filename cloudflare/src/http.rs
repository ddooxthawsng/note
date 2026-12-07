use serde::{de::DeserializeOwned, Serialize};
use wasm_bindgen::JsValue;
use worker::{Headers, Request, Response};

use crate::error::AppError;

pub const CORS_HEADERS: [(&str, &str); 5] = [
    ("Access-Control-Allow-Origin", "*"),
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

pub fn apply_cors(headers: &Headers) -> worker::Result<()> {
    for (k, v) in CORS_HEADERS {
        headers.set(k, v)?;
    }
    Ok(())
}

pub fn cors_preflight() -> worker::Result<Response> {
    let headers = Headers::new();
    apply_cors(&headers)?;
    Ok(Response::builder()
        .with_status(204)
        .with_headers(headers)
        .empty())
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
        return Ok(Response::builder()
            .with_status(304)
            .with_headers(headers)
            .empty());
    }
    json_response_with_headers(data, status, &[("ETag", &etag)])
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
    let text = req
        .text()
        .await
        .map_err(|_| AppError::BadRequest("Invalid JSON body".to_string()))?;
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
}
