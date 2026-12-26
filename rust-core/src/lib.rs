use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use wasm_bindgen::prelude::*;

pub mod compress;
pub mod markdown_convert;
pub mod office_preview;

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
