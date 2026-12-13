import React, { useState, useEffect, useRef, useCallback } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import * as api from '../api.ts';
import { useSync } from '../sync/SyncProvider';
import { Spinner, Toast, useToast, prefersReducedMotion, TabContent } from './manager/ui.jsx';
import ErrorBoundary from './manager/ErrorBoundary.jsx';
import TabStatus from './manager/TabStatus.jsx';
import TabDll from './manager/TabDll.jsx';
import TabGames from './manager/TabGames.jsx';
import TabLogs from './manager/TabLogs.jsx';
import TabSettings from './manager/TabSettings.jsx';
import DitherWave from './DitherWave.jsx';
import './SteamManager.css';

// DitherWave replays whenever its deps change. The manager only mounts once
// per open, so a fixed value is enough and keeps the effect from restarting.
const STEAM_WAVE_REPLAY = 0;

// ==================== MAIN COMPONENT ====================

const TABS = [
  { id: 'status', label: 'Status' },
  { id: 'dll', label: 'DLLs' },
  { id: 'games', label: 'Games' },
  { id: 'logs', label: 'Logs' },
  { id: 'settings', label: 'Settings' },
];

const SteamManager = ({ onBack }) => {
  const pageRef = useRef(null);
  const panelRef = useRef(null);
  const backdropRef = useRef(null);
  const headerRef = useRef(null);
  const dirRowRef = useRef(null);
  const tabsRowRef = useRef(null);

  const { updateAppSettings, updateGames } = useSync();

  const [tab, setTab] = useState('status');
  const [steamDir, setSteamDir] = useState('');
  const [scanData, setScanData] = useState(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [games, setGames] = useState([]);
  const [gamesLoading, setGamesLoading] = useState(false);
  const { toast, show } = useToast();

  // Games are fetched once per manager open (and cached server-side in
  // name_cache.json), so switching to the Games tab never re-queries.
  const refreshGames = useCallback(async () => {
    if (!steamDir) return;
    setGamesLoading(true);
    try {
      const list = await api.listGames(steamDir);
      setGames(list);
      updateGames(list);
    }
    catch (e) { show(String(e), 'error', 5000); }
    finally { setGamesLoading(false); }
  }, [steamDir, show, updateGames]);

  // Enter animation — refs used directly so no stale selectors.
  // Blur is applied statically (GPU-cheap); only opacity fades.
  useGSAP(() => {
    if (prefersReducedMotion()) return;
    gsap.set(backdropRef.current, {
      backdropFilter: 'blur(12px)',
      webkitBackdropFilter: 'blur(12px)',
    });
    const tl = gsap.timeline();
    tl.fromTo(backdropRef.current,
      { opacity: 0 },
      { opacity: 1, duration: 0.4, ease: 'power2.out' }
    );
    // Panel rise with a subtle settle — softer scale keeps text crisp.
    tl.fromTo(panelRef.current,
      { y: 56, scale: 0.98, opacity: 0 },
      { y: 0, scale: 1, opacity: 1, duration: 0.55, ease: 'back.out(1.08)' },
      '-=0.3'
    );
    // Header → dir row → tabs stagger (all via refs)
    tl.fromTo(
      [headerRef.current, dirRowRef.current, tabsRowRef.current],
      { y: -10, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.34, ease: 'power2.out', stagger: 0.08 },
      '-=0.22'
    );
  }, { scope: pageRef });

  const handleBack = () => {
    if (prefersReducedMotion()) {
      onBack();
      return;
    }
    const tl = gsap.timeline({ onComplete: onBack });
    tl.to(panelRef.current, { y: 40, scale: 0.98, opacity: 0, duration: 0.3, ease: 'power3.in' });
    tl.to(backdropRef.current, { opacity: 0, duration: 0.22, ease: 'power2.in' }, '-=0.18');
  };

  // Auto-detect steam dir on mount
  useEffect(() => {
    api.detectSteamDir()
      .then(dir => { if (dir) setSteamDir(dir); })
      .catch(() => { });
  }, []);

  // Keep the cloud snapshot's app settings in sync with the selected Steam dir
  useEffect(() => {
    if (steamDir) updateAppSettings({ steam_dir: steamDir });
  }, [steamDir, updateAppSettings]);

  const handleBrowse = async () => {
    const dir = await api.selectSteamDir().catch(() => null);
    if (dir) setSteamDir(dir);
  };

  const handleScan = useCallback(async () => {
    if (!steamDir) return;
    setScanLoading(true);
    try { setScanData(await api.scanState(steamDir)); }
    catch (e) { show(String(e), 'error', 5000); }
    finally { setScanLoading(false); }
  }, [steamDir, show]);

  // Prefetch scan + games in parallel as soon as a Steam dir is known,
  // so every tab renders instantly on first click.
  useEffect(() => {
    if (steamDir) {
      handleScan();
      refreshGames();
    }
  }, [steamDir, handleScan, refreshGames]);

  // Silent background refresh of the scan — DLL/Status data stays fresh
  // without blocking the UI or flashing the spinner.
  useEffect(() => {
    if (!steamDir) return;
    if (tab !== 'status' && tab !== 'dll') return;
    const id = setInterval(() => {
      api.scanState(steamDir).then(setScanData).catch(() => { });
    }, 10_000);
    return () => clearInterval(id);
  }, [steamDir, tab]);

  return (
    <div ref={pageRef} className="sm-overlay">
      <div ref={backdropRef} className="sm-backdrop" />
      <div ref={panelRef} className="sm-panel">
        <DitherWave
          x={0.5}
          y={0.32}
          replay={STEAM_WAVE_REPLAY}
          sourceSelector=".sm-dir-input"
          contentSelector=".sm-content"
        />
        <div className="sm-content">
        {/* Header */}
        <div ref={headerRef} className="sm-header">
          <div className="sm-header-left">
            <button id="sm-back-btn" className="sm-back-btn" onClick={handleBack} aria-label="Back">
              Back
            </button>
            <h1 className="sm-title">Micah0xC Manager</h1>
          </div>
          {steamDir && (
            <span className="sm-steam-dir-badge" title={steamDir}>{steamDir}</span>
          )}
        </div>

        {/* Steam Dir row */}
        <div ref={dirRowRef} style={{ padding: '12px 24px 0', flexShrink: 0 }}>
          <div className="sm-dir-row">
            <input
              id="sm-steam-dir-input"
              className="sm-dir-input"
              value={steamDir}
              onChange={e => setSteamDir(e.target.value)}
              placeholder="Steam directory path…"
            />
            <button id="sm-browse-btn" className="sm-btn" onClick={handleBrowse}>Browse</button>
            <button id="sm-scan-btn" className="sm-btn primary"
              disabled={!steamDir || scanLoading} onClick={handleScan}>
              {scanLoading ? <Spinner /> : null} Scan
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div ref={tabsRowRef} className="sm-tabs">
          {TABS.map(t => (
            <button key={t.id}
              className={`sm-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Body — key={tab} forces TabContent to unmount+remount on every switch */}
        <div className="sm-body">
          <ErrorBoundary key={tab}><TabContent>
            {tab === 'status' && (
              <TabStatus steamDir={steamDir} scanData={scanData}
                onRefresh={handleScan} loading={scanLoading} />
            )}
            {tab === 'dll' && (
              <TabDll steamDir={steamDir} scanData={scanData}
                onRefresh={handleScan} show={show} />
            )}
            {tab === 'games' && (
              <TabGames steamDir={steamDir} show={show}
                games={games} gamesLoading={gamesLoading} refreshGames={refreshGames} />
            )}
            {tab === 'logs' && (
              <TabLogs steamDir={steamDir} show={show} />
            )}
            {tab === 'settings' && (
              <TabSettings steamDir={steamDir} show={show} />
            )}
          </TabContent></ErrorBoundary>
        </div>
        </div>

        <Toast message={toast?.message} type={toast?.type} />
      </div>
    </div>
  );
};

export default SteamManager;
