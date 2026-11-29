/**
 * Single choke point for every backend call.
 *
 * Before this file, components called `invoke()` directly and each one decided
 * its own error handling — which meant a `{ code, message }` object from Rust
 * and a plain string from an older command both landed in `catch (err)` and got
 * rendered as "[object Object]" or "undefined". Everything now goes through
 * `call()`, which:
 *
 *  - normalises both error shapes into one `ApiError`,
 *  - bounds every request with a timeout so a hung provider cannot freeze a tab,
 *  - retries only errors the backend marked retryable,
 *  - collapses duplicate in-flight reads (two tabs asking for the same status
 *    share one request instead of racing).
 */

import { invoke } from '@tauri-apps/api/core';

export interface ApiErrorShape {
  code: string;
  message: string;
  detail?: string;
}

/** Errors that are worth retrying — mirrors `AppError::is_retryable` in Rust. */
const RETRYABLE_CODES = new Set(['network', 'provider_unavailable', 'http', 'timeout']);

/** Read-only commands: safe to collapse concurrent duplicates. */
const READ_ONLY = new Set([
  'scan_state',
  'scan_install_health',
  'list_games',
  'read_logs',
  'load_settings',
  'install_status',
  'check_install_ready',
  'detect_steam_dir',
  'detect_game_sdk',
  'fetch_app_metadata',
  'fetch_manifest_lua',
  'check_lua_manifest',
  'search_steam_games',
  'get_steam_game_detail',
  'resolve_app_names',
  'check_github_release',
  'check_update_channel',
  'check_version_requirement',
  'lua_scripts_dir',
  'get_runtime_endpoints',
  'read_manifest_code_overrides',
  'get_window_remember',
]);

export class ApiError extends Error implements ApiErrorShape {
  code: string;
  detail?: string;

  constructor(shape: ApiErrorShape) {
    super(shape.message);
    this.name = 'ApiError';
    this.code = shape.code;
    this.detail = shape.detail;
  }

  get retryable(): boolean {
    return RETRYABLE_CODES.has(this.code);
  }

  /** One line suitable for a toast. */
  get display(): string {
    return this.detail ? `${this.message} (${this.detail})` : this.message;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/** Turn anything the bridge can throw into a typed error. */
export function toApiError(raw: unknown): ApiError {
  if (raw instanceof ApiError) return raw;

  if (typeof raw === 'string') {
    return new ApiError({ code: 'internal', message: raw });
  }

  if (raw && typeof raw === 'object') {
    const shape = raw as Record<string, unknown>;
    const code = typeof shape.code === 'string' ? shape.code : 'internal';
    const message =
      typeof shape.message === 'string'
        ? shape.message
        : typeof shape.error === 'string'
          ? shape.error
          : 'Unexpected backend error';
    const detail = typeof shape.detail === 'string' ? shape.detail : undefined;
    return new ApiError({ code, message, detail });
  }

  return new ApiError({ code: 'internal', message: String(raw ?? 'Unknown error') });
}

export interface CallOptions {
  /** Hard deadline in ms. Defaults to 30s; long repairs should pass more. */
  timeoutMs?: number;
  /** Extra attempts for retryable failures. Defaults to 1. */
  retries?: number;
  /** Force or suppress duplicate collapsing. */
  dedupe?: boolean;
  /** Label used for the dedupe key. Defaults to command + args. */
  key?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const inFlight = new Map<string, Promise<unknown>>();

function stableKey(command: string, args: Record<string, unknown> | undefined): string {
  if (!args) return command;
  const keys = Object.keys(args).sort();
  try {
    return `${command}:${JSON.stringify(args, keys)}`;
  } catch {
    return command;
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, command: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new ApiError({
          code: 'timeout',
          message: 'The backend did not answer in time',
          detail: command,
        }),
      );
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Invoke a Tauri command with timeout, retry and dedupe.
 *
 * @throws {ApiError} always — never a raw string or bridge object.
 */
export async function call<T>(
  command: string,
  args?: Record<string, unknown>,
  options: CallOptions = {},
): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, retries = 1 } = options;
  const dedupe = options.dedupe ?? READ_ONLY.has(command);
  const key = options.key ?? stableKey(command, args);

  if (dedupe) {
    const existing = inFlight.get(key);
    if (existing) return existing as Promise<T>;
  }

  const run = async (): Promise<T> => {
    let lastError: ApiError | null = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (attempt > 0) await delay(250 * 2 ** (attempt - 1));
      try {
        const result = await withTimeout(
          invoke<T>(command, args as Record<string, unknown> | undefined),
          timeoutMs,
          command,
        );
        return result;
      } catch (raw) {
        const error = toApiError(raw);
        lastError = error;
        if (!error.retryable || attempt === retries) throw error;
      }
    }
    throw lastError ?? new ApiError({ code: 'internal', message: 'Unreachable' });
  };

  const promise = run();
  if (dedupe) {
    inFlight.set(key, promise);
    promise.then(
      () => inFlight.delete(key),
      () => inFlight.delete(key),
    );
  }
  return promise;
}

/** Fire-and-forget helper for optional telemetry-style calls. */
export function callQuiet<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  return call<T>(command, args, { retries: 0 }).catch(() => null);
}
