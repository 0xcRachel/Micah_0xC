import React, { useState } from 'react';
import * as api from '../../api.ts';
import { Spinner, toastError } from './ui.jsx';

// ==================== TAB: DLL ====================

const TabDll = ({ steamDir, scanData, onRefresh, show }) => {
  const [loading, setLoading] = useState(false);

  const handle = async (fn, action = 'Action') => {
    setLoading(true);
    try { await fn(); show('Done!', 'success'); onRefresh(); }
    catch (e) { toastError(show, action, e); }
    finally { setLoading(false); }
  };

  return (
    <>
      <p className="sm-section-title">Manage DLLs</p>
      <div className="sm-action-row">
        <button
          id="btn-install-dlls"
          className="sm-btn primary"
          disabled={!steamDir || loading}
          onClick={() => handle(() => api.installDlls(steamDir), 'Install DLLs')}
        >
          {loading ? <Spinner /> : null} Install DLLs
        </button>
        <button
          id="btn-remove-dlls"
          className="sm-btn danger"
          disabled={!steamDir || loading}
          onClick={() => handle(() => api.removeDlls(steamDir), 'Remove DLLs')}
        >
          {loading ? <Spinner /> : null} Remove DLLs
        </button>
        <button
          id="btn-close-steam"
          className="sm-btn"
          disabled={!steamDir || loading}
          onClick={() => handle(() => api.closeSteam(), 'Close Steam')}
        >
          Close Steam
        </button>
        <button
          id="btn-restart-steam"
          className="sm-btn"
          disabled={!steamDir || loading}
          onClick={() => handle(() => api.restartSteam(steamDir), 'Restart Steam')}
        >
          {loading ? <Spinner /> : null} Restart Steam
        </button>
      </div>

      {scanData?.missing_dll_resources?.length > 0 && (
        <div className="sm-update-card" style={{ borderColor: '#e05555' }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#e05555' }}>
            Missing bundled resources:
          </p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {scanData.missing_dll_resources.map(r => (
              <li key={r} style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'monospace' }}>{r}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
};

export default TabDll;
