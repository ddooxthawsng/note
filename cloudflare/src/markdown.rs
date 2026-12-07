use serde::Serialize;
#[cfg(target_arch = "wasm32")]
use serde_json::Value;
use worker::{Env, FormEntry, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{require_feature_permission, sanitize_filename, FeaturePermission};
use crate::error::AppError;
use crate::http::{json_response, json_response_with_headers};

pub const MAX_MARKDOWN_UPLOAD_BYTES: usize = 10 * 1024 * 1024;

const BLOCKED_EXTENSIONS: &[&str] = &[
    "xlsm", "docm", "pptm", "exe", "dll", "bat", "cmd", "ps1", "sh", "msi", "vbs", "js", "scr",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarkdownConvertResponse {
    ok: bool,
    file_name: String,
    format: String,
    engine: String,
    engine_label: String,
    markdown: String,
    char_count: usize,
    warnings: Vec<String>,
}

pub fn canonical_mime_for_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "pdf" => Some("application/pdf"),
        "docx" => Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "xlsx" => Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "xls" => Some("application/vnd.ms-excel"),
        "csv" => Some("text/csv"),
        "html" | "htm" => Some("text/html"),
        "xml" => Some("application/xml"),
        "ods" => Some("application/vnd.oasis.opendocument.spreadsheet"),
        "odt" => Some("application/vnd.oasis.opendocument.text"),
        _ => None,
    }
}

pub fn validate_file_signature(ext: &str, bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.is_empty() {
        return Err("Tệp rỗng (0 bytes).".to_string());
    }
    if bytes.len() > MAX_MARKDOWN_UPLOAD_BYTES {
        return Err("Tệp vượt quá giới hạn 10 MB trên Worker.".to_string());
    }
    if BLOCKED_EXTENSIONS.contains(&ext) {
        return Err(format!(
            "Từ chối tệp có nguy cơ chứa macro hoặc mã thực thi (.{ext})."
        ));
    }
    let Some(mime) = canonical_mime_for_ext(ext) else {
        return Err(format!(
            "Định dạng .{ext} không được chuyển đổi trên Worker (hãy dùng bộ xử lý WASM cục bộ hoặc kiểm tra định dạng)."
        ));
    };

    match ext {
        "pdf" => {
            // Allow leading whitespace/BOM before %PDF-
            let head = &bytes[..bytes.len().min(1024)];
            let ok = head.windows(5).any(|w| w == b"%PDF-");
            if !ok {
                return Err("Chữ ký tệp PDF (%PDF-) không hợp lệ.".to_string());
            }
        }
        "docx" | "xlsx" | "ods" | "odt" => {
            if !(bytes.starts_with(&[0x50, 0x4B, 0x03, 0x04])
                || bytes.starts_with(&[0x50, 0x4B, 0x05, 0x06]))
            {
                return Err(format!(
                    "Tệp .{ext} không có chữ ký ZIP/OOXML hợp lệ (kiểm tra tệp giả mạo)."
                ));
            }
        }
        "xls" => {
            let ole2 = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
            let is_ole2 = bytes.starts_with(&ole2);
            let is_xml = bytes.starts_with(b"<?xml") || bytes.starts_with(b"<Workbook");
            if !is_ole2 && !is_xml {
                return Err("Tệp .xls không có chữ ký OLE2/SpreadsheetML hợp lệ.".to_string());
            }
        }
        "csv" | "html" | "htm" | "xml" => {
            if bytes.contains(&0) {
                return Err(format!(
                    "Tệp .{ext} chứa byte NUL nhị phân không hợp lệ."
                ));
            }
            let clean = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
            if std::str::from_utf8(clean).is_err() {
                return Err(format!("Tệp .{ext} không phải bảng mã UTF-8 hợp lệ."));
            }
        }
        _ => {}
    }

    Ok(mime)
}

#[cfg(target_arch = "wasm32")]
async fn call_workers_ai_tomarkdown(
    env: &Env,
    file_name: &str,
    mime_type: &str,
    bytes: &[u8],
) -> Result<(String, String), AppError> {
    use js_sys::{Array, Function, Object, Promise, Reflect, Uint8Array};
    use wasm_bindgen::{JsCast, JsValue};
    use wasm_bindgen_futures::JsFuture;

    let ai = env
        .ai("AI")
        .map_err(|e| AppError::Internal(format!("Workers AI binding không khả dụng: {e}")))?;

    let global = js_sys::global();
    let blob_ctor_val = Reflect::get(&global, &JsValue::from_str("Blob"))
        .map_err(|_| AppError::Internal("Không tìm thấy Blob constructor trên Worker".to_string()))?;
    let blob_ctor: Function = blob_ctor_val
        .dyn_into()
        .map_err(|_| AppError::Internal("Blob constructor không hợp lệ".to_string()))?;

    let uint8 = Uint8Array::new_with_length(bytes.len() as u32);
    uint8.copy_from(bytes);

    let blob_parts = Array::new();
    blob_parts.push(&uint8);

    let blob_opts = Object::new();
    let _ = Reflect::set(&blob_opts, &JsValue::from_str("type"), &JsValue::from_str(mime_type));

    let ctor_args = Array::new();
    ctor_args.push(&blob_parts);
    ctor_args.push(&blob_opts);

    let blob = Reflect::construct(&blob_ctor, &ctor_args)
        .map_err(|e| AppError::Internal(format!("Không tạo được Blob chuyển đổi: {e:?}")))?;

    let input_obj = Object::new();
    let _ = Reflect::set(&input_obj, &JsValue::from_str("name"), &JsValue::from_str(file_name));
    let _ = Reflect::set(&input_obj, &JsValue::from_str("blob"), &blob);

    let ai_js: &JsValue = ai.as_ref();
    let fn_val = Reflect::get(ai_js, &JsValue::from_str("toMarkdown"))
        .map_err(|_| AppError::Internal("Workers AI binding không hỗ trợ toMarkdown()".to_string()))?;
    let to_md_fn: Function = fn_val
        .dyn_into()
        .map_err(|_| AppError::Internal("env.AI.toMarkdown không phải hàm hợp lệ".to_string()))?;

    let promise_val = to_md_fn
        .call1(ai_js, &input_obj)
        .map_err(|e| AppError::BadRequest(format!("Workers AI toMarkdown từ chối đầu vào: {e:?}")))?;
    let promise: Promise = promise_val
        .dyn_into()
        .map_err(|_| AppError::Internal("env.AI.toMarkdown không trả về Promise".to_string()))?;

    let resolved = JsFuture::from(promise)
        .await
        .map_err(|e| AppError::BadRequest(format!("Chuyển đổi tài liệu thất bại: {e:?}")))?;

    let json_str = js_sys::JSON::stringify(&resolved)
        .map_err(|_| AppError::Internal("Không serialize được kết quả toMarkdown".to_string()))?
        .as_string()
        .ok_or_else(|| AppError::Internal("Kết quả toMarkdown không phải chuỗi JSON".to_string()))?;

    let parsed: Value = serde_json::from_str(&json_str)
        .map_err(|_| AppError::Internal("JSON phản hồi từ toMarkdown không hợp lệ".to_string()))?;

    let item = if let Some(arr) = parsed.as_array() {
        arr.first().cloned().unwrap_or(Value::Null)
    } else {
        parsed
    };

    let format = item
        .get("format")
        .and_then(|v| v.as_str())
        .unwrap_or("markdown")
        .to_string();
    if format == "error" {
        let err_msg = item
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Cloudflare Workers AI không thể đọc cấu trúc tệp này.");
        return Err(AppError::BadRequest(err_msg.to_string()));
    }
    if let Some(err_msg) = item.get("error").and_then(|v| v.as_str()) {
        if !err_msg.trim().is_empty() {
            return Err(AppError::BadRequest(err_msg.to_string()));
        }
    }

    let data = item
        .get("data")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if data.trim().is_empty() {
        return Err(AppError::BadRequest(
            "Không trích xuất được nội dung văn bản từ tài liệu.".to_string(),
        ));
    }

    Ok((data, format))
}

#[cfg(not(target_arch = "wasm32"))]
async fn call_workers_ai_tomarkdown(
    _env: &Env,
    _file_name: &str,
    _mime_type: &str,
    _bytes: &[u8],
) -> Result<(String, String), AppError> {
    Err(AppError::Internal(
        "Workers AI toMarkdown chỉ khả dụng trên runtime wasm32.".to_string(),
    ))
}

pub async fn handle_markdown_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/markdown/capabilities" && method == Method::Get {
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "ok": true,
                "maxServerFileBytes": MAX_MARKDOWN_UPLOAD_BYTES,
                "engines": [
                    {
                        "id": "cloudflare-ai-tomarkdown",
                        "label": "Cloudflare Workers AI toMarkdown",
                        "tier": "Free Tier",
                        "formats": ["pdf", "docx", "xlsx", "xls", "csv", "html", "htm", "xml", "ods", "odt"],
                        "isOfficialMarkItDown": false
                    },
                    {
                        "id": "wasm-local",
                        "label": "Rust WASM Local",
                        "tier": "0đ (Trình duyệt)",
                        "formats": ["pptx", "json", "txt", "md", "zip", "docx", "xlsx", "csv", "html", "xml"],
                        "isOfficialMarkItDown": false
                    }
                ],
                "markitdownNotice": "Thư viện chính thức microsoft/markitdown cần magika (onnxruntime) không tương thích Cloudflare Python Workers (Pyodide) Free Tier; cần Cloudflare Containers trả phí ($5/tháng). Hệ thống dùng công khai 2 engine thay thế 0đ ở trên."
            }),
            200,
            &[("Cache-Control", "public, max-age=300")],
        )?));
    }

    if pathname == "/api/markdown/convert" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::DocToMarkdown)?;

        let form_data = req
            .form_data()
            .await
            .map_err(|_| AppError::BadRequest("Yêu cầu multipart/form-data với trường 'file'.".to_string()))?;

        let file = match form_data.get("file") {
            Some(FormEntry::File(f)) => f,
            _ => {
                return Err(AppError::BadRequest(
                    "Thiếu trường 'file' trong multipart/form-data.".to_string(),
                ))
            }
        };

        let declared_size = file.size();
        if declared_size == 0 {
            return Err(AppError::BadRequest("Tệp rỗng (0 bytes).".to_string()));
        }
        if declared_size > MAX_MARKDOWN_UPLOAD_BYTES {
            return Err(AppError::BadRequest(
                "Tệp vượt quá giới hạn tối đa 10 MB.".to_string(),
            ));
        }

        let safe_name = sanitize_filename(&file.name());
        let ext = safe_name
            .rsplit('.')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        let bytes = file
            .bytes()
            .await
            .map_err(|_| AppError::BadRequest("Không thể đọc dữ liệu tệp tải lên.".to_string()))?;

        let canonical_mime = validate_file_signature(&ext, &bytes)
            .map_err(AppError::BadRequest)?;

        let (markdown, out_format) =
            call_workers_ai_tomarkdown(env, &safe_name, canonical_mime, &bytes).await?;

        let char_count = markdown.chars().count();
        let payload = MarkdownConvertResponse {
            ok: true,
            file_name: safe_name,
            format: out_format,
            engine: "cloudflare-ai-tomarkdown".to_string(),
            engine_label: "Cloudflare Workers AI toMarkdown".to_string(),
            markdown,
            char_count,
            warnings: Vec::new(),
        };
        return Ok(Some(json_response(&payload, 200)?));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_real_magic_bytes_and_blocks_spoofed_files() {
        assert_eq!(
            validate_file_signature("pdf", b"%PDF-1.7\n...").unwrap(),
            "application/pdf"
        );
        assert!(validate_file_signature("pdf", b"MZ\x90\x00exe").is_err());
        assert_eq!(
            validate_file_signature("docx", &[0x50, 0x4B, 0x03, 0x04, 0x14]).unwrap(),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        assert!(validate_file_signature("docx", b"plain text").is_err());
        assert_eq!(
            validate_file_signature("xls", &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]).unwrap(),
            "application/vnd.ms-excel"
        );
        assert!(validate_file_signature("xlsm", b"PK\x03\x04").is_err());
        assert!(validate_file_signature("csv", b"a,b\0c").is_err());
        assert_eq!(
            validate_file_signature("csv", "Tên,Giá\nTài liệu,0\n".as_bytes()).unwrap(),
            "text/csv"
        );
    }
}
