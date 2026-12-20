import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APP_LOGS_STORAGE_KEY,
  AppLogService,
  SERVER_LOGS_CACHE_KEY,
  UnifiedLogEntry,
  redactLogText,
} from './app-log.service';

function makeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    api: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      get length() {
        return map.size;
      },
    },
  };
}

describe('AppLogService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('redacts Bearer tokens, JWTs, and passwords', () => {
    const raw =
      'Header Bearer myToken123 jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig9999 password=superSecret {"password":"hidden"}';
    const redacted = redactLogText(raw);

    expect(redacted).not.toContain('myToken123');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redacted).not.toContain('superSecret');
    expect(redacted).not.toContain('hidden');
    expect(redacted).toContain('[REDACTED]');
    expect(redacted).toContain('[REDACTED_JWT]');
  });

  it('caches and clears server logs offline in localStorage', () => {
    const storage = makeStorage();
    vi.stubGlobal('localStorage', storage.api);

    const service = new AppLogService();
    const serverEntries: UnifiedLogEntry[] = [
      {
        id: 'srv-1',
        timestamp: '2026-12-19T12:00:00Z',
        level: 'ERROR',
        source: 'SERVER',
        logger: 'FoodIntakeService',
        message: 'Sample failure',
      },
    ];

    service.saveServerLogsCache(serverEntries);
    expect(service.serverLogsCache()).toHaveLength(1);
    expect(storage.map.has(SERVER_LOGS_CACHE_KEY)).toBe(true);

    service.clearServerLogsCache();
    expect(service.serverLogsCache()).toHaveLength(0);
    expect(storage.map.has(SERVER_LOGS_CACHE_KEY)).toBe(false);
  });

  it('formats unified logs for export and clears local app logs', () => {
    const storage = makeStorage();
    vi.stubGlobal('localStorage', storage.api);
    storage.api.setItem(
      APP_LOGS_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'app-1',
          timestamp: '2026-12-19T12:00:00Z',
          level: 'WARN',
          source: 'APP',
          logger: 'console.warn',
          message: 'Offline mode active',
          route: '/tasks',
        },
      ])
    );

    const service = new AppLogService();
    const text = service.formatLogsForExport([
      {
        id: 'app-1',
        timestamp: '2026-12-19T12:00:00Z',
        level: 'WARN',
        source: 'APP',
        logger: 'console.warn',
        message: 'Offline mode active',
        route: '/tasks',
        detail: 'stack line',
      },
    ]);

    expect(text).toContain('APP | WARN | console.warn [/tasks] | Offline mode active');
    expect(text).toContain('stack line');

    service.clearAppLogs();
    expect(service.appLogs()).toHaveLength(0);
    expect(storage.map.has(APP_LOGS_STORAGE_KEY)).toBe(false);
  });
});
