import { Injectable, signal } from '@angular/core';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
export type LogSource = 'APP' | 'SERVER';

export interface UnifiedLogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  source: LogSource;
  logger: string;
  message: string;
  detail?: string | null;
  route?: string | null;
  thread?: string | null;
}

export const APP_LOGS_STORAGE_KEY = 'ctm_app_logs_v1';
export const SERVER_LOGS_CACHE_KEY = 'ctm_server_logs_cache_v1';
const MAX_APP_LOGS = 300;
const MAX_SERVER_LOGS_CACHE = 300;
const MAX_MESSAGE_LEN = 1200;
const MAX_DETAIL_LEN = 2000;

const BEARER_REGEX = /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_REGEX = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;
const PASSWORD_REGEX = /("?password"?\s*[:=]\s*"?)[^"\s,;]+/gi;

let installed = false;
let isCapturing = false;
let idCounter = 1;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const memoryEntries: UnifiedLogEntry[] = [];
const listeners = new Set<(entries: UnifiedLogEntry[]) => void>();

export function redactLogText(input: string): string {
  if (!input) return '';
  return input
    .replace(BEARER_REGEX, '$1[REDACTED]')
    .replace(JWT_REGEX, '[REDACTED_JWT]')
    .replace(PASSWORD_REGEX, '$1[REDACTED]');
}

function truncateText(input: string, maxLen: number): string {
  if (input.length <= maxLen) return input;
  return `${input.slice(0, maxLen)}...`;
}

function safeFormatArg(arg: unknown): { text: string; stack?: string } {
  if (arg instanceof Error) {
    return {
      text: `${arg.name}: ${arg.message}`,
      stack: arg.stack || undefined,
    };
  }
  if (typeof arg === 'string') {
    return { text: arg };
  }
  if (
    typeof arg === 'number' ||
    typeof arg === 'boolean' ||
    arg === null ||
    arg === undefined
  ) {
    return { text: String(arg) };
  }
  try {
    const seen = new WeakSet<object>();
    return {
      text: JSON.stringify(arg, (_k, val) => {
        if (val instanceof Error) {
          return { name: val.name, message: val.message };
        }
        if (typeof val === 'object' && val !== null) {
          if (seen.has(val)) return '[Circular]';
          seen.add(val);
        }
        return val;
      }),
    };
  } catch {
    return { text: '[Unserializable]' };
  }
}

function readStoredLogs(key: string): UnifiedLogEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStoredLogs(key: string, entries: UnifiedLogEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    // Ignore storage quota or private mode failures.
  }
}

function notifyListeners(): void {
  const snapshot = [...memoryEntries];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function schedulePersistAppLogs(immediate = false): void {
  if (immediate) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    writeStoredLogs(APP_LOGS_STORAGE_KEY, memoryEntries);
    return;
  }
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeStoredLogs(APP_LOGS_STORAGE_KEY, memoryEntries);
  }, 400);
}

function recordAppLog(level: LogLevel, logger: string, args: unknown[]): void {
  if (isCapturing) return;
  isCapturing = true;
  try {
    const parts: string[] = [];
    const details: string[] = [];
    for (const arg of args) {
      const formatted = safeFormatArg(arg);
      parts.push(formatted.text);
      if (formatted.stack) {
        details.push(formatted.stack);
      }
    }

    const rawMessage = parts.join(' ').trim() || '(empty)';
    const entry: UnifiedLogEntry = {
      id: `app-${Date.now()}-${idCounter++}`,
      timestamp: new Date().toISOString(),
      level,
      source: 'APP',
      logger,
      message: truncateText(redactLogText(rawMessage), MAX_MESSAGE_LEN),
      detail:
        details.length > 0
          ? truncateText(redactLogText(details.join('\n\n')), MAX_DETAIL_LEN)
          : null,
      route:
        typeof window !== 'undefined' && window.location
          ? window.location.pathname
          : null,
    };

    memoryEntries.unshift(entry);
    if (memoryEntries.length > MAX_APP_LOGS) {
      memoryEntries.length = MAX_APP_LOGS;
    }
    notifyListeners();
    schedulePersistAppLogs(level === 'ERROR' || level === 'WARN');
  } finally {
    isCapturing = false;
  }
}

export function installGlobalConsoleLogCapture(): void {
  if (installed || typeof console === 'undefined') return;
  installed = true;

  const stored = readStoredLogs(APP_LOGS_STORAGE_KEY);
  if (stored.length > 0 && memoryEntries.length === 0) {
    memoryEntries.push(...stored.slice(0, MAX_APP_LOGS));
  }

  const levels: Array<{ method: keyof Console; level: LogLevel }> = [
    { method: 'debug', level: 'DEBUG' },
    { method: 'log', level: 'INFO' },
    { method: 'info', level: 'INFO' },
    { method: 'warn', level: 'WARN' },
    { method: 'error', level: 'ERROR' },
  ];

  for (const { method, level } of levels) {
    const original = console[method];
    if (typeof original !== 'function') continue;
    (console as unknown as Record<string, (...a: unknown[]) => void>)[method] = (
      ...args: unknown[]
    ) => {
      try {
        (original as (...a: unknown[]) => void).apply(console, args);
      } finally {
        recordAppLog(level, `console.${String(method)}`, args);
      }
    };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('error', (event: ErrorEvent) => {
      const target = event.error instanceof Error ? event.error : event.message;
      recordAppLog('ERROR', 'window.error', [target || 'Uncaught error']);
    });
    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      recordAppLog('ERROR', 'unhandledrejection', [event.reason ?? 'Unhandled promise rejection']);
    });
    window.addEventListener('pagehide', () => {
      schedulePersistAppLogs(true);
    });
  }
}

@Injectable({
  providedIn: 'root',
})
export class AppLogService {
  readonly appLogs = signal<UnifiedLogEntry[]>(this.initialAppLogs());
  readonly serverLogsCache = signal<UnifiedLogEntry[]>(
    readStoredLogs(SERVER_LOGS_CACHE_KEY).slice(0, MAX_SERVER_LOGS_CACHE)
  );

  constructor() {
    listeners.add((entries) => {
      this.appLogs.set(entries);
    });
  }

  private initialAppLogs(): UnifiedLogEntry[] {
    if (memoryEntries.length > 0) {
      return [...memoryEntries];
    }
    const stored = readStoredLogs(APP_LOGS_STORAGE_KEY).slice(0, MAX_APP_LOGS);
    memoryEntries.push(...stored);
    return [...memoryEntries];
  }

  clearAppLogs(): void {
    memoryEntries.length = 0;
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(APP_LOGS_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
    this.appLogs.set([]);
    notifyListeners();
  }

  saveServerLogsCache(entries: UnifiedLogEntry[]): void {
    const trimmed = entries.slice(0, MAX_SERVER_LOGS_CACHE);
    this.serverLogsCache.set(trimmed);
    writeStoredLogs(SERVER_LOGS_CACHE_KEY, trimmed);
  }

  clearServerLogsCache(): void {
    this.serverLogsCache.set([]);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(SERVER_LOGS_CACHE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
  }

  formatLogsForExport(entries: UnifiedLogEntry[]): string {
    return entries
      .map((e) => {
        const routePart = e.route ? ` [${e.route}]` : '';
        const detailPart = e.detail ? `\n${e.detail}` : '';
        return `${e.timestamp} | ${e.source} | ${e.level} | ${e.logger}${routePart} | ${e.message}${detailPart}`;
      })
      .join('\n');
  }
}
