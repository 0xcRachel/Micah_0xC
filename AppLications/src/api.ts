import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { call, ApiError, isApiError, toApiError } from './lib/ipc';

export { ApiError, isApiError, toApiError };
export type { ApiErrorShape, CallOptions } from './lib/ipc';

// ==================== TYPES ====================

export interface AppIdEntry {
  appid: number;
  unlock_flag?: number;
  depot_key?: string;
}

export interface ManifestEntry {
  depot_id: number;
  manifest_gid: string;
}

export interface GameConfig {
  appid: number;
  name: string;
  enabled: boolean;
  depot_key?: string;
  access_token?: string;
  manifest_gid?: string;
  app_ticket_hex?: string;
  e_ticket_hex?: string;
  stat_steam_id?: string;
  appid_entries: AppIdEntry[];
  manifest_entries: ManifestEntry[];
}

export interface ManagerSettings {
  log_level: string;
  manifest_url: string;
  timeout_resolve_ms: number;
  timeout_connect_ms: number;
  timeout_send_ms: number;
  timeout_recv_ms: number;
  lua_paths: string[];
  pattern_mirror: string;
  /** Bare name inside <steam>\micah_mode\movies, an absolute path, or "steamui:<name>.webm". Empty keeps the stock intro. */
  startup_movie: string;
  welcome_dialog: boolean;
}

export interface StartupMovieEntry {
  name: string;
  size: number;
  /** Bundled with Steam (steamui\movies) rather than dropped in by the user. */
  stock: boolean;
}

export type DllState = 'Missing' | 'Managed' | 'Foreign';
export type DllLoadState = 'Loaded' | 'NotLoaded' | 'SteamNotRunning' | 'VerifyFailed';

export interface DllStatus {
  name: string;
  state: DllState;
  target_path: string;
  resource_hash?: string;
  target_hash?: string;
  hash_matched: boolean;
  loaded_by_steam: boolean;
  load_state: DllLoadState;
}

export interface ScanState {
  steam_dir: string;
  steam_valid: boolean;
  steam_running: boolean;
  steam_version?: string;
  config_exists: boolean;
  lua_count: number;
  dlls: DllStatus[];
  dll_resources_ready: boolean;
  missing_dll_resources: string[];
  log_files: string[];
}

export interface AppMetadata {
  appid: number;
  name: string;
  source: string;
}

export interface LogFile {
  name: string;
  content: string;
  size_bytes: number;
  modified_time?: number;
  line_count: number;
}

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface ResolvedHost {
  host: string;
  addresses: string[];
}

export interface GitHubReleaseInfo {
  version: string;
  name: string;
  published_at?: string;
  body: string;
  html_url: string;
  assets: GitHubReleaseAsset[];
  prerelease: boolean;
  dns_optimized: boolean;
  resolved_hosts: ResolvedHost[];
}

export interface UpdateCheckInfo {
  channel: string;
  available: boolean;
  version: string;
  current_version: string;
  date?: string;
  body?: string;
  release?: GitHubReleaseInfo;
}

export interface DnsLatencyResult {
  provider: string;
  address: string;
  latency_ms?: number;
  ok: boolean;
  error?: string;
}

export interface DnsLatencyReport {
  host: string;
  results: DnsLatencyResult[];
}

export interface VersionCheckInfo {
  current_version: string;
  minimum_version: string;
  latest_version: string;
  download_url: string;
  release_notes: string;
  status: 'force' | 'optional' | 'none';
}

/** Endpoints this build actually talks to — shown in diagnostics. */
export interface RuntimeEndpoints {
  origin: string;
  luaApi: string;
  bundle: string;
  depotKeys: string;
  manifests: string;
  steamcmd: string;
  version: string;
}

// ==================== STEAM DIRECTORY ====================

/** Auto-detect the Steam installation directory from registry / common paths. */
export const detectSteamDir = (): Promise<string | null> =>
  call<string | null>('detect_steam_dir');

/** Open a folder picker and return the selected path. */
export const selectSteamDir = (): Promise<string | null> =>
  call<string | null>('select_steam_dir');

// ==================== SCAN & STATUS ====================

/** Full scan of the Steam directory — DLL states, config, Lua files, logs. */
export const scanState = (steamDir: string): Promise<ScanState> =>
  call<ScanState>('scan_state', { steamDir }, { timeoutMs: 60_000 });

// ==================== DLL MANAGEMENT ====================

export const installDlls = (steamDir: string): Promise<void> =>
  call<void>('install_dlls', { steamDir });

export const removeDlls = (steamDir: string): Promise<void> =>
  call<void>('remove_dlls', { steamDir });

// ==================== SETTINGS ====================

export const loadSettings = (steamDir: string): Promise<ManagerSettings> =>
  call<ManagerSettings>('load_settings', { steamDir });

export const saveSettings = (steamDir: string, settings: ManagerSettings): Promise<void> =>
  call<void>('save_settings', { steamDir, settings });

// ==================== GAME / LUA MANAGEMENT ====================

export const listGames = (steamDir: string): Promise<GameConfig[]> =>
  call<GameConfig[]>('list_games', { steamDir }, { timeoutMs: 60_000 });

export const importLuaFile = (steamDir: string): Promise<GameConfig | null> =>
  call<GameConfig | null>('import_lua_file', { steamDir });

export const openLuaDir = (steamDir: string): Promise<void> =>
  call<void>('open_lua_dir', { steamDir });

// ==================== STARTUP MOVIE ====================

export const listStartupMovies = (steamDir: string): Promise<StartupMovieEntry[]> =>
  call<StartupMovieEntry[]>('list_startup_movies', { steamDir });

export const openStartupMoviesDir = (steamDir: string): Promise<void> =>
  call<void>('open_startup_movies_dir', { steamDir });

/** Opens a file dialog, copies the pick into the drop-in folder, returns its name. */
export const importStartupMovie = (steamDir: string): Promise<string | null> =>
  call<string | null>('import_startup_movie', { steamDir });

// ==================== LUA AUTO IMPORT ====================

export interface AutoImportResult {
  appid: number;
  name: string;
  saved_paths: string[];
  steam_import_path?: string;
  lua_scripts_dir: string;
  imported: boolean;
  manifests_seeded: number;
  manifests_missing: number[];
  manifests_db_missing?: number[];
  no_key_depots?: number[];
  bundle_used?: boolean;
}

export interface InstallReadiness {
  appid: number;
  ready: boolean;
  lua_present: boolean;
  state: string;
  blockers: string[];
}

export const checkInstallReady = (
  appid: number,
  opts?: { steamDir?: string; nodeBaseUrl?: string },
): Promise<InstallReadiness> =>
  call<InstallReadiness>(
    'check_install_ready',
    {
      appid,
      steamDir: opts?.steamDir ?? null,
      nodeBaseUrl: opts?.nodeBaseUrl ?? null,
    },
    { timeoutMs: 90_000 },
  );

export const autoSaveAndImportLua = (
  appid: number,
  gameName: string,
  opts?: { steamDir?: string; luaContent?: string; nodeBaseUrl?: string },
): Promise<AutoImportResult> =>
  call<AutoImportResult>(
    'auto_save_and_import_lua',
    {
      appid,
      gameName,
      steamDir: opts?.steamDir ?? null,
      luaContent: opts?.luaContent ?? null,
      nodeBaseUrl: opts?.nodeBaseUrl ?? null,
    },
    { timeoutMs: 180_000 },
  );

export const getLuaScriptsDir = (): Promise<string> =>
  call<string>('lua_scripts_dir');

export const checkLuaManifest = (appid: number): Promise<boolean> =>
  call<boolean>('check_lua_manifest', { appid });

export interface ManifestRefreshEntry {
  depot_id: number;
  old_gid: string;
  new_gid: string;
}

export interface ManifestRefreshResult {
  appid: number;
  updated: ManifestRefreshEntry[];
  unchanged: number;
  files_written: string[];
  warnings: string[];
}

export const refreshManifestGids = (
  appid: number,
  opts?: { steamDir?: string },
): Promise<ManifestRefreshResult> =>
  call<ManifestRefreshResult>(
    'refresh_manifest_gids',
    { appid, steamDir: opts?.steamDir ?? null },
    { timeoutMs: 120_000 },
  );

export const upsertGame = (steamDir: string, game: GameConfig): Promise<void> =>
  call<void>('upsert_game', { steamDir, game });

export interface SeededDepot {
  depot_id: number;
  gid: string;
  bytes: number;
  path: string;
}

export interface SeedManifestsResult {
  appid: number;
  seeded: SeededDepot[];
  already_cached: number[];
  missing: number[];
  no_key: number[];
  lua_updated: boolean;
  warnings: string[];
}

export interface PrepareInstallReport {
  appid: number;
  steps: string[];
  ready_to_install: boolean;
  blockers: string[];
  warnings: string[];
}

/** One depot, as the mapping layer sees it. */
export type DepotVerdict = 'ready' | 'pin_stale' | 'missing' | 'no_key';

export interface DepotRow {
  depotId: number;
  liveGid: string;
  luaGid: string;
  effectiveGid: string;
  keyPresent: boolean;
  cachedEffective: boolean;
  cachedLive: boolean;
  cachedGids: string[];
  verdict: DepotVerdict;
}

export interface InstallStatus {
  appid: number;
  state: string;
  luaPresent: boolean;
  liveFromCache: boolean;
  ready: boolean;
  blockers: string[];
  counts: Record<string, number>;
  depots: DepotRow[];
}

export const seedManifests = (
  appid: number,
  opts?: { steamDir?: string; nodeBaseUrl?: string },
): Promise<SeedManifestsResult> =>
  call<SeedManifestsResult>(
    'seed_manifests',
    {
      appid,
      steamDir: opts?.steamDir ?? null,
      nodeBaseUrl: opts?.nodeBaseUrl ?? null,
    },
    { timeoutMs: 180_000 },
  );

export const prepareInstall = (
  appid: number,
  opts?: { steamDir?: string; nodeBaseUrl?: string },
): Promise<PrepareInstallReport> =>
  call<PrepareInstallReport>(
    'prepare_install',
    {
      appid,
      steamDir: opts?.steamDir ?? null,
      nodeBaseUrl: opts?.nodeBaseUrl ?? null,
    },
    { timeoutMs: 240_000 },
  );

/** Read-only per-depot mapping for ANY appid (no downloads, no writes). */
export const installStatus = (
  appid: number,
  opts?: { steamDir?: string },
): Promise<InstallStatus> =>
  call<InstallStatus>(
    'install_status',
    { appid, steamDir: opts?.steamDir ?? null },
    { timeoutMs: 60_000 },
  );

export interface AutoFixReport {
  appid: number;
  steps: string[];
  warnings: string[];
  acf_removed: boolean;
  acf_backup: string;
  pins_cleaned: number;
  seeded: number[];
  already_cached: number[];
  missing: number[];
  no_key: number[];
  next_step: string;
}

export const autoFixDownload = (
  appid: number,
  opts?: { steamDir?: string; nodeBaseUrl?: string },
): Promise<AutoFixReport> =>
  call<AutoFixReport>(
    'auto_fix_download',
    {
      appid,
      steamDir: opts?.steamDir ?? null,
      nodeBaseUrl: opts?.nodeBaseUrl ?? null,
    },
    { timeoutMs: 240_000 },
  );

export const saveManifestCodeOverrides = (steamDir: string, text: string): Promise<number> =>
  call<number>('save_manifest_code_overrides', { steamDir, text });

export const readManifestCodeOverrides = (steamDir: string): Promise<string> =>
  call<string>('read_manifest_code_overrides', { steamDir });

export const clearManifestCodeOverrides = (steamDir: string): Promise<void> =>
  call<void>('clear_manifest_code_overrides', { steamDir });

export interface FixLuaReport {
  appid: number;
  steps: string[];
  lua_created: boolean;
  fixed_keys: number[];
  refreshed_gids: number[];
  seeded: number[];
  missing_manifests: number[];
  no_key_remaining: number[];
  warnings: string[];
}

export const fixLua = (
  appid: number,
  opts?: { steamDir?: string; nodeBaseUrl?: string },
): Promise<FixLuaReport> =>
  call<FixLuaReport>(
    'fix_lua',
    {
      appid,
      steamDir: opts?.steamDir ?? null,
      nodeBaseUrl: opts?.nodeBaseUrl ?? null,
    },
    { timeoutMs: 300_000 },
  );

export interface FixLuaProgress {
  appid: number;
  phase: string;
  done: number;
  total: number;
  message: string;
}

export const onFixLuaProgress = (
  cb: (p: FixLuaProgress) => void,
): Promise<UnlistenFn> =>
  listen<FixLuaProgress>('fix-lua-progress', (e) => cb(e.payload));

export const onRefreshManifestsProgress = (
  cb: (p: FixLuaProgress) => void,
): Promise<UnlistenFn> =>
  listen<FixLuaProgress>('refresh-manifests-progress', (e) => cb(e.payload));

export const deleteGame = (steamDir: string, appid: number): Promise<string> =>
  call<string>('delete_game', { steamDir, appid });

export const setGameEnabled = (
  steamDir: string,
  appid: number,
  enabled: boolean,
): Promise<void> => call<void>('set_game_enabled', { steamDir, appid, enabled });

// ==================== INSTALL HEALTH (ghost detector) ====================

export interface GameHealth {
  appid: number;
  name: string;
  stateFlags: number;
  installDir: string;
  dirExists: boolean;
  bytesOnDisk: number;
  fileCount: number;
  hasExe: boolean;
  acfSizeOnDisk: number;
  buildId: string;
  luaManaged: boolean;
  health: string;
  canAutoClean: boolean;
  ownershipDenied: boolean;
  manifest401s: number;
  manifestsCached: number;
  manifestsTotal: number;
}

export const scanInstallHealth = (steamDir: string): Promise<GameHealth[]> =>
  call<GameHealth[]>('scan_install_health', { steamDir }, { timeoutMs: 180_000 });

export const cleanGhost = (
  steamDir: string,
  appid: number,
  force: boolean,
): Promise<string> => call<string>('clean_ghost', { steamDir, appid, force });

export const injectLocalGame = (
  steamDir: string,
  appid: number,
  sourceDir: string,
): Promise<string> =>
  call<string>('inject_local_game', { steamDir, appid, sourceDir }, { timeoutMs: 600_000 });

export const selectSourceDir = (): Promise<string | null> =>
  call<string | null>('select_source_dir');

export const triggerSteamInstall = (appid: number): Promise<void> =>
  call<void>('trigger_steam_install', { appid });

export interface SdkReport {
  appid: number;
  installPath: string;
  sdk: string;
  arch: string;
  steamApi: boolean;
  eos: boolean;
  goldberg: boolean;
  anticheat: string[];
  unlockable: string;
  note: string;
}

export const detectGameSdk = (steamDir: string, appid: number): Promise<SdkReport> =>
  call<SdkReport>('detect_game_sdk', { steamDir, appid }, { timeoutMs: 120_000 });

// ==================== APP METADATA ====================

export const fetchAppMetadata = (appid: number): Promise<AppMetadata> =>
  call<AppMetadata>('fetch_app_metadata', { appid });

export const resolveAppNames = (appids: number[]): Promise<Record<string, string>> =>
  call<Record<string, string>>('resolve_app_names', { appids }, { timeoutMs: 60_000 });

// ==================== LOGS ====================

export const readLogs = (steamDir: string): Promise<LogFile[]> =>
  call<LogFile[]>('read_logs', { steamDir }, { timeoutMs: 60_000 });

// ==================== GITHUB / UPDATER ====================

export const checkGithubRelease = (dotEnabled: boolean): Promise<GitHubReleaseInfo> =>
  call<GitHubReleaseInfo>('check_github_release', { dotEnabled });

export const resolveGithubDomainWithDot = (host: string): Promise<string[]> =>
  call<string[]>('resolve_github_domain_with_dot', { host });

export const testGithubDnsLatency = (host: string): Promise<DnsLatencyReport> =>
  call<DnsLatencyReport>('test_github_dns_latency', { host });

export const checkUpdateChannel = (
  channel: string,
  dotEnabled: boolean,
): Promise<UpdateCheckInfo> =>
  call<UpdateCheckInfo>('check_update_channel', { channel, dotEnabled });

export const installUpdateChannel = (
  channel: string,
  dotEnabled: boolean,
): Promise<void> =>
  call<void>('install_update_channel', { channel, dotEnabled }, { timeoutMs: 900_000 });

// ==================== UPDATE EVENTS ====================

export interface UpdateProgress {
  chunk: number;
  total: number | null;
}

export const onUpdateProgress = (
  cb: (progress: UpdateProgress) => void,
): Promise<UnlistenFn> =>
  listen<UpdateProgress>('update-progress', (event) => cb(event.payload));

export const onUpdateFinished = (cb: () => void): Promise<UnlistenFn> =>
  listen('update-finished', () => cb());

// ==================== STEAM PROCESS ====================

export const closeSteam = (): Promise<void> => call<void>('close_steam');

export const restartSteam = (steamDir: string): Promise<void> =>
  call<void>('restart_steam', { steamDir });

// ==================== WINDOW ====================

export const minimizeWindow = (): Promise<void> => call<void>('minimize_window');

export const closeWindow = (): Promise<void> => call<void>('close_window');

// ==================== VERSION CHECK ====================

export const checkVersionRequirement = (): Promise<VersionCheckInfo> =>
  call<VersionCheckInfo>('check_version_requirement');

// ==================== DIAGNOSTICS ====================

/** Which endpoints this build resolves to (support reports). */
export const getRuntimeEndpoints = (): Promise<RuntimeEndpoints> =>
  call<RuntimeEndpoints>('get_runtime_endpoints');

// ==================== BROWSER ====================

export const openInBrowser = (url: string): Promise<void> =>
  call<void>('open_in_browser', { url });

// ==================== OAUTH ====================

export const startOauthCallbackListener = (
  port = 17375,
  timeoutSecs = 90,
): Promise<void> =>
  call<void>('start_oauth_callback_listener', { port, timeoutSecs });

// ==================== AUTOSTART / WINDOW ====================

export const isAutostartEnabled = (): Promise<boolean> =>
  call<boolean>('plugin:autostart|is_enabled');

export const setAutostartEnabled = (enabled: boolean): Promise<void> =>
  enabled
    ? call<void>('plugin:autostart|enable')
    : call<void>('plugin:autostart|disable');

export const getWindowRemember = (): Promise<boolean> =>
  call<boolean>('get_window_remember');

export const setWindowRemember = (remember: boolean): Promise<void> =>
  call<void>('set_window_remember', { remember });
