//! Structured error type shared by every command.
//!
//! The old code returned `Result<T, String>` everywhere, so the frontend could
//! only string-match to tell "Steam not found" from "network down". Commands now
//! return `AppError`, which serialises as `{ code, message, detail }` and lets
//! the UI branch on `code` without parsing prose.

use serde::Serialize;
use std::fmt;

pub type AppResult<T> = std::result::Result<T, AppError>;

/// Machine-readable error codes. Keep these stable — the frontend maps them to
/// user-facing text and retry policy.
pub mod code {
    pub const INVALID_INPUT: &str = "invalid_input";
    pub const STEAM_DIR_MISSING: &str = "steam_dir_missing";
    #[allow(dead_code)]
    pub const STEAM_DIR_INVALID: &str = "steam_dir_invalid";
    pub const LUA_MISSING: &str = "lua_missing";
    pub const NETWORK: &str = "network";
    pub const HTTP: &str = "http";
    pub const PROVIDER_UNAVAILABLE: &str = "provider_unavailable";
    pub const PARSE: &str = "parse";
    pub const IO: &str = "io";
    pub const NOT_FOUND: &str = "not_found";
    #[allow(dead_code)]
    pub const BUSY: &str = "busy";
    pub const INTERNAL: &str = "internal";
}

#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
}

impl AppError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            detail: None,
            status: None,
        }
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        let detail = detail.into();
        if !detail.trim().is_empty() {
            self.detail = Some(detail);
        }
        self
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(code::INVALID_INPUT, message)
    }

    pub fn steam_missing() -> Self {
        Self::new(
            code::STEAM_DIR_MISSING,
            "Steam directory not found. Select it in Settings first.",
        )
    }

    pub fn network(message: impl Into<String>) -> Self {
        Self::new(code::NETWORK, message)
    }

    pub fn provider(message: impl Into<String>) -> Self {
        Self::new(code::PROVIDER_UNAVAILABLE, message)
    }

    pub fn parse(message: impl Into<String>) -> Self {
        Self::new(code::PARSE, message)
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(code::IO, message)
    }

    pub fn http(status: u16, url: &str) -> Self {
        let mut err = Self::new(code::HTTP, format!("HTTP {status}"));
        err.status = Some(status);
        err.with_detail(redact_url(url))
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(code::INTERNAL, message)
    }

    /// True when retrying the same call could plausibly succeed.
    pub fn is_retryable(&self) -> bool {
        matches!(
            self.code.as_str(),
            code::NETWORK | code::PROVIDER_UNAVAILABLE | code::HTTP
        )
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.detail {
            Some(detail) => write!(f, "{} ({})", self.message, detail),
            None => write!(f, "{}", self.message),
        }
    }
}

impl std::error::Error for AppError {}

impl From<String> for AppError {
    fn from(value: String) -> Self {
        Self::internal(value)
    }
}

impl From<&str> for AppError {
    fn from(value: &str) -> Self {
        Self::internal(value)
    }
}

impl From<std::io::Error> for AppError {
    fn from(value: std::io::Error) -> Self {
        Self::new(code::IO, value.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(value: serde_json::Error) -> Self {
        Self::new(code::PARSE, value.to_string())
    }
}

impl From<reqwest::Error> for AppError {
    fn from(value: reqwest::Error) -> Self {
        if value.is_timeout() {
            Self::new(code::NETWORK, "Request timed out")
        } else if value.is_connect() {
            Self::new(code::NETWORK, "Cannot reach the server")
        } else {
            Self::new(code::NETWORK, value.to_string())
        }
    }
}

/// Strip query strings before an error reaches a log line or the UI.
pub fn redact_url(url: &str) -> String {
    match url.split_once('?') {
        Some((base, _)) => format!("{base}?…"),
        None => url.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn string_conversion_is_retryable_aware() {
        let err: AppError = "boom".to_string().into();
        assert_eq!(err.code, code::INTERNAL);
        assert!(!err.is_retryable());
        assert!(AppError::network("x").is_retryable());
        assert!(AppError::http(503, "https://a/b?token=secret").is_retryable());
    }

    #[test]
    fn http_error_redacts_query() {
        let err = AppError::http(404, "https://a/b?token=secret");
        assert_eq!(err.detail.as_deref(), Some("https://a/b?…"));
    }
}
