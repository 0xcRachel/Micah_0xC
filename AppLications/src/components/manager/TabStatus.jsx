import React from 'react';
import { Led, Spinner } from './ui.jsx';

// ==================== TAB: STATUS ====================

const dllStateColor = (state) => ({
  Managed: 'green',
  Missing: 'red',
  Foreign: 'yellow',
}[state] ?? 'grey');

const loadStateLabel = (ls) => ({
  Loaded: 'Loaded',
  NotLoaded: 'Not Loaded',
  SteamNotRunning: 'Steam Off',
  VerifyFailed: 'Verify Failed',
}[ls] ?? ls);

const TabStatus = ({ steamDir, scanData, onRefresh, loading }) => {
  if (!steamDir) return <p className="sm-empty">Select a Steam directory first.</p>;
  // Only block the whole view on the very first scan — during a re-scan we
  // keep the previous data on screen and show a subtle hint instead.
  if (!scanData && loading) return <p className="sm-empty"><Spinner /> Scanning…</p>;
  if (!scanData) return (
    <p className="sm-empty">
      <button className="sm-btn primary" onClick={onRefresh}>Scan Now</button>
    </p>
  );

  const s = scanData;
  return (
    <>
      {loading && <p className="sm-scanning-hint"><Spinner /> Scanning…</p>}
      <div className="sm-status-grid">
        <div className="sm-status-card">
          <span className="sm-status-card-label">Steam Running</span>
          <span className="sm-status-card-value" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Led on={s.steam_running} /> {s.steam_running ? 'Yes' : 'No'}
          </span>
        </div>
        <div className="sm-status-card">
          <span className="sm-status-card-label">Version</span>
          <span className="sm-status-card-value">{s.steam_version ?? '—'}</span>
        </div>
        <div className="sm-status-card">
          <span className="sm-status-card-label">Config File</span>
          <span className="sm-status-card-value" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Led on={s.config_exists} /> {s.config_exists ? 'Found' : 'Missing'}
          </span>
        </div>
        <div className="sm-status-card">
          <span className="sm-status-card-label">Lua Games</span>
          <span className="sm-status-card-value">{s.lua_count}</span>
        </div>
        <div className="sm-status-card">
          <span className="sm-status-card-label">DLL Resources</span>
          <span className="sm-status-card-value" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Led on={s.dll_resources_ready} /> {s.dll_resources_ready ? 'Ready' : 'Missing'}
          </span>
        </div>
        <div className="sm-status-card">
          <span className="sm-status-card-label">Log Files</span>
          <span className="sm-status-card-value">{s.log_files.length}</span>
        </div>
      </div>

      <p className="sm-section-title">DLL Status</p>
      <table className="sm-dll-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>State</th>
            <th>Hash</th>
            <th>Load State</th>
          </tr>
        </thead>
        <tbody>
          {s.dlls.map(dll => (
            <tr key={dll.name}>
              <td style={{ fontFamily: 'monospace' }}>{dll.name}</td>
              <td>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Led on={dll.state === 'Managed'} warn={dll.state === 'Foreign'} />
                  {dll.state}
                </span>
              </td>
              <td><Led on={dll.hash_matched} /></td>
              <td style={{ color: dll.load_state === 'Loaded' ? 'var(--led-btn)' : 'var(--text-muted)', fontSize: 12 }}>
                {loadStateLabel(dll.load_state)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
};

export default TabStatus;
