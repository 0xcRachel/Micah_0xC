import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { invoke } from '@tauri-apps/api/core';
import SteamImage from './SteamImage';

// Register GSAP hook
gsap.registerPlugin(useGSAP);

// ─── Debounce helper ─────────────────────────────────────────────────────────
// Returns a callable with `.cancel()` so a manual clear (clear button, result
// pick) can drop a queued search instead of firing it against an empty field.
// The pending timer is cleared on unmount too — otherwise a debounced invoke
// fires after the component is gone.
function useDebounce(fn, delay) {
  const timer = useRef(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const run = useCallback(
    (...args) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => fnRef.current(...args), delay);
    },
    [delay],
  );

  useEffect(() => cancel, [cancel]);

  return useMemo(() => Object.assign(run, { cancel }), [run, cancel]);
}

// ─── Broken-image fallback (tiny 54x30 placeholder) ──────────────────────────
const NO_IMAGE_PLACEHOLDER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="54" height="30">` +
      `<rect width="100%" height="100%" rx="5" fill="#e6d9e8"/>` +
      `<text x="50%" y="55%" fill="#6c546c" font-family="Segoe UI, sans-serif" font-size="9" text-anchor="middle">NO IMAGE</text>` +
      `</svg>`,
  );

// ─── Multi-proxy fetcher for browser dev mode ───────────────────────────────
const CORS_PROXIES = [
  (url) => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
  (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
];

async function fetchWithProxy(url) {
  for (const makeProxy of CORS_PROXIES) {
    try {
      const resp = await fetch(makeProxy(url), { signal: AbortSignal.timeout(6000) });
      if (!resp.ok) continue;
      const text = await resp.text();
      return JSON.parse(text);
    } catch {
      // try next proxy
    }
  }
  throw new Error('All proxies failed');
}

// ─── SearchGame Component ─────────────────────────────────────────────────────
const SearchGame = ({ onSelectGame, className = '', style = {} }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  // Monotonic request id — stale (slower, older-query) responses are dropped
  // instead of overwriting newer results.
  const reqId = useRef(0);

  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const dropdownRef = useRef(null);
  const iconRef = useRef(null);
  // Tracks whether the dropdown panel is currently shown, so result updates
  // (typing) never replay the panel-open animation.
  const dropdownShownRef = useRef(false);

  // ── Fetch search results from Steam Store API (via Tauri proxy) ──────────
  const fetchSearchResults = useCallback(async (q) => {
    const id = ++reqId.current;
    const alive = () => id === reqId.current;
    if (!q.trim() || q.trim().length < 2) {
      setResults([]);
      setIsOpen(false);
      setActiveIndex(-1);
      // The bump above already orphaned any in-flight request, so its own
      // `finally` will skip the reset. Clear the spinner here or a
      // type-then-delete leaves it spinning forever.
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      // Primary: Tauri Rust backend (avoids CORS completely)
      const items = await invoke('search_steam_games', { query: q });
      if (!alive()) return;
      setResults(items);
      setActiveIndex(-1);
      setIsOpen(true);
    } catch {
      // Fallback for browser dev mode: CheapShark direct first (works where
      // Steam domains are blocked), then CORS proxies with Steam Community.
      try {
        const sharkUrl = `https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(q)}&limit=10`;
        let shark = null;
        try {
          const resp = await fetch(sharkUrl, { signal: AbortSignal.timeout(6000) });
          if (resp.ok) shark = await resp.json();
        } catch {
          // direct fetch failed (CORS/network) — fall through to proxies
        }
        let items = [];
        if (Array.isArray(shark)) {
          items = shark.map((g) => ({
            appid: Number(g.steamAppID) || 0,
            name: g.external,
            header_image: g.thumb ||
              `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steamAppID}/header.jpg`,
          })).filter(it => it.appid > 0).slice(0, 8);
        }
        if (items.length === 0) {
          const searchUrl = `https://steamcommunity.com/actions/SearchApps/${encodeURIComponent(q)}`;
          const json = await fetchWithProxy(searchUrl);
          const list = (Array.isArray(json) ? json : []).slice(0, 8).map((item) => ({
            appid: Number(item.appid) || 0,
            name: item.name,
            header_image: item.logo ||
              `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${item.appid}/header.jpg`,
          }));
          items = list.filter(it => it.appid > 0);
        }
        const needle = q.trim().toLowerCase();
        items.sort((a, b) =>
          (b.name.toLowerCase().startsWith(needle) ? 1 : 0) -
          (a.name.toLowerCase().startsWith(needle) ? 1 : 0));
        if (!alive()) return;
        setResults(items);
        setActiveIndex(-1);
        setIsOpen(true);
      } catch {
        if (!alive()) return;
        console.warn('Steam search: all sources failed. Please run via Tauri (cargo tauri dev).');
        setResults([]);
        setActiveIndex(-1);
        setIsOpen(true);
      }
    } finally {
      if (alive()) setIsLoading(false);
    }
  }, []);

  const debouncedSearch = useDebounce(fetchSearchResults, 350);

  const handleQueryChange = (e) => {
    const val = e.target.value;
    setQuery(val);
    debouncedSearch(val);
  };

  // ── When user clicks a search result, load full game details ────────────
  const handleItemClick = async (item) => {
    setIsOpen(false);
    setQuery('');
    setResults([]);
    setActiveIndex(-1);
    // A search still in flight would repopulate the field we just cleared.
    reqId.current += 1;
    debouncedSearch.cancel();
    setIsLoading(false);
    setIsLoadingDetail(true);

    // Bounce feedback on input
    gsap.timeline()
      .to(inputRef.current, { scale: 0.97, duration: 0.08, overwrite: 'auto' })
      .to(inputRef.current, { scale: 1, duration: 0.2, ease: 'elastic.out(1.1)', overwrite: 'auto' });

    try {
      const detail = await invoke('get_steam_game_detail', { appid: item.appid });

      const gameObj = {
        title: detail.name,
        developer: detail.developers?.[0] || detail.publishers?.[0] || 'Unknown',
        imageSrc: detail.header_image,
        score: detail.metacritic > 0 ? detail.metacritic : (detail.score || 0),
        scoreLabel: detail.score_label || 'N/A',
        price: detail.price || 'N/A',
        tags: detail.genres?.slice(0, 4) || [],
        categories: detail.categories || [],
        publishers: detail.publishers || [],
        shortDescription: detail.short_description || '',
        releaseDate: detail.release_date || '',
        metacritic: detail.metacritic || 0,
        appid: detail.appid,
        pcRequirementsMinimum: detail.pc_requirements_minimum || '',
        pcRequirementsRecommended: detail.pc_requirements_recommended || '',
      };
      onSelectGame(gameObj);
    } catch {
      // Fallback for browser dev mode: use CORS proxies with SteamSpy
      try {
        const spyUrl = `https://steamspy.com/api.php?request=appdetails&appid=${item.appid}`;
        const d = await fetchWithProxy(spyUrl);

        const positive = d.positive || 0;
        const negative = d.negative || 0;
        const total = positive + negative;
        const reviewPct = total > 0 ? Math.round((positive / total) * 100) : 0;
        const scoreLabel = total > 0
          ? (reviewPct >= 95 ? 'Overwhelmingly Positive'
            : reviewPct >= 80 ? 'Very Positive'
            : reviewPct >= 70 ? 'Mostly Positive'
            : reviewPct >= 50 ? 'Mixed'
            : reviewPct >= 20 ? 'Mostly Negative'
            : 'Overwhelmingly Negative')
          : 'N/A';

        const priceCents = parseInt(d.price || '0', 10);
        const price = priceCents === 0 ? 'Free' : `$${(priceCents / 100).toFixed(2)}`;

        const developers = (d.developer || '').split(',').map(s => s.trim()).filter(Boolean);
        const publishers = (d.publisher || '').split(',').map(s => s.trim()).filter(Boolean);
        const genres = (d.genre || '').split(',').map(s => s.trim()).filter(Boolean);
        const categories = d.tags ? Object.keys(d.tags).slice(0, 10) : [];

        onSelectGame({
          title: d.name || item.name,
          developer: developers[0] || publishers[0] || 'Unknown',
          imageSrc: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${item.appid}/header.jpg`,
          score: reviewPct,
          scoreLabel,
          price,
          tags: genres,
          categories,
          publishers,
          shortDescription: '',
          releaseDate: '',
          metacritic: 0,
          appid: item.appid,
          pcRequirementsMinimum: '',
          pcRequirementsRecommended: '',
        });
      } catch {
        // Last resort: use minimal data from search result
        onSelectGame({
          title: item.name,
          developer: 'Unknown',
          imageSrc: item.header_image,
          score: 0,
          scoreLabel: 'N/A',
          price: 'N/A',
          tags: [],
          appid: item.appid,
        });
      }
    } finally {
      setIsLoadingDetail(false);
    }
  };

  // ── GSAP dropdown open/close animation ──────────────────────────────────
  // The panel stays mounted so the close animation can actually play. Result
  // updates while open get a quiet row fade instead of replaying the whole
  // panel animation (which looked like blinking on every keystroke).
  useGSAP(() => {
    const panel = dropdownRef.current;
    const icon = iconRef.current;
    if (!panel) return;

    if (isOpen && results.length > 0) {
      const opening = !dropdownShownRef.current;
      dropdownShownRef.current = true;

      gsap.to(panel, {
        autoAlpha: 1,
        y: 0,
        scaleY: 1,
        duration: 0.22,
        ease: 'power2.out',
        overwrite: 'auto',
      });

      const items = panel.querySelectorAll('.search-item');
      if (opening) {
        gsap.fromTo(items,
          { autoAlpha: 0, y: -5 },
          { autoAlpha: 1, y: 0, duration: 0.18, stagger: 0.025, ease: 'power2.out', overwrite: 'auto' }
        );
        gsap.to(icon, { rotation: 90, scale: 1.08, duration: 0.22, ease: 'power2.out', overwrite: 'auto' });
      } else if (items.length > 0) {
        gsap.fromTo(items,
          { autoAlpha: 0.45 },
          { autoAlpha: 1, duration: 0.16, stagger: 0.012, ease: 'power1.out', overwrite: 'auto' }
        );
      }
    } else {
      if (dropdownShownRef.current) {
        dropdownShownRef.current = false;
        gsap.to(panel, {
          autoAlpha: 0,
          y: -6,
          scaleY: 0.98,
          duration: 0.16,
          ease: 'power2.in',
          overwrite: 'auto',
        });
      }
      gsap.to(icon, { rotation: 0, scale: 1, duration: 0.18, ease: 'power1.out', overwrite: 'auto' });
    }
  }, { dependencies: [isOpen, results], scope: containerRef });

  const handleFocus = () => {
    if (results.length > 0) setIsOpen(true);
  };
  // Blur close is deferred so a click on a result still lands; the timer is
  // tracked so a fast refocus cannot be cancelled by the previous blur.
  const blurTimer = useRef(null);
  const handleBlur = () => {
    clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => setIsOpen(false), 200);
  };
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  useEffect(() => {
    if (isOpen) clearTimeout(blurTimer.current);
  }, [isOpen]);

  // ── Keyboard navigation: ↑/↓ move, Enter selects, Esc closes ────────────
  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!isOpen || results.length === 0) return;
      e.preventDefault();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((prev) => (prev + dir + results.length) % results.length);
    } else if (e.key === 'Enter') {
      if (isOpen && activeIndex >= 0 && activeIndex < results.length) {
        handleItemClick(results[activeIndex]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setActiveIndex(-1);
      inputRef.current?.blur();
    }
  };

  // Keep the keyboard-highlighted row visible while moving.
  useEffect(() => {
    if (activeIndex < 0) return;
    dropdownRef.current
      ?.querySelectorAll('.search-item')
      ?.[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${className}`}
      style={{
        fontFamily: "'Outfit', 'Segoe UI', sans-serif",
        userSelect: 'none',
        ...style,
      }}
    >
      {/* Stable hover/press wrapper to avoid GSAP jitter */}
      <div
        onMouseEnter={() => {
          gsap.to(inputRef.current, { y: -2, duration: 0.18, ease: 'power2.out', overwrite: 'auto' });
        }}
        onMouseLeave={() => {
          gsap.to(inputRef.current, { y: 0, duration: 0.18, ease: 'power2.out', overwrite: 'auto' });
        }}
        onMouseDown={() => {
          gsap.to(inputRef.current, { y: 2, duration: 0.08, overwrite: 'auto' });
        }}
        onMouseUp={() => {
          gsap.to(inputRef.current, { y: -2, duration: 0.12, ease: 'back.out(1.2)', overwrite: 'auto' });
        }}
        style={{ paddingBottom: '6px', cursor: 'pointer' }}
      >
        {/* Visual input container */}
        <div
          ref={inputRef}
          style={{
            display: 'flex',
            alignItems: 'center',
            background: 'var(--card-bg)',
            border: '2px solid var(--card-border)',
            borderRadius: '16px',
            padding: '8px 16px',
            boxShadow: '0 4px 0 var(--card-shadow)',
            transition: 'background-color 0.15s, border-color 0.15s, box-shadow 0.15s',
          }}
        >
          {/* Search icon */}
          <span ref={iconRef} className={`search-icon${isOpen ? ' is-open' : ''}`}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>

          {/* Input */}
          <input
            type="text"
            value={query}
            onChange={handleQueryChange}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            placeholder="Search Steam games or AppID (e.g. Elden Ring, 268910...)"
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontFamily: 'inherit',
              fontSize: '14px',
              color: 'var(--text-color)',
              fontWeight: '500',
            }}
          />

          {/* Loading spinner or clear button */}
          {isLoading ? (
            <span style={{ display: 'inline-flex', color: 'var(--remi-arc, #7d5fa8)' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                style={{ animation: 'spin 0.8s linear infinite' }}>
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
              </svg>
            </span>
          ) : query ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setQuery('');
                setResults([]);
                setIsOpen(false);
                setActiveIndex(-1);
                // Orphan the request in flight and drop the debounced one, or
                // a slow response repopulates the field the user just cleared.
                reqId.current += 1;
                debouncedSearch.cancel();
                setIsLoading(false);
                inputRef.current?.focus?.();
              }}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '2px', display: 'inline-flex' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          ) : null}
        </div>
      </div>

      {/* Dropdown results — kept mounted so the close animation can play */}
      <div
        ref={dropdownRef}
        aria-hidden={!isOpen}
        style={{
          position: 'absolute',
          top: 'calc(100% + 8px)',
          left: 0,
          right: 0,
          background: 'var(--card-bg)',
          border: '2px solid var(--card-border)',
          borderRadius: '16px',
          boxShadow: '0 6px 0 var(--card-shadow), 0 16px 32px rgba(0,0,0,var(--shadow-opacity))',
          zIndex: 200,
          maxHeight: '280px',
          overflowY: 'auto',
          transformOrigin: 'top center',
          transform: 'translateY(-8px) scaleY(0.97)',
          padding: '8px',
          opacity: 0,
          visibility: 'hidden',
          pointerEvents: isOpen ? 'auto' : 'none',
          transition: 'background-color 0.15s, border-color 0.15s, box-shadow 0.15s',
        }}
        className="thin-scrollbar"
      >
          {results.map((item, idx) => (
            <div
              key={item.appid}
              onClick={() => handleItemClick(item)}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'var(--button-hover-bg)'; setActiveIndex(idx); }}
              onMouseLeave={(e) => e.currentTarget.style.backgroundColor = idx === activeIndex ? 'var(--button-hover-bg)' : 'transparent'}
              className="search-item"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '8px 12px',
                borderRadius: '10px',
                cursor: 'pointer',
                transition: 'background-color 0.15s',
                backgroundColor: idx === activeIndex ? 'var(--button-hover-bg)' : 'transparent',
              }}
            >
              {/* Thumbnail */}
              <SteamImage
                appid={item.appid}
                src={item.header_image}
                fallbackSrc={item.fallback_image}
                placeholderSrc={NO_IMAGE_PLACEHOLDER}
                alt={item.name}
                style={{
                  width: '54px',
                  height: '30px',
                  objectFit: 'cover',
                  borderRadius: '5px',
                  border: '1px solid var(--card-border)',
                }}
              />
              {/* Game name */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-color)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {item.name}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                  App ID: {item.appid}
                </div>
              </div>
              {/* Arrow indicator */}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2.5">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </div>
          ))}
      </div>

      {/* Empty state — query finished with no matches */}
      {isOpen && results.length === 0 && !isLoading && query.trim().length >= 2 && (
        <div
          className="search-pop"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            left: 0,
            right: 0,
            background: 'var(--card-bg)',
            border: '2px solid var(--card-border)',
            borderRadius: '16px',
            boxShadow: '0 6px 0 var(--card-shadow), 0 16px 32px rgba(0,0,0,var(--shadow-opacity))',
            zIndex: 200,
            padding: '14px 16px',
            fontSize: '13px',
            color: 'var(--text-muted)',
            lineHeight: 1.6,
          }}
        >
          No games found for “{query.trim()}”.
          <br />
          <span style={{ fontSize: '12px' }}>Try an exact title or a numeric AppID (e.g. 268910).</span>
        </div>
      )}
      <style>{`
        @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
        @keyframes search-pop {
          from { opacity: 0; transform: translateY(-6px); }
          to { opacity: 1; transform: none; }
        }
        @keyframes search-fade {
          from { opacity: 0; }
          to { opacity: 0.85; }
        }
        .search-pop { animation: search-pop 0.18s cubic-bezier(0.22, 1, 0.36, 1); }
        .search-fade { animation: search-fade 0.18s ease-out; }
        .search-icon {
          display: inline-flex;
          margin-right: 10px;
          color: var(--text-muted);
          transition: color 0.2s ease;
        }
        .search-icon.is-open { color: var(--text-color); }
        @media (prefers-reduced-motion: reduce) {
          .search-pop, .search-fade { animation: none; }
        }
      `}</style>

      {/* Loading detail overlay */}
      {isLoadingDetail && (
        <div className="search-fade" style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--card-bg)',
          opacity: 0.85,
          borderRadius: '16px',
          fontSize: '12px',
          fontWeight: '700',
          color: 'var(--text-muted)',
          gap: '8px',
          backdropFilter: 'blur(3px)',
        }}>
          <span className="remi-spinner" style={{ width: 16, height: 16 }} />
          Loading game data from Steam...
        </div>
      )}
    </div>
  );
};

export default SearchGame;
