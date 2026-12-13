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
  startup_movie: '',
  welcome_dialog: true,
};

const UNKNOWN_PICK = '__custom__';

const movieLabel = (m) => {
  const mb = (m.size / (1024 * 1024)).toFixed(1);
  return m.stock ? `${m.name} — bundled (${mb} MB)` : `${m.name} — ${mb} MB`;
};

const TabSettings = ({ steamDir, show }) => {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [movies, setMovies] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!steamDir) return;
    setLoading(true);
    api.loadSettings(steamDir)
      .then(setSettings)
      .catch(e => show(String(e), 'error', 5000))
      .finally(() => setLoading(false));
  }, [steamDir, show]);

  const refreshMovies = () => {
    if (!steamDir) return;
    api.listStartupMovies(steamDir)
      .then(setMovies)
      .catch(e => show(String(e), 'error', 5000));
  };

  useEffect(refreshMovies, [steamDir]);

  const set = (key, val) => setSettings(prev => ({ ...prev, [key]: val }));

  const save = async () => {
    setSaving(true);
    try { await api.saveSettings(steamDir, settings); show('Settings saved!', 'success'); }
    catch (e) { show(String(e), 'error', 5000); }
    finally { setSaving(false); }
  };

  const importMovie = async () => {
    setImporting(true);
    try {
      const name = await api.importStartupMovie(steamDir);
      if (name) {
        set('startup_movie', name);
        show(`Copied ${name} into the movies folder. Save to apply.`, 'success', 5000);
      }
    } catch (e) { show(String(e), 'error', 6000); }
    finally { setImporting(false); refreshMovies(); }
  };

  const openMoviesDir = async () => {
    try { await api.openStartupMoviesDir(steamDir); }
    catch (e) { show(String(e), 'error', 5000); }
  };

  if (loading) return <p className="sm-empty"><Spinner /></p>;

  // A pick that is not in the list (a hand-edited absolute path) still has to
  // show up, or selecting anything would silently discard it.
  const pick = settings.startup_movie || '';
  const known = pick === ''
    || pick.startsWith('steamui:')
    || movies.some(m => !m.stock && m.name === pick);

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

        <div className="sm-field sm-field-full">
          <label className="sm-check">
            <input id="setting-welcome-dialog" type="checkbox"
              checked={!!settings.welcome_dialog}
              onChange={e => set('welcome_dialog', e.target.checked)} />
            <span>
              Show the welcome banner for unowned games injected by Micah_Mode. Ticking
              "don't show again" inside the banner clears this too, so this is where you
              turn it back on.
            </span>
          </label>
        </div>

        <div className="sm-field sm-field-full">
          <label className="sm-label" htmlFor="setting-startup-movie">Big Picture Intro</label>
          <select id="setting-startup-movie" className="sm-select"
            value={known ? pick : UNKNOWN_PICK}
            onChange={e => {
              if (e.target.value === UNKNOWN_PICK) return;
              set('startup_movie', e.target.value);
            }}>
            <option value="">Steam default (no override)</option>
            {movies.filter(m => !m.stock).length > 0 && (
              <optgroup label="In micah_mode\movies">
                {movies.filter(m => !m.stock).map(m =>
                  <option key={`own-${m.name}`} value={m.name}>{movieLabel(m)}</option>)}
              </optgroup>
            )}
            <optgroup label="Bundled with Steam">
              {movies.filter(m => m.stock).map(m =>
                <option key={`stock-${m.name}`} value={`steamui:${m.name}`}>{movieLabel(m)}</option>)}
            </optgroup>
            {!known && <option value={UNKNOWN_PICK}>{pick} — custom path</option>}
          </select>
          <p className="sm-hint">
            Replaces <code>steamui\movies\bigpicture_startup.webm</code> on disk, so Steam
            plays it instead of the stock intro. The original is kept in
            <code>micah_mode\movies\.backup</code> and comes back when you clear this. Applies
            on the next config reload or Steam restart.
          </p>
          <div className="sm-action-row" style={{ marginTop: 0 }}>
            <button id="btn-import-startup-movie" className="sm-btn"
              disabled={!steamDir || importing}
              onClick={importMovie}>
              {importing ? <Spinner /> : null} Import .webm…
            </button>
            <button id="btn-open-startup-movies" className="sm-btn"
              disabled={!steamDir} onClick={openMoviesDir}>
              Open movies folder
            </button>
            <button id="btn-refresh-startup-movies" className="sm-btn"
              disabled={!steamDir} onClick={refreshMovies}>
              Refresh list
            </button>
          </div>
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
