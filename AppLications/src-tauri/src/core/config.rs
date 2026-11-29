//! Endpoint resolution, in one place.
//!
//! The app shipped with three competing notions of "the house API base":
//! `.env` carried `MICAH_LUA_API_BASE=…/api/micah/lua` (lowercase), the Rust
//! default was `…/api/Micah/lua` (capital M), and `MICAH_LUA_BASE` — which every
//! bundle/depot/mirror call actually needs — was never set at all. Every lookup
//! now goes through this module so there is exactly one answer.

/// Production origin of the house Micah Lua API.
const DEFAULT_ORIGIN: &str = "https://micah-lua.vercel.app";

/// Path suffixes a full `MICAH_LUA_API_BASE` value may carry. Stripping them
/// turns a full endpoint back into the origin the other endpoints hang off.
const KNOWN_SUFFIXES: [&str; 3] = ["/api/micah/lua", "/api/micah/bundle", "/api/micah"];

fn normalize(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

fn env_value(key: &str) -> Option<String> {
    dotenvy::dotenv().ok();
    std::env::var(key)
        .ok()
        .map(|v| normalize(&v))
        .filter(|v| !v.is_empty())
}

/// Origin (`scheme://host[:port]`) of the house API. Never carries a path.
pub fn micah_origin() -> String {
    if let Some(base) = env_value("MICAH_LUA_BASE") {
        return strip_known_suffix(&base);
    }
    if let Some(api) = env_value("MICAH_LUA_API_BASE") {
        return strip_known_suffix(&api);
    }
    DEFAULT_ORIGIN.to_string()
}

fn strip_known_suffix(base: &str) -> String {
    let lower = base.to_ascii_lowercase();
    for suffix in KNOWN_SUFFIXES {
        if lower.ends_with(suffix) {
            return base[..base.len() - suffix.len()].trim_end_matches('/').to_string();
        }
    }
    base.to_string()
}

/// Full Lua endpoint (`…/api/Micah/lua`).
pub fn micah_lua_api_base() -> String {
    format!("{}/api/Micah/lua", micah_origin())
}

/// Effective base for bundle / depot / mirror calls. An explicit argument from
/// the frontend wins, otherwise the env value, otherwise production.
pub fn resolve_node_base(explicit: Option<&str>) -> String {
    match explicit.map(str::trim).filter(|s| !s.is_empty()) {
        Some(base) => strip_known_suffix(&normalize(base)),
        None => micah_origin(),
    }
}

/// URL of the single-call bundle endpoint.
pub fn bundle_url(base: &str, appid: u32) -> String {
    format!("{}/api/Micah/bundle/{appid}", base.trim_end_matches('/'))
}

/// URL of the raw Lua endpoint.
pub fn lua_url(base: &str, appid: u32) -> String {
    format!("{}/api/Micah/lua/{appid}", base.trim_end_matches('/'))
}

/// URL of the public depot-key endpoint.
pub fn depot_keys_url(base: &str, appid: u32) -> String {
    format!("{}/api/public/depots/{appid}", base.trim_end_matches('/'))
}

/// URL of the manifest GID endpoint.
pub fn manifests_url(base: &str, appid: u32) -> String {
    format!("{}/api/manifests/{appid}", base.trim_end_matches('/'))
}

/// URL of the standalone Lua API (used when the origin is unreachable).
pub fn standalone_lua_url(appid: u32) -> String {
    format!("{}/{appid}", micah_lua_api_base())
}

/// Snapshot shown in the UI's diagnostics panel so a support report can see
/// which endpoints this build actually talks to.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeEndpoints {
    pub origin: String,
    pub lua_api: String,
    pub bundle: String,
    pub depot_keys: String,
    pub manifests: String,
    pub steamcmd: String,
    pub version: String,
}

pub fn endpoints() -> RuntimeEndpoints {
    let origin = micah_origin();
    RuntimeEndpoints {
        lua_api: micah_lua_api_base(),
        bundle: bundle_url(&origin, 0).replace("/0", "/{appid}"),
        depot_keys: depot_keys_url(&origin, 0).replace("/0", "/{appid}"),
        manifests: manifests_url(&origin, 0).replace("/0", "/{appid}"),
        steamcmd: "https://api.steamcmd.net/v1/info/{appid}".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        origin,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_endpoint_strips_to_origin() {
        assert_eq!(
            strip_known_suffix("https://micah-lua.vercel.app/api/micah/lua"),
            "https://micah-lua.vercel.app"
        );
        assert_eq!(
            strip_known_suffix("https://micah-lua.vercel.app/api/Micah"),
            "https://micah-lua.vercel.app"
        );
        assert_eq!(
            strip_known_suffix("https://micah-lua.vercel.app"),
            "https://micah-lua.vercel.app"
        );
    }

    #[test]
    fn normalize_adds_scheme_and_trims_slash() {
        assert_eq!(normalize("micah-lua.vercel.app/"), "https://micah-lua.vercel.app");
        assert_eq!(normalize("  "), "");
    }

    #[test]
    fn urls_are_built_without_double_slashes() {
        let base = "https://micah-lua.vercel.app/";
        assert_eq!(
            bundle_url(base, 730),
            "https://micah-lua.vercel.app/api/Micah/bundle/730"
        );
        assert_eq!(
            lua_url(base, 730),
            "https://micah-lua.vercel.app/api/Micah/lua/730"
        );
        assert_eq!(
            depot_keys_url(base, 730),
            "https://micah-lua.vercel.app/api/public/depots/730"
        );
    }
}
