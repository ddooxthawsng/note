use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ExtendedColorType, GenericImageView, ImageEncoder, Rgb, RgbImage};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompressOptions {
    pub quality: u8,
    pub max_dimension: u32,
    pub format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompressOutput {
    pub bytes: Vec<u8>,
    pub mime_type: String,
    pub original_bytes: usize,
    pub compressed_bytes: usize,
    pub width: u32,
    pub height: u32,
    pub compressed: bool,
    pub saved_percent: f64,
}

fn passthrough(input: &[u8], mime_type: &str, width: u32, height: u32) -> CompressOutput {
    let original_bytes = input.len();
    CompressOutput {
        bytes: input.to_vec(),
        mime_type: mime_type.to_string(),
        original_bytes,
        compressed_bytes: original_bytes,
        width,
        height,
        compressed: false,
        saved_percent: 0.0,
    }
}

fn should_skip_mime(mime_type: &str) -> bool {
    let base = mime_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if base.is_empty() {
        return false;
    }
    base == "image/svg+xml" || base == "image/gif" || !base.starts_with("image/")
}

fn has_non_opaque_alpha(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    img.to_rgba8().pixels().any(|p| p.0[3] < 255)
}

fn flatten_to_rgb8(img: &DynamicImage, has_alpha: bool) -> RgbImage {
    if !has_alpha {
        return img.to_rgb8();
    }
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    RgbImage::from_fn(w, h, |x, y| {
        let p = rgba.get_pixel(x, y).0;
        let a = p[3] as u16;
        if a == 255 {
            Rgb([p[0], p[1], p[2]])
        } else if a == 0 {
            Rgb([255, 255, 255])
        } else {
            let inv = 255 - a;
            let blend = |c: u8| -> u8 { ((c as u16 * a + 255 * inv + 127) / 255) as u8 };
            Rgb([blend(p[0]), blend(p[1]), blend(p[2])])
        }
    })
}

fn encode_with_alpha_choice(
    encoder: impl ImageEncoder,
    img: &DynamicImage,
    width: u32,
    height: u32,
    has_alpha: bool,
) -> Result<(), String> {
    if has_alpha {
        let rgba = img.to_rgba8();
        encoder
            .write_image(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
            .map_err(|e| format!("Image encode failed: {e}"))
    } else {
        let rgb = img.to_rgb8();
        encoder
            .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
            .map_err(|e| format!("Image encode failed: {e}"))
    }
}

/// Compresses and optionally resizes a raster image in memory.
///
/// Skips empty inputs, non-raster MIME types, SVGs, and GIFs (to preserve animation)
/// without error. Returns original bytes when `!resized` and encoding does not shrink.
pub fn compress_image_bytes(
    input: &[u8],
    mime_type: &str,
    quality: u8,
    max_dimension: u32,
    format: &str,
) -> Result<CompressOutput, String> {
    if input.is_empty() || should_skip_mime(mime_type) {
        return Ok(passthrough(input, mime_type, 0, 0));
    }

    let mut img =
        image::load_from_memory(input).map_err(|e| format!("Failed to decode image: {e}"))?;
    let (mut width, mut height) = img.dimensions();
    if width == 0 || height == 0 {
        return Err("Invalid image dimensions".to_string());
    }

    let mut resized = false;
    if max_dimension > 0 && width.max(height) > max_dimension {
        let (new_w, new_h) = if width >= height {
            let scaled_h = ((height as f64 * max_dimension as f64) / width as f64)
                .round()
                .max(1.0) as u32;
            (max_dimension, scaled_h)
        } else {
            let scaled_w = ((width as f64 * max_dimension as f64) / height as f64)
                .round()
                .max(1.0) as u32;
            (scaled_w, max_dimension)
        };
        img = img.resize_exact(new_w, new_h, FilterType::Triangle);
        (width, height) = img.dimensions();
        resized = true;
    }

    let has_alpha = has_non_opaque_alpha(&img);
    let fmt = format.trim().to_ascii_lowercase();
    let is_auto = fmt.is_empty() || fmt == "auto";

    let mut encoded = Vec::new();
    let target_mime = if fmt == "jpeg" || fmt == "jpg" || (is_auto && !has_alpha) {
        let rgb = flatten_to_rgb8(&img, has_alpha);
        let q = quality.clamp(30, 95);
        let encoder = JpegEncoder::new_with_quality(&mut encoded, q);
        encoder
            .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
            .map_err(|e| format!("JPEG encode failed: {e}"))?;
        "image/jpeg"
    } else if fmt == "webp" {
        let encoder = WebPEncoder::new_lossless(&mut encoded);
        encode_with_alpha_choice(encoder, &img, width, height, has_alpha)?;
        "image/webp"
    } else {
        let encoder = PngEncoder::new_with_quality(
            &mut encoded,
            CompressionType::Best,
            PngFilterType::Adaptive,
        );
        encode_with_alpha_choice(encoder, &img, width, height, has_alpha)?;
        "image/png"
    };

    let original_bytes = input.len();
    if !resized && encoded.len() >= original_bytes {
        return Ok(passthrough(input, mime_type, width, height));
    }

    let compressed_bytes = encoded.len();
    let saved_percent = (((original_bytes as f64 - compressed_bytes as f64)
        / original_bytes as f64)
        * 1000.0)
        .round()
        / 10.0;

    Ok(CompressOutput {
        bytes: encoded,
        mime_type: target_mime.to_string(),
        original_bytes,
        compressed_bytes,
        width,
        height,
        compressed: true,
        saved_percent,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbaImage;

    fn make_noisy_png(width: u32, height: u32) -> Vec<u8> {
        let img = RgbImage::from_fn(width, height, |x, y| {
            let r = ((x * 73 + y * 151) ^ (x * y)) as u8;
            let g = ((x * 37 + y * 199) ^ (x.wrapping_mul(3))) as u8;
            let b = ((x * 113 + y * 53) ^ (y.wrapping_mul(5))) as u8;
            Rgb([r, g, b])
        });
        let mut buf = Vec::new();
        PngEncoder::new(&mut buf)
            .write_image(img.as_raw(), width, height, ExtendedColorType::Rgb8)
            .unwrap();
        buf
    }

    fn make_1x1_transparent_png() -> Vec<u8> {
        let img = RgbaImage::from_pixel(1, 1, image::Rgba([255, 0, 0, 128]));
        let mut buf = Vec::new();
        PngEncoder::new_with_quality(&mut buf, CompressionType::Best, PngFilterType::Adaptive)
            .write_image(img.as_raw(), 1, 1, ExtendedColorType::Rgba8)
            .unwrap();
        buf
    }

    #[test]
    fn compresses_256x256_noisy_image_to_jpeg_and_resizes() {
        let png = make_noisy_png(256, 256);
        let out = compress_image_bytes(&png, "image/png", 80, 128, "auto").unwrap();
        assert!(out.compressed);
        assert_eq!(out.mime_type, "image/jpeg");
        assert_eq!(out.width, 128);
        assert_eq!(out.height, 128);
        assert!(out.compressed_bytes < out.original_bytes);
        assert!(out.saved_percent > 0.0);
    }

    #[test]
    fn tiny_1x1_transparent_png_does_not_bloat() {
        let png = make_1x1_transparent_png();
        let out = compress_image_bytes(&png, "image/png", 80, 0, "png").unwrap();
        assert!(out.compressed_bytes <= out.original_bytes);
        assert_eq!(out.mime_type, "image/png");
    }

    #[test]
    fn invalid_bytes_return_err() {
        let res = compress_image_bytes(b"not a valid raster image", "image/png", 80, 0, "auto");
        assert!(res.is_err());
    }

    #[test]
    fn svg_and_gif_passthrough_unchanged() {
        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>";
        let svg_out = compress_image_bytes(svg, "image/svg+xml", 80, 100, "auto").unwrap();
        assert!(!svg_out.compressed);
        assert_eq!(svg_out.saved_percent, 0.0);
        assert_eq!(svg_out.mime_type, "image/svg+xml");
        assert_eq!(svg_out.bytes, svg);

        let gif = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
        let gif_out = compress_image_bytes(gif, "image/gif", 80, 100, "auto").unwrap();
        assert!(!gif_out.compressed);
        assert_eq!(gif_out.saved_percent, 0.0);
        assert_eq!(gif_out.mime_type, "image/gif");
        assert_eq!(gif_out.bytes, gif);
    }
}
