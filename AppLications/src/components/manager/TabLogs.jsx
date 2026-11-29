import React, { useState, useCallback, useEffect } from 'react';
import * as api from '../../api.ts';
import { Spinner } from './ui.jsx';

// ==================== TAB: LOGS ====================

const TabLogs = ({ steamDir, show }) => {
  const [logs, setLogs] = useState([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!steamDir) return;
    setLoading(true);
    try { setLogs(await api.readLogs(steamDir)); }
    catch (e) { show(String(e), 'error', 5000); }
    finally { setLoading(false); }
  }, [steamDir, show]);

  useEffect(() => { refresh(); }, [refresh]);

  if (loading) return <p className="sm-empty"><Spinner /> Loading logs…</p>;
  if (!logs.length) return (
    <div>
      <div className="sm-action-row">
        <button className="sm-btn" onClick={refresh}>Refresh</button>
      </div>
      <p className="sm-empty">No log files found.</p>
    </div>
  );

  const current = logs[active];

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div className="sm-log-tabs">
          {logs.map((l, i) => (
            <button key={l.name} className={`sm-log-tab ${i === active ? 'active' : ''}`}
              onClick={() => setActive(i)}>
              {l.name}
            </button>
          ))}
        </div>
        <button className="sm-btn" style={{ flexShrink: 0 }} onClick={refresh}>Refresh</button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, fontSize: 12, color: 'var(--text-muted)' }}>
        <span>{current.line_count} lines</span>
        <span>·</span>
        <span>{(current.size_bytes / 1024).toFixed(1)} KB</span>
        {current.modified_time && (
          <>
            <span>·</span>
            <span>{new Date(current.modified_time * 1000).toLocaleString()}</span>
          </>
        )}
      </div>
      <div className="sm-log-content">{current.content || '(empty)'}</div>
    </>
  );
};

export default TabLogs;
