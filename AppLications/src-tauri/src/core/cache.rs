//! Small TTL disk cache.
//!
//! Every command used to hit steamcmd.net / the house API on its own, so a
//! single "Fix Lua" click produced three or four identical live-GID lookups.
//! One cache with an explicit TTL kills that class of bug: callers ask for data,
//! the layer decides whether it is fresh enough to trust.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// `%LOCALAPPDATA%\Micah0xC\cache`, falling back to the temp dir.
pub fn cache_dir() -> PathBuf {
    if let Ok(base) = std::env::var("LOCALAPPDATA") {
        if !base.trim().is_empty() {
            return PathBuf::from(base).join("Micah0xC").join("cache");
        }
    }
    std::env::temp_dir().join("Micah0xC").join("cache")
}

/// Only `[A-Za-z0-9_-]` survives. Dots are folded too: a key comes from a URL
/// param, and `..` must never survive into a path component.
fn safe_component(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "entry".to_string()
    } else {
        cleaned
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct Envelope<T> {
    stored_at: u64,
    value: T,
}

fn entry_path(namespace: &str, key: &str) -> PathBuf {
    cache_dir()
        .join(safe_component(namespace))
        .join(format!("{}.json", safe_component(key)))
}

/// Read a cached value regardless of age.
pub fn get<T: DeserializeOwned>(namespace: &str, key: &str) -> Option<T> {
    let path = entry_path(namespace, key);
    let raw = std::fs::read_to_string(path).ok()?;
    let envelope: Envelope<T> = serde_json::from_str(&raw).ok()?;
    Some(envelope.value)
}

/// Read a cached value only when it is younger than `ttl_secs`.
pub fn get_fresh<T: DeserializeOwned>(namespace: &str, key: &str, ttl_secs: u64) -> Option<T> {
    let path = entry_path(namespace, key);
    let raw = std::fs::read_to_string(path).ok()?;
    let envelope: Envelope<T> = serde_json::from_str(&raw).ok()?;
    if now_secs().saturating_sub(envelope.stored_at) > ttl_secs {
        return None;
    }
    Some(envelope.value)
}

/// Age of the cached entry in seconds, if present and readable.
#[allow(dead_code)]
pub fn age_secs(namespace: &str, key: &str) -> Option<u64> {
    let path = entry_path(namespace, key);
    let raw = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let stored_at = value.get("stored_at")?.as_u64()?;
    Some(now_secs().saturating_sub(stored_at))
}

/// Write atomically (temp file + rename) so a crash mid-write cannot leave a
/// half-parsed JSON file behind for the next run.
pub fn put<T: Serialize>(namespace: &str, key: &str, value: &T) -> Option<()> {
    let path = entry_path(namespace, key);
    let dir = path.parent()?;
    std::fs::create_dir_all(dir).ok()?;
    let envelope = Envelope {
        stored_at: now_secs(),
        value,
    };
    let body = serde_json::to_vec(&envelope).ok()?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &body).ok()?;
    std::fs::rename(&tmp, &path).ok()?;
    Some(())
}

/// Remove one entry (used when a caller learns the cached value is wrong).
#[allow(dead_code)]
pub fn drop_entry(namespace: &str, key: &str) {
    let _ = std::fs::remove_file(entry_path(namespace, key));
}

/// Delete every file in a namespace older than `max_age_secs`.
pub fn prune(namespace: &str, max_age_secs: u64) {
    let dir = cache_dir().join(safe_component(namespace));
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    let cutoff = now_secs().saturating_sub(max_age_secs);
    for entry in entries.flatten() {
        let path = entry.path();
        let is_json = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e == "json")
            .unwrap_or(false);
        if !is_json {
            // Sweep abandoned temp files too.
            let _ = std::fs::remove_file(&path);
            continue;
        }
        let stored_at = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|v| v.get("stored_at").and_then(|s| s.as_u64()))
            .unwrap_or(0);
        if stored_at < cutoff {
            let _ = std::fs::remove_file(&path);
        }
    }
}

/// Startup sweep. Live data goes stale after ten minutes but the files are
/// kept as an outage fallback, so prune on a much longer horizon than the TTL.
pub fn prune_all() {
    const WEEK: u64 = 7 * 24 * 3600;
    const MONTH: u64 = 30 * 24 * 3600;
    prune("live_gids", WEEK);
    prune("bundle", WEEK);
    prune("depot_keys", MONTH);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_component_strips_path_separators() {
        assert_eq!(safe_component("../../etc/passwd"), "______etc_passwd");
        assert_eq!(safe_component(""), "entry");
        assert_eq!(safe_component("730"), "730");
    }

    #[test]
    fn roundtrip_and_ttl() {
        let ns = format!("test_{}", now_secs());
        put(&ns, "k", &vec![(1u32, "2".to_string())]);
        let hit: Option<Vec<(u32, String)>> = get_fresh(&ns, "k", 60);
        assert_eq!(hit.map(|v| v.len()), Some(1));
        let miss: Option<Vec<(u32, String)>> = get_fresh(&ns, "k", 0);
        assert!(miss.is_some(), "age 0 is still within a 0s window");
        drop_entry(&ns, "k");
        let gone: Option<Vec<(u32, String)>> = get(&ns, "k");
        assert!(gone.is_none());
    }
}
