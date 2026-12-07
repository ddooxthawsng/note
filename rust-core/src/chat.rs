use serde::Serialize;

pub const DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES: u64 = 26_214_400; // 25 MB

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatUploadPlan {
    pub target: &'static str,
    pub size_bytes: u64,
    pub threshold_bytes: u64,
}

/// Chooses `"r2"` when `size_bytes <= threshold`, otherwise `"telegram"`.
pub fn plan_chat_upload_target(size_bytes: u64, threshold_bytes: u64) -> String {
    let threshold = if threshold_bytes == 0 {
        DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES
    } else {
        threshold_bytes
    };
    let target = if size_bytes <= threshold {
        "r2"
    } else {
        "telegram"
    };
    serde_json::to_string(&ChatUploadPlan {
        target,
        size_bytes,
        threshold_bytes: threshold,
    })
    .unwrap_or_else(|_| {
        format!(
            r#"{{"target":"{}","sizeBytes":{},"thresholdBytes":{}}}"#,
            target, size_bytes, threshold
        )
    })
}

/// Strips path separators, `..`, control chars, and unsafe filename symbols.
pub fn sanitize_file_name(name: &str) -> String {
    let mut cleaned: String = name
        .chars()
        .filter(|&c| {
            !c.is_control()
                && !matches!(c, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*')
        })
        .collect();

    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "");
    }

    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." {
        "file".to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upload_target_respects_threshold_boundary() {
        let at_limit: serde_json::Value = serde_json::from_str(&plan_chat_upload_target(
            DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES,
            0,
        ))
        .unwrap();
        assert_eq!(at_limit["target"], "r2");
        assert_eq!(
            at_limit["thresholdBytes"],
            DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES
        );

        let over_limit: serde_json::Value = serde_json::from_str(&plan_chat_upload_target(
            DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES + 1,
            DEFAULT_CHAT_UPLOAD_THRESHOLD_BYTES,
        ))
        .unwrap();
        assert_eq!(over_limit["target"], "telegram");

        let custom: serde_json::Value =
            serde_json::from_str(&plan_chat_upload_target(1024, 512)).unwrap();
        assert_eq!(custom["target"], "telegram");
        assert_eq!(custom["thresholdBytes"], 512);
    }

    #[test]
    fn sanitize_file_name_handles_unsafe_inputs() {
        assert_eq!(sanitize_file_name("report.pdf"), "report.pdf");
        assert_eq!(sanitize_file_name("my photo (1).png"), "my photo (1).png");
        assert_eq!(sanitize_file_name("../../etc/passwd"), "etcpasswd");
        assert_eq!(sanitize_file_name("C:\\fakepath\\a\0b.txt"), "Cfakepathab.txt");
        assert_eq!(sanitize_file_name(".."), "file");
        assert_eq!(sanitize_file_name("..."), "file");
        assert_eq!(sanitize_file_name("."), "file");
        assert_eq!(sanitize_file_name("   \n\t  "), "file");
        assert_eq!(sanitize_file_name(""), "file");
    }
}
