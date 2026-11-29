import React, { useState, useEffect } from 'react';
import * as api from '../../api.ts';
import { Spinner } from './ui.jsx';

// ==================== TAB: SETTINGS ====================

const DEFAULT_SETTINGS = {
  log_level: 'info',
  manifest_url: 'wudrm',
  timeout_resolve_ms: 5000,
  timeout_connect_ms: 5000,
  timeout_send_ms: 10000,
  timeout_recv_ms: 10000,
  lua_paths: [],
  pattern_mirror: '',
};

const TabSettings = ({ steamDir, show }) => {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!steamDir) return;
    setLoading(true);
    api.loadSettings(steamDir)
      .then(setSettings)
      .catch(e => show(String(e), 'error', 5000))
      .finally(() => setLoading(false));
  }, [steamDir, show]);

  const set = (key, val) => setSettings(prev => ({ ...prev, [key]: val }));

  const save = async () => {
    setSaving(true);
    try { await api.saveSettings(steamDir, settings); show('Settings saved!', 'success'); }
    catch (e) { show(String(e), 'error', 5000); }
    finally { setSaving(false); }
  };

  if (loading) return <p className="sm-empty"><Spinner /></p>;

  return (
    <>
      <p className="sm-section-title">Micah_Mode Config</p>
      <div className="sm-form-grid">
        <div className="sm-field">
          <label className="sm-label">Log Level</label>
          <select id="setting-log-level" className="sm-select"
            value={settings.log_level}
            onChange={e => set('log_level', e.target.value)}>
            {['trace', 'debug', 'info', 'warn', 'error'].map(v =>
              <option key={v} value={v}>{v}</option>)}
          </select>
        </div>

        <div className="sm-field">
          <label className="sm-label">Manifest Source</label>
          <select id="setting-manifest-url" className="sm-select"
            value={settings.manifest_url}
            onChange={e => set('manifest_url', e.target.value)}>
            <option value="wudrm">wudrm</option>
            <option value="steamrun">steamrun</option>
          </select>
        </div>

        {[
          ['timeout_resolve_ms', 'Resolve Timeout (ms)'],
          ['timeout_connect_ms', 'Connect Timeout (ms)'],
          ['timeout_send_ms', 'Send Timeout (ms)'],
          ['timeout_recv_ms', 'Recv Timeout (ms)'],
        ].map(([key, label]) => (
          <div key={key} className="sm-field">
            <label className="sm-label">{label}</label>
            <input id={`setting-${key}`} className="sm-input" type="number"
              value={settings[key]}
              onChange={e => set(key, Number(e.target.value))} />
          </div>
        ))}

        <div className="sm-field sm-field-full">
          <label className="sm-label">Pattern Mirror</label>
          <input id="setting-pattern-mirror" className="sm-input"
            value={settings.pattern_mirror}
            placeholder="optional mirror URL"
            onChange={e => set('pattern_mirror', e.target.value)} />
        </div>
      </div>

      <div className="sm-action-row" style={{ marginTop: 16 }}>
        <button id="btn-save-settings" className="sm-btn primary"
          disabled={!steamDir || saving}
          onClick={save}>
          {saving ? <Spinner /> : null} Save
        </button>
      </div>
    </>
  );
};

export default TabSettings;
