//! Depot mapping — the single source of truth for "can this game install?".
//!
//! The old code recomputed depot state in six places (`install_status`,
//! `check_install_ready`, `prepare_install`, `seed_manifests`, `fix_lua`,
//! `auto_fix_download`) and each copy answered a slightly different question.
//! That is why the UI could report READY for a game Steam then 401'd: nothing
//! compared the GID pinned in the Lua against the GID actually cached on disk.
//!
//! `DepotMapping::build` is pure — it takes the four inputs that matter and
//! returns every per-depot verdict once. Everything downstream reads this.

use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

/// Manifest GIDs are decimal digits. `0`, empty and anything non-numeric is
/// junk that makes Steam answer 401, so it never counts as usable.
pub fn is_valid_gid(gid: &str) -> bool {
    let gid = gid.trim();
    !gid.is_empty() && gid != "0" && gid.chars().all(|c| c.is_ascii_digit())
}

/// What Steam will actually request for one depot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DepotVerdict {
    /// Key present, and the GID Steam will request is in depotcache.
    Ready,
    /// The pinned GID is stale: the live GID is cached instead. Refresh pins.
    PinStale,
    /// Nothing usable in depotcache.
    Missing,
    /// No decryption key in the Lua — content stays locked either way.
    NoKey,
}

impl DepotVerdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::PinStale => "pin_stale",
            Self::Missing => "missing",
            Self::NoKey => "no_key",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DepotRow {
    pub depot_id: u32,
    pub live_gid: String,
    /// GID pinned in `G-<appid>.lua` (`setManifestid`), empty when unpinned.
    pub lua_gid: String,
    /// The GID Steam will request: the pin when present, else the live GID.
    pub effective_gid: String,
    pub key_present: bool,
    /// depotcache holds `<depot>_<effective_gid>.manifest`.
    pub cached_effective: bool,
    /// depotcache holds `<depot>_<live_gid>.manifest`.
    pub cached_live: bool,
    pub cached_gids: Vec<String>,
    pub verdict: DepotVerdict,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DepotMapping {
    pub appid: u32,
    pub lua_present: bool,
    /// True when live GIDs came from the cache instead of the network.
    pub live_from_cache: bool,
    /// Aggregate state word: READY / PARTIAL / MISSING_MANIFEST / STALE_PIN /
    /// NO_KEY / NO_LIVE.
    pub state: String,
    pub depots: Vec<DepotRow>,
    pub counts: BTreeMap<String, u32>,
}

impl DepotMapping {
    /// Build the map from already-resolved inputs. No I/O.
    pub fn build(
        appid: u32,
        lua_present: bool,
        lua_pins: &HashMap<u32, String>,
        keyed: &HashSet<u32>,
        cached: &HashMap<u32, Vec<String>>,
        live: &[(u32, String)],
        live_from_cache: bool,
    ) -> Self {
        let mut depots: Vec<DepotRow> = Vec::with_capacity(live.len());

        for (depot_id, live_gid) in live {
            let lua_gid = lua_pins
                .get(depot_id)
                .map(|g| g.trim().to_string())
                .filter(|g| is_valid_gid(g))
                .unwrap_or_default();
            let effective_gid = if lua_gid.is_empty() {
                live_gid.clone()
            } else {
                lua_gid.clone()
            };

            let cached_gids = cached.get(depot_id).cloned().unwrap_or_default();
            let cached_effective = cached_gids.iter().any(|g| g == &effective_gid);
            let cached_live = cached_gids.iter().any(|g| g == live_gid);
            let key_present = keyed.contains(depot_id);

            let verdict = if !key_present {
                DepotVerdict::NoKey
            } else if cached_effective {
                DepotVerdict::Ready
            } else if !lua_gid.is_empty() && lua_gid != *live_gid && cached_live {
                // The pin points at an old build while the live manifest sits
                // in depotcache. Steam will request the pinned (uncached) GID
                // and answer 401 — refresh the pins.
                DepotVerdict::PinStale
            } else {
                DepotVerdict::Missing
            };

            depots.push(DepotRow {
                depot_id: *depot_id,
                live_gid: live_gid.clone(),
                lua_gid,
                effective_gid,
                key_present,
                cached_effective,
                cached_live,
                cached_gids,
                verdict,
            });
        }

        depots.sort_by_key(|row| row.depot_id);

        let mut counts: BTreeMap<String, u32> = BTreeMap::new();
        for verdict in [
            DepotVerdict::Ready,
            DepotVerdict::PinStale,
            DepotVerdict::Missing,
            DepotVerdict::NoKey,
        ] {
            counts.insert(verdict.as_str().to_string(), 0);
        }
        for row in &depots {
            *counts.entry(row.verdict.as_str().to_string()).or_insert(0) += 1;
        }

        let total = depots.len() as u32;
        let count = |key: &str| *counts.get(key).unwrap_or(&0);
        let state = if total == 0 {
            "NO_LIVE"
        } else if count("no_key") == total {
            "NO_KEY"
        } else if count("ready") == total {
            "READY"
        } else if count("missing") == total {
            "MISSING_MANIFEST"
        } else if count("pin_stale") == total {
            "STALE_PIN"
        } else if count("ready") == 0 && count("missing") == 0 {
            "STALE_PIN"
        } else {
            "PARTIAL"
        };

        Self {
            appid,
            lua_present,
            live_from_cache,
            state: state.to_string(),
            depots,
            counts,
        }
    }

    /// A game is installable only when the Lua exists and every depot is ready.
    pub fn is_ready(&self) -> bool {
        self.lua_present && self.state == "READY"
    }

    /// Human-readable reasons the game is not installable yet. Empty when ready.
    pub fn blockers(&self) -> Vec<String> {
        let mut out = Vec::new();
        if !self.lua_present {
            out.push(format!(
                "G-{}.lua not found — import the Lua script first",
                self.appid
            ));
        }
        for row in &self.depots {
            match row.verdict {
                DepotVerdict::Ready => {}
                DepotVerdict::NoKey => out.push(format!(
                    "depot {} has no decryption key in the Lua — content stays locked",
                    row.depot_id
                )),
                DepotVerdict::PinStale => out.push(format!(
                    "depot {} pins an outdated manifest ({} vs live {}) — refresh manifests",
                    row.depot_id, row.lua_gid, row.live_gid
                )),
                DepotVerdict::Missing => out.push(format!(
                    "no cached manifest for depot {} (live GID {})",
                    row.depot_id, row.live_gid
                )),
            }
        }
        out
    }

    /// Depots whose pinned GID must be rewritten to the live GID.
    #[allow(dead_code)]
    pub fn stale_pins(&self) -> Vec<(u32, String)> {
        self.depots
            .iter()
            .filter(|row| row.verdict == DepotVerdict::PinStale)
            .map(|row| (row.depot_id, row.live_gid.clone()))
            .collect()
    }

    /// Depots with no usable manifest on disk (missing or stale pin).
    #[allow(dead_code)]
    pub fn needs_manifest(&self) -> Vec<u32> {
        self.depots
            .iter()
            .filter(|row| !row.cached_effective)
            .map(|row| row.depot_id)
            .collect()
    }

    #[allow(dead_code)]
    pub fn missing_depots(&self) -> Vec<u32> {
        self.depots
            .iter()
            .filter(|row| row.verdict == DepotVerdict::Missing)
            .map(|row| row.depot_id)
            .collect()
    }

    #[allow(dead_code)]
    pub fn no_key_depots(&self) -> Vec<u32> {
        self.depots
            .iter()
            .filter(|row| row.verdict == DepotVerdict::NoKey)
            .map(|row| row.depot_id)
            .collect()
    }
}

/// One directory pass over `<steam>/depotcache`, keyed by depot.
///
/// The previous implementation re-read the whole directory once per depot, so a
/// 40-depot game with 500 cached manifests performed 20 000 directory entries
/// per status call. This is a single pass.
pub fn scan_depotcache(dir: &Path) -> HashMap<u32, Vec<String>> {
    let mut out: HashMap<u32, Vec<String>> = HashMap::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(stem) = name.strip_suffix(".manifest") else {
            continue;
        };
        let Some((depot_raw, gid_raw)) = stem.split_once('_') else {
            continue;
        };
        let Ok(depot_id) = depot_raw.parse::<u32>() else {
            continue;
        };
        if depot_id == 0 || !is_valid_gid(gid_raw) {
            continue;
        }
        // Zero-byte files are failed downloads — never count them as cached.
        let non_empty = entry.metadata().map(|m| m.len() > 0).unwrap_or(false);
        if !non_empty {
            continue;
        }
        let gids = out.entry(depot_id).or_default();
        if !gids.iter().any(|g| g == gid_raw) {
            gids.push(gid_raw.to_string());
        }
    }
    for gids in out.values_mut() {
        gids.sort();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pins(pairs: &[(u32, &str)]) -> HashMap<u32, String> {
        pairs
            .iter()
            .map(|(d, g)| (*d, g.to_string()))
            .collect()
    }

    fn keyed(ids: &[u32]) -> HashSet<u32> {
        ids.iter().copied().collect()
    }

    fn cached(pairs: &[(u32, &[&str])]) -> HashMap<u32, Vec<String>> {
        pairs
            .iter()
            .map(|(d, gids)| (*d, gids.iter().map(|g| g.to_string()).collect()))
            .collect()
    }

    fn live(pairs: &[(u32, &str)]) -> Vec<(u32, String)> {
        pairs
            .iter()
            .map(|(d, g)| (*d, g.to_string()))
            .collect()
    }

    #[test]
    fn all_ready_when_pin_is_cached() {
        let map = DepotMapping::build(
            730,
            true,
            &pins(&[(1, "100")]),
            &keyed(&[1]),
            &cached(&[(1, &["100"])]),
            &live(&[(1, "100")]),
            false,
        );
        assert_eq!(map.state, "READY");
        assert!(map.is_ready());
        assert!(map.blockers().is_empty());
    }

    #[test]
    fn stale_pin_detected_when_only_live_gid_cached() {
        // Lua pins 100, Steam now serves 200, depotcache has 200.
        // Old code called this READY; Steam would 401 on the pinned 100.
        let map = DepotMapping::build(
            730,
            true,
            &pins(&[(1, "100")]),
            &keyed(&[1]),
            &cached(&[(1, &["200"])]),
            &live(&[(1, "200")]),
            false,
        );
        assert_eq!(map.state, "STALE_PIN");
        assert!(!map.is_ready());
        assert_eq!(map.stale_pins(), vec![(1, "200".to_string())]);
    }

    #[test]
    fn missing_key_wins_over_cache() {
        let map = DepotMapping::build(
            730,
            true,
            &HashMap::new(),
            &keyed(&[]),
            &cached(&[(1, &["100"])]),
            &live(&[(1, "100")]),
            false,
        );
        assert_eq!(map.state, "NO_KEY");
        assert_eq!(map.no_key_depots(), vec![1]);
    }

    #[test]
    fn unpinned_depot_falls_back_to_live_gid() {
        let map = DepotMapping::build(
            730,
            true,
            &HashMap::new(),
            &keyed(&[1]),
            &cached(&[(1, &["100"])]),
            &live(&[(1, "100")]),
            false,
        );
        assert_eq!(map.depots[0].effective_gid, "100");
        assert_eq!(map.state, "READY");
    }

    #[test]
    fn no_live_data_is_reported_not_guessed() {
        let map = DepotMapping::build(730, true, &HashMap::new(), &keyed(&[]), &cached(&[]), &[], false);
        assert_eq!(map.state, "NO_LIVE");
        assert!(!map.is_ready());
    }

    #[test]
    fn junk_gid_is_never_usable() {
        assert!(!is_valid_gid("0"));
        assert!(!is_valid_gid(""));
        assert!(!is_valid_gid("12ab"));
        assert!(is_valid_gid("3106235381077599058"));
    }

    #[test]
    fn depotcache_scan_ignores_empty_and_junk_files() {
        let dir = std::env::temp_dir().join(format!(
            "micah_map_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("100_555.manifest"), b"xx").unwrap();
        std::fs::write(dir.join("100_666.manifest"), b"").unwrap();
        std::fs::write(dir.join("100_junk.manifest"), b"xx").unwrap();
        std::fs::write(dir.join("notes.txt"), b"xx").unwrap();
        let scan = scan_depotcache(&dir);
        assert_eq!(scan.get(&100), Some(&vec!["555".to_string()]));
        assert_eq!(scan.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
