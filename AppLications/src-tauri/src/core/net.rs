//! Shared HTTP layer: one pooled client, bounded retries with backoff, and a
//! per-host circuit breaker.
//!
//! Before this module every command built its own `reqwest::Client` with its own
//! timeout, so a dead provider cost 15 s × 3 attempts *per call* and a "Fix Lua"
//! click could stall for over a minute with no feedback. Now a host that fails
//! three times in a row is short-circuited for 30 s and the caller gets an
//! immediate `provider_unavailable` it can report honestly.

use serde::de::DeserializeOwned;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::error::{code, AppError, AppResult};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;
const BREAKER_THRESHOLD: u32 = 3;
const BREAKER_COOLDOWN: Duration = Duration::from_secs(30);
const MAX_BACKOFF_MS: u64 = 5_000;

static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

/// Process-wide HTTP client. Reusing one client keeps the TLS session cache and
/// the connection pool warm across commands.
pub fn client() -> &'static reqwest::Client {
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(concat!("Micah0xC/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .tcp_keepalive(Duration::from_secs(60))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

#[derive(Debug, Clone, Copy)]
pub struct RetryPolicy {
    pub attempts: u32,
    pub base_delay_ms: u64,
}

impl RetryPolicy {
    pub const fn new(attempts: u32, base_delay_ms: u64) -> Self {
        Self {
            attempts: if attempts == 0 { 1 } else { attempts },
            base_delay_ms,
        }
    }

    /// Metadata probes that must not hold a UI spinner for long.
    pub const FAST: Self = Self::new(2, 200);
    /// Default for API reads.
    pub const STANDARD: Self = Self::new(3, 400);
    /// Manifest lookups where a miss costs the user a whole install attempt.
    #[allow(dead_code)]
    pub const PATIENT: Self = Self::new(4, 700);
}

#[derive(Debug, Default, Clone, Copy)]
struct HostState {
    failures: u32,
    open_until: Option<Instant>,
}

static BREAKERS: OnceLock<Mutex<HashMap<String, HostState>>> = OnceLock::new();

fn breakers() -> &'static Mutex<HashMap<String, HostState>> {
    BREAKERS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn host_key(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_else(|| url.chars().take(48).collect())
}

fn breaker_guard(host: &str) -> AppResult<()> {
    let mut map = match breakers().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let Some(state) = map.get_mut(host) else {
        return Ok(());
    };
    match state.open_until {
        Some(until) if Instant::now() < until => {
            let wait = until.saturating_duration_since(Instant::now()).as_secs();
            Err(AppError::provider(format!(
                "{host} is not responding — retrying in {wait}s"
            )))
        }
        Some(_) => {
            // Cooldown elapsed: half-open, let one request through.
            state.open_until = None;
            state.failures = 0;
            Ok(())
        }
        None => Ok(()),
    }
}

fn note_success(host: &str) {
    let mut map = match breakers().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    map.remove(host);
}

fn note_failure(host: &str) {
    let mut map = match breakers().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let state = map.entry(host.to_string()).or_default();
    state.failures = state.failures.saturating_add(1);
    if state.failures >= BREAKER_THRESHOLD {
        state.open_until = Some(Instant::now() + BREAKER_COOLDOWN);
        state.failures = 0;
    }
}

/// Test/repair hook: forget every recorded failure.
#[allow(dead_code)]
pub fn reset_breakers() {
    let mut map = match breakers().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    map.clear();
}

fn is_transient_status(status: u16) -> bool {
    matches!(status, 408 | 425 | 429 | 500 | 502 | 503 | 504)
}

fn is_transient_error(err: &reqwest::Error) -> bool {
    err.is_timeout() || err.is_connect() || err.is_request()
}

/// Exponential backoff with deterministic jitter (no `rand` dependency).
fn backoff_delay(base_ms: u64, attempt: u32) -> Duration {
    let exp = base_ms.saturating_mul(1u64 << attempt.min(6));
    let capped = exp.min(MAX_BACKOFF_MS);
    let jitter_seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as u64)
        .unwrap_or(0);
    let jitter = jitter_seed % (capped / 4 + 1);
    Duration::from_millis(capped + jitter)
}

/// GET with retry + breaker. Returns the raw body on a 2xx response.
pub async fn get_bytes(url: &str, policy: RetryPolicy) -> AppResult<Vec<u8>> {
    let host = host_key(url);
    let mut last_error: Option<AppError> = None;

    for attempt in 0..policy.attempts {
        if attempt > 0 {
            tokio::time::sleep(backoff_delay(policy.base_delay_ms, attempt - 1)).await;
        }
        breaker_guard(&host)?;

        match client().get(url).send().await {
            Ok(response) => {
                let status = response.status();
                if status.is_success() {
                    match response.bytes().await {
                        Ok(body) => {
                            if body.len() > MAX_BODY_BYTES {
                                note_success(&host);
                                return Err(AppError::new(
                                    code::PARSE,
                                    format!("Response from {host} is implausibly large"),
                                )
                                .with_detail(format!("{} bytes", body.len())));
                            }
                            note_success(&host);
                            return Ok(body.to_vec());
                        }
                        Err(err) => {
                            note_failure(&host);
                            last_error = Some(AppError::from(err));
                        }
                    }
                } else if is_transient_status(status.as_u16()) {
                    note_failure(&host);
                    last_error = Some(AppError::http(status.as_u16(), url));
                } else {
                    // The server answered — it is up, the request is wrong.
                    note_success(&host);
                    return Err(AppError::http(status.as_u16(), url));
                }
            }
            Err(err) => {
                let transient = is_transient_error(&err);
                if transient {
                    note_failure(&host);
                }
                let mapped = AppError::from(err);
                let retryable = mapped.is_retryable();
                last_error = Some(mapped);
                if !transient || !retryable {
                    break;
                }
            }
        }
    }

    Err(last_error.unwrap_or_else(|| AppError::network(format!("{host} unreachable"))))
}

pub async fn get_text(url: &str, policy: RetryPolicy) -> AppResult<String> {
    let bytes = get_bytes(url, policy).await?;
    String::from_utf8(bytes).map_err(|_| {
        AppError::parse("Response body is not valid UTF-8").with_detail(super::error::redact_url(url))
    })
}

pub async fn get_json<T: DeserializeOwned>(url: &str, policy: RetryPolicy) -> AppResult<T> {
    let bytes = get_bytes(url, policy).await?;
    serde_json::from_slice(&bytes).map_err(|err| {
        AppError::parse("Unexpected response shape")
            .with_detail(format!("{} — {}", super::error::redact_url(url), err))
    })
}

/// Non-throwing liveness probe used before downloading a mirror URL.
pub async fn head_ok(url: &str) -> bool {
    if url.trim().is_empty() {
        return false;
    }
    let host = host_key(url);
    if breaker_guard(&host).is_err() {
        return false;
    }
    match client().head(url).send().await {
        Ok(response) => {
            if response.status().is_success() {
                note_success(&host);
                true
            } else {
                if is_transient_status(response.status().as_u16()) {
                    note_failure(&host);
                }
                false
            }
        }
        Err(_) => {
            note_failure(&host);
            false
        }
    }
}

/// Convenience for callers that want "the JSON or nothing" without propagating
/// an error (provider chains treat a miss as a fall-through, not a failure).
pub async fn get_json_optional<T: DeserializeOwned>(url: &str, policy: RetryPolicy) -> Option<T> {
    get_json(url, policy).await.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_key_extracts_host() {
        assert_eq!(host_key("https://api.steamcmd.net/v1/info/730"), "api.steamcmd.net");
        assert_eq!(host_key("http://depotbox.org/api"), "depotbox.org");
    }

    #[test]
    fn retry_policy_never_zero_attempts() {
        assert_eq!(RetryPolicy::new(0, 100).attempts, 1);
    }

    #[test]
    fn backoff_grows_and_caps() {
        let first = backoff_delay(100, 0);
        let third = backoff_delay(100, 3);
        assert!(third >= first);
        assert!(third.as_millis() <= (MAX_BACKOFF_MS as u128) * 2);
    }

    #[test]
    fn breaker_opens_after_threshold_and_clears() {
        reset_breakers();
        let host = "breaker.test";
        for _ in 0..BREAKER_THRESHOLD {
            note_failure(host);
        }
        assert!(breaker_guard(host).is_err());
        reset_breakers();
        assert!(breaker_guard(host).is_ok());
    }
}
