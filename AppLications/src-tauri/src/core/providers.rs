//! Provider chain with caching.
//!
//! Every external source the app trusts (steamcmd.net for live GIDs, the house
//! bundle / Lua / depot-key endpoints, steamtools.games as a fallback) is
//! reached through here. Callers get one answer plus the name of the source that
//! produced it, so reports can say "keys came from steamtools" instead of
//! silently pretending a partial repair was complete.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use super::cache;
use super::config;
use super::error::{code, AppError, AppResult};
use super::net::{self, RetryPolicy};

/// Live PICS data moves when a game ships an update; ten minutes is short
/// enough to notice and long enough that a multi-step repair uses one fetch.
pub const LIVE_GIDS_TTL_SECS: u64 = 600;
pub const BUNDLE_TTL_SECS: u64 = 300;
pub const DEPOT_KEYS_TTL_SECS: u64 = 3_600;

const NS_LIVE: &str = "live_gids";
const NS_BUNDLE: &str = "bundle";

// ==================== LIVE MANIFEST GIDS ====================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveGids {
    pub depots: Vec<(u32, String)>,
    /// Served from the disk cache.
    pub from_cache: bool,
    /// Served from a cache entry that is past its TTL because the network failed.
    pub stale: bool,
}

fn cache_key(appid: u32) -> String {
    appid.to_string()
}

/// Extract `(depot, public gid)` pairs from a steamcmd.net `/v1/info` body.
/// Tolerates GIDs encoded as numbers and depots with no public branch.
pub fn parse_steamcmd_depots(body: &serde_json::Value, appid: u32) -> Option<Vec<(u32, String)>> {
    let depots = body
        .get("data")?
        .get(appid.to_string())?
        .get("depots")?
        .as_object()?;

    let mut out: Vec<(u32, String)> = Vec::new();
    for (key, depot) in depots {
        let Ok(depot_id) = key.parse::<u32>() else {
            continue;
        };
        if depot_id == 0 {
            continue;
        }
        // A depot without a public branch (beta-only, DLC placeholder) must not
        // abort the whole parse — skip it and keep walking.
        let gid_value = depot
            .get("manifests")
            .and_then(|m| m.get("public"))
            .and_then(|p| p.get("gid"));
        let gid = match gid_value {
            Some(serde_json::Value::String(s)) => s.trim().to_string(),
            Some(serde_json::Value::Number(n)) => n.to_string(),
            _ => continue,
        };
        if !super::mapping::is_valid_gid(&gid) {
            continue;
        }
        out.push((depot_id, gid));
    }

    if out.is_empty() {
        return None;
    }
    out.sort_by_key(|(depot, _)| *depot);
    out.dedup_by_key(|(depot, _)| *depot);
    Some(out)
}

async fn fetch_live_gids_network(appid: u32) -> AppResult<Vec<(u32, String)>> {
    let url = format!("https://api.steamcmd.net/v1/info/{appid}");
    let body = net::get_json::<serde_json::Value>(&url, RetryPolicy::STANDARD).await?;
    parse_steamcmd_depots(&body, appid).ok_or_else(|| {
        AppError::new(
            code::NOT_FOUND,
            format!("steamcmd.net has no public manifests for AppID {appid}"),
        )
    })
}

/// Second source for live GIDs: the house bundle reports `live_gid` per depot.
/// Covers apps steamcmd.net does not expose and outages on that host.
async fn live_gids_from_bundle(appid: u32) -> Option<Vec<(u32, String)>> {
    let bundle = fetch_bundle(&config::micah_origin(), appid).await?;
    let mut out: Vec<(u32, String)> = bundle
        .mirrors
        .iter()
        .filter_map(|(depot, mirror)| {
            let id = depot.trim().parse::<u32>().ok().filter(|d| *d != 0)?;
            let gid = mirror.live_gid.trim();
            if !super::mapping::is_valid_gid(gid) {
                return None;
            }
            Some((id, gid.to_string()))
        })
        .collect();
    if out.is_empty() {
        return None;
    }
    out.sort_by_key(|(depot, _)| *depot);
    out.dedup_by_key(|(depot, _)| *depot);
    Some(out)
}

/// Current public GIDs per depot, cached.
///
/// Order of preference: fresh cache → steamcmd.net → house bundle → stale cache.
/// A stale hit is reported (`stale: true`) instead of thrown away, because an
/// outdated pin is still better than refusing to show the user anything.
pub async fn live_gids(appid: u32) -> AppResult<LiveGids> {
    if appid == 0 {
        return Err(AppError::invalid("AppID must be greater than zero"));
    }

    if let Some(cached) = cache::get_fresh::<LiveGids>(NS_LIVE, &cache_key(appid), LIVE_GIDS_TTL_SECS)
    {
        return Ok(LiveGids {
            depots: cached.depots,
            from_cache: true,
            stale: false,
        });
    }

    match fetch_live_gids_network(appid).await {
        Ok(depots) => {
            let value = LiveGids {
                depots,
                from_cache: false,
                stale: false,
            };
            cache::put(NS_LIVE, &cache_key(appid), &value);
            Ok(value)
        }
        Err(err) => {
            if let Some(depots) = live_gids_from_bundle(appid).await {
                let value = LiveGids {
                    depots,
                    from_cache: false,
                    stale: false,
                };
                cache::put(NS_LIVE, &cache_key(appid), &value);
                return Ok(value);
            }
            if let Some(stale) = cache::get::<LiveGids>(NS_LIVE, &cache_key(appid)) {
                return Ok(LiveGids {
                    depots: stale.depots,
                    from_cache: true,
                    stale: true,
                });
            }
            Err(err)
        }
    }
}

/// Manifest pins from `<origin>/api/manifests/<appid>`, validated at ingress.
pub async fn house_manifests(node_base: &str, appid: u32) -> Option<Vec<(u32, String)>> {
    let base = config::resolve_node_base(Some(node_base));
    let url = config::manifests_url(&base, appid);
    let body: serde_json::Value = net::get_json_optional(&url, RetryPolicy::STANDARD).await?;
    let rows = body.get("depots")?.as_array()?;
    let mut out: Vec<(u32, String)> = rows
        .iter()
        .filter_map(|row| {
            let depot = row
                .get("depot_id")
                .and_then(|v| {
                    v.as_str()
                        .and_then(|s| s.trim().parse::<u32>().ok())
                        .or_else(|| v.as_u64().and_then(|n| u32::try_from(n).ok()))
                })
                .filter(|d| *d != 0)?;
            let gid = row
                .get("manifest")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or_default();
            if super::mapping::is_valid_gid(gid) {
                Some((depot, gid.to_string()))
            } else {
                None
            }
        })
        .collect();
    if out.is_empty() {
        return None;
    }
    out.sort_by_key(|(depot, _)| *depot);
    out.dedup_by_key(|(depot, _)| *depot);
    Some(out)
}

// ==================== HOUSE BUNDLE ====================

#[derive(Debug, Clone, Deserialize, Serialize)]
#[allow(dead_code)]
pub struct BundleDepot {
    pub depot_id: String,
    pub depot_key: Option<String>,
    pub manifest: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[allow(dead_code)]
pub struct BundleMirror {
    pub live_gid: String,
    /// GID mà file thật sự thuộc về. Khác `live_gid` khi server chéo sang bản
    /// vault cũ hơn; thiếu trường này thì coi như bằng `live_gid`.
    #[serde(default)]
    pub manifest_gid: Option<String>,
    pub mirror_url: String,
    pub mirror_ok: bool,
}

impl BundleMirror {
    /// GID để đặt tên `{depot}_{gid}.manifest` và để pin vào Lua.
    ///
    /// Không dùng `live_gid` trần: với depot đã pin, server trả file của bản
    /// pin còn steamcmd.net trả GID mới hơn — đặt tên theo GID mới sẽ ra file
    /// sai tên và pin sai, Steam trả 401.
    pub fn file_gid(&self) -> &str {
        match self.manifest_gid.as_deref() {
            Some(gid) if !gid.trim().is_empty() => gid.trim(),
            _ => self.live_gid.trim(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[allow(dead_code)]
pub struct BundlePayload {
    /// A partial bundle (no depots, no mirrors) is still useful — every field
    /// defaults so one missing key never fails the whole parse.
    #[serde(default)]
    pub appid: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub lua: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub depots: Vec<BundleDepot>,
    #[serde(default)]
    pub mirrors: HashMap<String, BundleMirror>,
}

impl BundlePayload {
    /// Depots with a usable 64-hex key.
    pub fn keys(&self) -> Vec<(u32, String)> {
        self.depots
            .iter()
            .filter_map(|depot| {
                let id = depot.depot_id.trim().parse::<u32>().ok().filter(|d| *d != 0)?;
                let key = depot.depot_key.as_deref()?.trim().to_ascii_lowercase();
                if key.len() == 64 && key.chars().all(|c| c.is_ascii_hexdigit()) {
                    Some((id, key))
                } else {
                    None
                }
            })
            .collect()
    }

}

/// Single round-trip bundle (lua + depots + mirrors). Cached for five minutes.
/// Never throws: `None` means "the bundle is unavailable", which callers treat
/// as a fall-through to the per-endpoint providers.
pub async fn fetch_bundle(node_base: &str, appid: u32) -> Option<BundlePayload> {
    let base = config::resolve_node_base(Some(node_base));
    let key = format!("{}_{}", base.replace(['/', ':'], "_"), appid);
    if let Some(cached) = cache::get_fresh::<BundlePayload>(NS_BUNDLE, &key, BUNDLE_TTL_SECS) {
        return Some(cached);
    }

    let url = config::bundle_url(&base, appid);
    let body: serde_json::Value = net::get_json_optional(&url, RetryPolicy::STANDARD).await?;

    let lua = body
        .get("lua")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let depots: Vec<BundleDepot> = body
        .get("depots")
        .and_then(|v| v.as_array())
        .map(|rows| {
            rows.iter()
                .filter_map(|row| {
                    let depot_id = row.get("depot_id")?.as_str()?.to_string();
                    depot_id.trim().parse::<u32>().ok().filter(|d| *d != 0)?;
                    let manifest = row
                        .get("manifest")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .unwrap_or_default();
                    Some(BundleDepot {
                        depot_id,
                        depot_key: row
                            .get("depot_key")
                            .and_then(|v| v.as_str())
                            .map(str::to_string),
                        manifest: if super::mapping::is_valid_gid(manifest) {
                            Some(manifest.to_string())
                        } else {
                            None
                        },
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let mirrors: HashMap<String, BundleMirror> = body
        .get("mirrors")
        .and_then(|v| v.as_object())
        .map(|map| {
            map.iter()
                .filter_map(|(k, v)| {
                    Some((
                        k.clone(),
                        BundleMirror {
                            live_gid: v.get("live_gid")?.as_str()?.to_string(),
                            manifest_gid: v
                                .get("manifest_gid")
                                .and_then(|x| x.as_str())
                                .map(str::trim)
                                .filter(|gid| super::mapping::is_valid_gid(gid))
                                .map(str::to_string),
                            mirror_url: v
                                .get("mirror_url")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .to_string(),
                            mirror_ok: v.get("mirror_ok").and_then(|x| x.as_bool()).unwrap_or(false),
                        },
                    ))
                })
                .collect()
        })
        .unwrap_or_default();

    let payload = BundlePayload {
        appid: body
            .get("appid")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        name: body
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        lua,
        token: body
            .get("token")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        depots,
        mirrors,
    };

    cache::put(NS_BUNDLE, &key, &payload);
    Some(payload)
}

// ==================== LUA TEXT ====================

/// Where a Lua body came from. Reported in repair steps so a partial fix is
/// never mistaken for a complete one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LuaSource {
    Bundle,
    NodeLua,
    SteamTools,
    HouseApi,
}

impl LuaSource {
    pub fn label(self) -> &'static str {
        match self {
            Self::Bundle => "house bundle",
            Self::NodeLua => "micah-lua (lua endpoint)",
            Self::SteamTools => "steamtools.games",
            Self::HouseApi => "micah lua API",
        }
    }
}

fn looks_like_lua(text: &str) -> bool {
    let trimmed = text.trim();
    !trimmed.is_empty()
        && !trimmed.starts_with('<')
        && (trimmed.contains("addappid(") || trimmed.contains("setManifestid("))
}

async fn node_lua(base: &str, appid: u32) -> Option<String> {
    let text = net::get_text(&config::lua_url(base, appid), RetryPolicy::STANDARD)
        .await
        .ok()?;
    if looks_like_lua(&text) {
        Some(text)
    } else {
        None
    }
}

pub async fn steamtools_lua(appid: u32) -> Option<String> {
    let url = format!("https://steamtools.games/api/files/{appid}/lua");
    let text = net::get_text(&url, RetryPolicy::FAST).await.ok()?;
    if looks_like_lua(&text) {
        Some(text)
    } else {
        None
    }
}

async fn house_api_lua(appid: u32) -> Option<String> {
    let text = net::get_text(&config::standalone_lua_url(appid), RetryPolicy::FAST)
        .await
        .ok()?;
    if looks_like_lua(&text) {
        Some(text)
    } else {
        None
    }
}

/// Pull a Lua body from the first provider that answers with real Lua.
pub async fn lua_text(
    appid: u32,
    node_base: &str,
    bundle: Option<&BundlePayload>,
) -> Option<(String, LuaSource)> {
    if let Some(lua) = bundle.and_then(|b| b.lua.as_deref()) {
        if looks_like_lua(lua) {
            return Some((lua.to_string(), LuaSource::Bundle));
        }
    }
    if let Some(text) = node_lua(node_base, appid).await {
        return Some((text, LuaSource::NodeLua));
    }
    if let Some(text) = steamtools_lua(appid).await {
        return Some((text, LuaSource::SteamTools));
    }
    if let Some(text) = house_api_lua(appid).await {
        return Some((text, LuaSource::HouseApi));
    }
    None
}

// ==================== DEPOT KEYS (JSON endpoints) ====================

/// Keys from `<origin>/api/public/depots/<appid>`. Cached for an hour — keys
/// change when a game adds depots, not per launch.
pub async fn node_depot_keys(node_base: &str, appid: u32) -> Vec<(u32, String)> {
    let base = config::resolve_node_base(Some(node_base));
    let key = format!("{}_{}", base.replace(['/', ':'], "_"), appid);
    if let Some(cached) = cache::get_fresh::<Vec<(u32, String)>>("depot_keys", &key, DEPOT_KEYS_TTL_SECS)
    {
        return cached;
    }

    let url = config::depot_keys_url(&base, appid);
    let Some(body) = net::get_json_optional::<serde_json::Value>(&url, RetryPolicy::STANDARD).await
    else {
        return Vec::new();
    };

    let mut out: Vec<(u32, String)> = Vec::new();
    let rows = body
        .get("depots")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    for row in rows {
        let depot = row
            .get("depot_id")
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.trim().parse::<u32>().ok())
                    .or_else(|| v.as_u64().and_then(|n| u32::try_from(n).ok()))
            })
            .filter(|d| *d != 0);
        let key = row
            .get("depot_key")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        if let Some(depot) = depot {
            if key.len() == 64 && key.chars().all(|c| c.is_ascii_hexdigit()) {
                out.push((depot, key));
            }
        }
    }
    out.sort_by_key(|(depot, _)| *depot);
    if !out.is_empty() {
        cache::put("depot_keys", &key, &out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steamcmd_body(appid: u32, depots: &str) -> serde_json::Value {
        serde_json::from_str(&format!(
            r#"{{"data":{{"{appid}":{{"depots":{depots}}}}}}}"#
        ))
        .unwrap()
    }

    #[test]
    fn parses_public_gids_and_skips_junk() {
        let body = steamcmd_body(
            730,
            r#"{"731":{"manifests":{"public":{"gid":"1234567890"}}},
                "732":{"manifests":{"public":{"gid":987654321}}},
                "733":{"manifests":{"public":{"gid":"0"}}},
                "734":{"manifests":{"public":{"gid":"abc"}}},
                "735":{"manifests":{"beta":{"gid":"42"}}},
                "0":{"manifests":{"public":{"gid":"11"}}}}"#,
        );
        let pairs = parse_steamcmd_depots(&body, 730).unwrap();
        assert_eq!(
            pairs,
            vec![
                (731, "1234567890".to_string()),
                (732, "987654321".to_string())
            ]
        );
    }

    #[test]
    fn missing_appid_returns_none() {
        let body = steamcmd_body(1, r#"{"2":{"manifests":{"public":{"gid":"5"}}}}"#);
        assert!(parse_steamcmd_depots(&body, 730).is_none());
    }

    #[test]
    fn bundle_keys_rejects_short_keys() {
        let payload: BundlePayload = serde_json::from_str(
            r#"{"appid":"1","name":"x","depots":[
                {"depot_id":"10","depot_key":"abcd"},
                {"depot_id":"11","depot_key":"0000000000000000000000000000000000000000000000000000000000000000"}
            ]}"#,
        )
        .unwrap();
        let keys = payload.keys();
        assert_eq!(keys.len(), 1);
        assert_eq!(keys[0].0, 11);
    }
}
