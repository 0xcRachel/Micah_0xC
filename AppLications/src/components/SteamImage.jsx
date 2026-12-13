import React, { useMemo, useState } from 'react';

/**
 * Steam image helpers shared by search, the game card and the preview modal.
 *
 * The Rust backend normally supplies the exact store header (including the
 * hashed path for newer apps). The candidate chain below covers older apps,
 * regional CDN failures and DLC/tools whose un-hashed static paths do not
 * exist. Ordering matters: the sharpest asset that fits the slot comes first,
 * so a card never lands on a 231x87 thumbnail or a square logo.
 */
export const STEAM_STORE_HOSTS = [
  'https://shared.akamai.steamstatic.com',
  'https://shared.cloudflare.steamstatic.com',
  'https://shared.fastly.steamstatic.com',
];

export const STEAM_LEGACY_HOSTS = [
  'https://cdn.cloudflare.steamstatic.com',
  'https://cdn.akamai.steamstatic.com',
  'https://cdn.fastly.steamstatic.com',
];

// Newest→oldest, sharpest→smallest. `library_*` assets are what the current
// Steam client itself renders; `capsule_231x87` / `logo` are last resorts.
const ASSETS_BY_VARIANT = {
  // 54x30 search rows: landscape, tiny — header crops least.
  thumb: [
    'header.jpg',
    'library_hero.jpg',
    'capsule_616x353.jpg',
    'library_600x900.jpg',
    'hero_capsule.jpg',
    'capsule_231x87.jpg',
    'logo.png',
  ],
  // 185x172 game card: portrait-ish — the 600x900 library cover is sharpest.
  card: [
    'library_600x900_2x.jpg',
    'library_600x900.jpg',
    'header.jpg',
    'library_hero.jpg',
    'capsule_616x353.jpg',
    'hero_capsule.jpg',
    'capsule_231x87.jpg',
    'logo.png',
  ],
  // Full-width hero: library_hero is 3840x1240 and is what the store uses.
  hero: [
    'library_hero.jpg',
    'library_600x900_2x.jpg',
    'library_600x900.jpg',
    'header.jpg',
    'capsule_616x353.jpg',
    'hero_capsule.jpg',
    'capsule_231x87.jpg',
  ],
};

const isImageUrl = (value) =>
  typeof value === 'string' && /^(https?:\/\/|data:image\/)/i.test(value.trim());

/** Square community art is a badge, never a full-bleed cover. */
const isCommunityIcon = (value) =>
  typeof value === 'string' && /\/steamcommunity\/public\/images\/apps\//i.test(value);

/**
 * Build an ordered, de-duplicated list of candidates for one appid.
 *
 * `preferred` is whatever the backend resolved (possibly a hashed path); it
 * always wins because it is the newest exact asset Steam published.
 */
export function steamImageCandidates(appid, preferred, variant = 'card') {
  const id = String(appid ?? '').trim();
  const assets = ASSETS_BY_VARIANT[variant] ?? ASSETS_BY_VARIANT.card;
  const out = [];
  const seen = new Set();
  const push = (url) => {
    if (!isImageUrl(url)) return;
    const clean = url.trim();
    if (seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  const preferredList = (Array.isArray(preferred) ? preferred : [preferred]).filter(Boolean);
  for (const value of preferredList) push(value);

  // Keep the same hashed asset path when only the CDN host is blocked. This is
  // how newer apps' covers survive an akamai/cloudflare/fastly outage.
  const pushHashedVariants = (url) => {
    const match = /^https:\/\/shared\.(?:akamai|cloudflare|fastly)\.steamstatic\.com(\/store_item_assets\/steam\/apps\/\d+\/.+)$/i.exec(
      String(url ?? '').trim(),
    );
    if (!match) return;
    for (const host of STEAM_STORE_HOSTS) push(`${host}${match[1]}`);
  };
  for (const value of preferredList) pushHashedVariants(value);

  if (/^\d+$/.test(id)) {
    // Skip paths already resolved exactly above, so a working hashed URL is
    // not buried under eight 404s (each 404 is a wasted round trip).
    const covered = new Set(
      out
        .map((url) => {
          try {
            return new URL(url).pathname.split('/').pop();
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    );
    for (const asset of assets) {
      if (covered.has(asset)) continue;
      for (const host of STEAM_STORE_HOSTS) {
        push(`${host}/store_item_assets/steam/apps/${id}/${asset}`);
      }
      for (const host of STEAM_LEGACY_HOSTS) {
        push(`${host}/steam/apps/${id}/${asset}`);
      }
    }
  }
  return out;
}

/** Stable per-appid hue so a missing cover is never the same image twice. */
function appidHue(appid) {
  const text = String(appid ?? 'micah');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) % 360;
  }
  return hash;
}

function initialsFor(label) {
  const words = String(label ?? '')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const first = words[0][0] ?? '';
  const second = words.length > 1 ? words[words.length - 1][0] ?? '' : '';
  return (first + second).toUpperCase();
}

/**
 * Deterministic cover placeholder: two-tone gradient keyed off the appid plus
 * the game's initials. Replaces the old shared "NO IMAGE" bitmap that made
 * every failed card look identical.
 */
function GeneratedCover({ appid, label, className, style }) {
  const hue = appidHue(appid);
  const hue2 = (hue + 46) % 360;
  const initials = initialsFor(label);
  return (
    <div
      className={className}
      aria-label={label ? `${label} cover unavailable` : 'Cover unavailable'}
      style={{
        ...style,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        background: `linear-gradient(135deg, hsl(${hue} 34% 24%) 0%, hsl(${hue2} 38% 14%) 68%, hsl(${hue} 30% 18%) 100%)`,
      }}
    >
      <span
        style={{
          fontFamily: "'Segoe UI Variable Display', 'Segoe UI', sans-serif",
          fontSize: 'clamp(14px, 22%, 44px)',
          fontWeight: 800,
          letterSpacing: '0.06em',
          color: 'rgba(247, 236, 247, 0.62)',
          textShadow: '0 1px 0 rgba(0, 0, 0, 0.35)',
          userSelect: 'none',
        }}
      >
        {initials}
      </span>
    </div>
  );
}

export default function SteamImage({
  appid,
  src,
  fallbackSrc,
  placeholderSrc,
  variant = 'card',
  alt = '',
  style,
  className,
  loading = 'lazy',
  decoding = 'async',
  fallback = null,
  ...rest
}) {
  const candidates = useMemo(() => {
    const list = steamImageCandidates(appid, [src, fallbackSrc], variant);
    // A caller-supplied placeholder is still honoured, but never as the first
    // candidate — it belongs at the very end of the chain.
    if (isImageUrl(placeholderSrc)) {
      const placeholder = placeholderSrc.trim();
      if (!list.includes(placeholder)) list.push(placeholder);
    }
    return list;
  }, [appid, src, fallbackSrc, placeholderSrc, variant]);
  const key = candidates.join('|');
  // Reset to the first candidate synchronously when the source list changes —
  // an effect reset would render one frame with a stale (possibly failed)
  // index, which showed up as a brief fallback/blank flash on the game card.
  const [state, setState] = useState({ key, index: 0, loaded: false });
  if (state.key !== key) {
    setState({ key, index: 0, loaded: false });
  }
  const index = state.key === key ? state.index : 0;
  const loaded = state.key === key ? state.loaded : false;

  const handleLoad = () => {
    setState((s) => (s.key === key && s.index === index ? { ...s, loaded: true } : s));
  };
  const handleError = () => {
    setState({ key, index: index + 1, loaded: false });
  };

  if (index >= candidates.length) {
    // Numeric appid → show art that is unique to this game instead of a shared
    // placeholder; anything else keeps the caller's fallback.
    if (/^\d+$/.test(String(appid ?? '').trim())) {
      return <GeneratedCover appid={appid} label={alt} className={className} style={style} />;
    }
    return fallback;
  }

  if (isCommunityIcon(candidates[index])) {
    return (
      <div
        className={className}
        title={alt}
        style={{
          ...style,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          background:
            'radial-gradient(circle at 30% 20%, rgba(166, 120, 198, 0.28), transparent 60%), #120a20',
        }}
      >
        <img
          src={candidates[index]}
          alt={alt}
          loading={loading}
          decoding={decoding}
          referrerPolicy="no-referrer"
          style={{
            width: '54%',
            height: '54%',
            objectFit: 'contain',
            borderRadius: 8,
            background: 'rgba(255, 255, 255, 0.06)',
            padding: 3,
            opacity: loaded ? 1 : 0,
            transition: 'opacity 0.28s ease',
          }}
          onLoad={handleLoad}
          onError={handleError}
        />
      </div>
    );
  }
  return (
    <img
      src={candidates[index]}
      alt={alt}
      className={className}
      style={{ ...style, opacity: loaded ? 1 : 0, transition: 'opacity 0.28s ease' }}
      loading={loading}
      decoding={decoding}
      referrerPolicy="no-referrer"
      onLoad={handleLoad}
      onError={handleError}
      {...rest}
    />
  );
}
