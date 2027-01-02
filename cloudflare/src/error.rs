use std::fmt;

use serde::Serialize;
use worker::{Headers, Response};

use crate::http::apply_cors;

#[derive(Debug, Clone)]
pub enum AppError {
    BadRequest(String),
    Unauthorized(String),
    Forbidden(String),
    NotFound(String),
    Conflict(String),
    Gone(String),
    PayloadTooLarge(String),
    UpgradeRequired(String),
    TooManyRequests(String),
    Internal(String),
}

impl AppError {
    pub fn status(&self) -> u16 {
        match self {
            Self::BadRequest(_) => 400,
            Self::Unauthorized(_) => 401,
            Self::Forbidden(_) => 403,
            Self::NotFound(_) => 404,
            Self::Conflict(_) => 409,
            Self::Gone(_) => 410,
            Self::PayloadTooLarge(_) => 413,
            Self::UpgradeRequired(_) => 426,
            Self::TooManyRequests(_) => 429,
            Self::Internal(_) => 500,
        }
    }

    pub fn message(&self) -> &str {
        match self {
            Self::BadRequest(m)
            | Self::Unauthorized(m)
            | Self::Forbidden(m)
            | Self::NotFound(m)
            | Self::Conflict(m)
            | Self::Gone(m)
            | Self::PayloadTooLarge(m)
            | Self::UpgradeRequired(m)
            | Self::TooManyRequests(m)
            | Self::Internal(m) => m,
        }
    }

    pub fn into_response(&self) -> worker::Result<Response> {
        #[derive(Serialize)]
        struct ErrorBody<'a> {
            error: &'a str,
        }
        let public_msg = match self {
            Self::Internal(raw) => {
                #[cfg(target_arch = "wasm32")]
                worker::console_error!("[tool-note-api 500] {raw}");
                #[cfg(not(target_arch = "wasm32"))]
                let _ = raw;
                "Internal server error"
            }
            _ => self.message(),
        };
        let body = serde_json::to_string(&ErrorBody { error: public_msg })
            .unwrap_or_else(|_| r#"{"error":"Internal server error"}"#.to_string());
        let headers = Headers::new();
        headers.set("Content-Type", "application/json; charset=utf-8")?;
        apply_cors(&headers)?;
        Ok(Response::builder()
            .with_status(self.status())
            .with_headers(headers)
            .fixed(body.into_bytes()))
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message())
    }
}

impl std::error::Error for AppError {}

impl From<worker::Error> for AppError {
    fn from(err: worker::Error) -> Self {
        Self::Internal(err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::Internal(err.to_string())
    }
}

impl From<url::ParseError> for AppError {
    fn from(err: url::ParseError) -> Self {
        Self::BadRequest(err.to_string())
    }
}
