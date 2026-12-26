use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::DynamicImage;
use worker::{Env, FormEntry, Headers, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{require_feature_permission, FeaturePermission};
use crate::error::AppError;
use crate::http::{apply_cors, json_response};

pub const MAX_COMPRESS_INPUT_BYTES: usize = 4 * 1024 * 1024; // 4 MB

#[derive(Debug, Clone)]
pub struct CompressedImage {
    pub bytes: Vec<u8>,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub original_bytes: usize,
    pub compressed_bytes: usize,
    pub compressed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TargetFormat {
    Jpeg,
    Png,
    Webp,
}

impl TargetFormat {
    fn mime(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Webp => "image/webp",
        }
    }
}

fn is_compressible_raster_mime(lower_mime: &str) -> bool {
    matches!(
        lower_mime,
        "image/jpeg" | "image/jpg" | "image/png" | "image/webp"
    )
}

fn has_non_opaque_alpha(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    img.to_rgba8().pixels().any(|p| p.0[3] < 255)
}

fn choose_target_format(lower_mime: &str, format: &str, img: &DynamicImage) -> TargetFormat {
    match format.trim().to_lowercase().as_str() {
        "jpeg" | "jpg" => TargetFormat::Jpeg,
        "png" => TargetFormat::Png,
        "webp" => TargetFormat::Webp,
        _ => match lower_mime {
            "image/png" => {
                if has_non_opaque_alpha(img) {
                    TargetFormat::Png
                } else {
                    TargetFormat::Jpeg
                }
            }
            "image/webp" => TargetFormat::Webp,
            _ => TargetFormat::Jpeg,
        },
    }
}

pub fn extension_for_mime(mime_type: &str) -> Option<&'static str> {
    match mime_type.trim().to_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

pub fn compress_image_bytes(
    input: &[u8],
    mime_type: &str,
    quality: u8,
    max_dimension: u32,
    format: &str,
) -> Result<CompressedImage, AppError> {
    let lower_mime = mime_type.trim().to_lowercase();
    if lower_mime == "image/svg+xml"
        || lower_mime == "image/gif"
        || !is_compressible_raster_mime(&lower_mime)
    {
        return Ok(CompressedImage {
            bytes: input.to_vec(),
            mime_type: mime_type.to_string(),
            width: 0,
            height: 0,
            original_bytes: input.len(),
            compressed_bytes: input.len(),
            compressed: false,
        });
    }

    let img = {
        let mut reader = image::ImageReader::new(std::io::Cursor::new(input))
            .with_guessed_format()
            .map_err(|e| AppError::BadRequest(format!("Invalid image data: {e}")))?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(8192);
        limits.max_image_height = Some(8192);
        limits.max_alloc = Some(32 * 1024 * 1024);
        reader.limits(limits);
        reader
            .decode()
            .map_err(|e| AppError::BadRequest(format!("Invalid or oversized image: {e}")))?
    };

    let orig_w = img.width();
    let orig_h = img.height();
    let needs_resize = max_dimension > 0 && (orig_w > max_dimension || orig_h > max_dimension);

    let working = if needs_resize {
        img.resize(max_dimension, max_dimension, FilterType::Triangle)
    } else {
        img
    };

    let out_w = working.width();
    let out_h = working.height();
    let target = choose_target_format(&lower_mime, format, &working);
    let q = quality.clamp(1, 100);

    let mut out_buf: Vec<u8> = Vec::new();
    match target {
        TargetFormat::Jpeg => {
            let rgb = working.to_rgb8();
            let encoder = JpegEncoder::new_with_quality(&mut out_buf, q);
            rgb.write_with_encoder(encoder)
                .map_err(|e| AppError::Internal(format!("JPEG encode failed: {e}")))?;
        }
        TargetFormat::Png => {
            let encoder = PngEncoder::new_with_quality(
                &mut out_buf,
                CompressionType::Best,
                PngFilterType::Adaptive,
            );
            working
                .write_with_encoder(encoder)
                .map_err(|e| AppError::Internal(format!("PNG encode failed: {e}")))?;
        }
        TargetFormat::Webp => {
            let encoder = WebPEncoder::new_lossless(&mut out_buf);
            working
                .write_with_encoder(encoder)
                .map_err(|e| AppError::Internal(format!("WebP encode failed: {e}")))?;
        }
    }

    // Anti-bloat guard: never return larger bytes unless we actually resized dimensions down
    if !needs_resize && out_buf.len() >= input.len() {
        return Ok(CompressedImage {
            bytes: input.to_vec(),
            mime_type: mime_type.to_string(),
            width: orig_w,
            height: orig_h,
            original_bytes: input.len(),
            compressed_bytes: input.len(),
            compressed: false,
        });
    }

    let compressed_bytes = out_buf.len();
    Ok(CompressedImage {
        bytes: out_buf,
        mime_type: target.mime().to_string(),
        width: out_w,
        height: out_h,
        original_bytes: input.len(),
        compressed_bytes,
        compressed: true,
    })
}

pub async fn handle_compress_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    if pathname != "/api/images/compress" || req.method() != Method::Post {
        return Ok(None);
    }

    let user = authenticate(req, env, false, true, false).await?;
    require_feature_permission(&user, FeaturePermission::StorageUpload)?;

    let url = req.url()?;
    let query_mode = url
        .query_pairs()
        .find(|(k, _)| k == "mode")
        .map(|(_, v)| v.into_owned());

    let form_data = req
        .form_data()
        .await
        .map_err(|_| AppError::BadRequest("Expected multipart/form-data".to_string()))?;

    let file = match form_data.get("file") {
        Some(FormEntry::File(f)) => f,
        _ => {
            return Err(AppError::BadRequest(
                "Missing file field in multipart/form-data".to_string(),
            ))
        }
    };

    let size = file.size();
    if size == 0 {
        return Err(AppError::BadRequest(
            "Empty file is not allowed".to_string(),
        ));
    }
    if size > MAX_COMPRESS_INPUT_BYTES {
        return Err(AppError::PayloadTooLarge(format!(
            "Image exceeds max compression size of {MAX_COMPRESS_INPUT_BYTES} bytes (4 MB)"
        )));
    }

    let quality = form_data
        .get_field("quality")
        .and_then(|s| s.trim().parse::<u8>().ok())
        .unwrap_or(80)
        .clamp(1, 100);
    let max_dimension = form_data
        .get_field("maxDimension")
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(1920);
    let format = form_data
        .get_field("format")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "auto".to_string());
    let mode = form_data
        .get_field("mode")
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .or_else(|| query_mode.map(|s| s.trim().to_lowercase()))
        .unwrap_or_else(|| "binary".to_string());

    let raw_mime = file.type_();
    let mime_type = if raw_mime.trim().is_empty() {
        "application/octet-stream".to_string()
    } else {
        raw_mime
    };
    let bytes = file.bytes().await?;
    let result = compress_image_bytes(&bytes, &mime_type, quality, max_dimension, &format)?;

    let saved_percent = if result.original_bytes > 0 {
        let diff = result.original_bytes as f64 - result.compressed_bytes as f64;
        ((diff / result.original_bytes as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    if mode == "json" {
        return Ok(Some(json_response(
            &serde_json::json!({
                "originalBytes": result.original_bytes,
                "compressedBytes": result.compressed_bytes,
                "savedPercent": saved_percent,
                "width": result.width,
                "height": result.height,
                "mimeType": result.mime_type,
                "compressed": result.compressed,
                "dataBase64": BASE64.encode(&result.bytes),
            }),
            200,
        )?));
    }

    let headers = Headers::new();
    apply_cors(&headers)?;
    headers.set("Content-Type", &result.mime_type)?;
    headers.set("Content-Length", &result.compressed_bytes.to_string())?;
    headers.set("X-Original-Bytes", &result.original_bytes.to_string())?;
    headers.set("X-Compressed-Bytes", &result.compressed_bytes.to_string())?;
    headers.set("X-Saved-Percent", &format!("{saved_percent:.1}"))?;
    headers.set("X-Image-Width", &result.width.to_string())?;
    headers.set("X-Image-Height", &result.height.to_string())?;
    headers.set(
        "X-Compressed",
        if result.compressed { "true" } else { "false" },
    )?;

    Ok(Some(
        Response::builder()
            .with_status(200)
            .with_headers(headers)
            .fixed(result.bytes),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgb, Rgba};

    #[test]
    fn skips_svg_and_gif_safely() {
        let svg = b"<svg xmlns='http://www.w3.org/2000/svg'></svg>";
        let res = compress_image_bytes(svg, "image/svg+xml", 80, 1920, "auto").unwrap();
        assert!(!res.compressed);
        assert_eq!(res.bytes, svg);
        assert_eq!(res.mime_type, "image/svg+xml");

        let gif = b"GIF89a...";
        let res_gif = compress_image_bytes(gif, "image/gif", 80, 1920, "auto").unwrap();
        assert!(!res_gif.compressed);
        assert_eq!(res_gif.bytes, gif);
    }

    #[test]
    fn resizes_large_png_and_converts_opaque_auto_to_jpeg() {
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_fn(240, 120, |x, y| {
            Rgb([(x % 255) as u8, (y % 255) as u8, ((x + y) % 255) as u8])
        });
        let mut png_bytes = Vec::new();
        DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .unwrap();

        let res = compress_image_bytes(&png_bytes, "image/png", 75, 120, "auto").unwrap();
        assert!(res.compressed);
        assert_eq!(res.width, 120);
        assert_eq!(res.height, 60);
        assert_eq!(res.mime_type, "image/jpeg");
        assert!(res.compressed_bytes < png_bytes.len());
    }

    #[test]
    fn preserves_png_when_alpha_is_transparent() {
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(200, 200, |x, y| {
            if x < 100 {
                Rgba([255, 0, 0, 128])
            } else {
                Rgba([0, (y % 255) as u8, 255, 255])
            }
        });
        let mut png_bytes = Vec::new();
        DynamicImage::ImageRgba8(img)
            .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .unwrap();

        let res = compress_image_bytes(&png_bytes, "image/png", 80, 100, "auto").unwrap();
        assert!(res.compressed);
        assert_eq!(res.width, 100);
        assert_eq!(res.height, 100);
        assert_eq!(res.mime_type, "image/png");
    }

    #[test]
    fn anti_bloat_guard_returns_original_when_not_resized_and_output_larger() {
        // Tiny 2x2 solid JPEG re-encoded at quality 100 without resize is typically larger than quality 40 input
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_pixel(16, 16, Rgb([10, 20, 30]));
        let mut small_jpg = Vec::new();
        let encoder = JpegEncoder::new_with_quality(&mut small_jpg, 20);
        img.write_with_encoder(encoder).unwrap();

        let res = compress_image_bytes(&small_jpg, "image/jpeg", 100, 1920, "jpeg").unwrap();
        assert!(!res.compressed);
        assert_eq!(res.bytes, small_jpg);
        assert_eq!(res.compressed_bytes, small_jpg.len());
    }

    #[test]
    fn rejects_oversized_dimensions_above_limits() {
        // Minimal PNG header declaring 16384x16384 (decompression bomb defense)
        let mut fake_png = vec![
            0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, // signature
            0x00, 0x00, 0x00, 0x0D, // IHDR len
            b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x40, 0x00, // width = 16384
            0x00, 0x00, 0x40, 0x00, // height = 16384
            8, 2, 0, 0, 0,
            0, 0, 0, 0,
        ];
        fake_png.extend_from_slice(&[0; 16]);
        let err = compress_image_bytes(&fake_png, "image/png", 80, 1920, "auto");
        assert!(err.is_err());
    }
}
