import React, { useState } from 'react';
import * as api from '../../api.ts';
import { Spinner, toastError } from './ui.jsx';

// ==================== TAB: DLL ====================

// Each Steam action gets its own busy slot so a 20 s graceful shutdown does not
// leave "Install DLLs" spinning, and so the label can name the real work.
const ACTIONS = {
  install: { label: 'Install DLLs', busy: 'Installing…', toast: 'DLLs installed' },
  remove: { label: 'Remove DLLs', busy: 'Removing…', toast: 'DLLs removed' },
  close: { label: 'Close Steam', busy: 'Closing…', toast: 'Steam closed' },
  restart: { label: 'Restart Steam', busy: 'Restarting…', toast: 'Steam restarted' },
};

const TabDll = ({ steamDir, scanData, onRefresh, show }) => {
  const [busy, setBusy] = useState(null);

  const handle = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
      show(ACTIONS[key].toast, 'success');
      onRefresh();
    } catch (e) {
      toastError(show, ACTIONS[key].label, e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <p className="sm-section-title">Manage DLLs</p>
      <div className="sm-action-row">
        <button
          id="btn-install-dlls"
          className="sm-btn primary"
          disabled={!steamDir || busy !== null}
          aria-busy={busy === 'install'}
          onClick={() => handle('install', () => api.installDlls(steamDir))}
        >
          {busy === 'install' ? <Spinner /> : null}
          {busy === 'install' ? ACTIONS.install.busy : ACTIONS.install.label}
        </button>
        <button
          id="btn-remove-dlls"
          className="sm-btn danger"
          disabled={!steamDir || busy !== null}
          aria-busy={busy === 'remove'}
          onClick={() => handle('remove', () => api.removeDlls(steamDir))}
        >
          {busy === 'remove' ? <Spinner /> : null}
          {busy === 'remove' ? ACTIONS.remove.busy : ACTIONS.remove.label}
        </button>
        <button
          id="btn-close-steam"
          className="sm-btn"
          disabled={busy !== null}
          aria-busy={busy === 'close'}
          onClick={() => handle('close', () => api.closeSteam())}
        >
          {busy === 'close' ? <Spinner /> : null}
          {busy === 'close' ? ACTIONS.close.busy : ACTIONS.close.label}
        </button>
        <button
          id="btn-restart-steam"
          className="sm-btn"
          disabled={!steamDir || busy !== null}
          aria-busy={busy === 'restart'}
          onClick={() => handle('restart', () => api.restartSteam(steamDir))}
        >
          {busy === 'restart' ? <Spinner /> : null}
          {busy === 'restart' ? ACTIONS.restart.busy : ACTIONS.restart.label}
        </button>
      </div>

      {scanData?.missing_dll_resources?.length > 0 && (
        <div className="sm-update-card" style={{ borderColor: 'var(--danger)' }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--danger)' }}>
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
