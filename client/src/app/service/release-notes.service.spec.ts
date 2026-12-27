import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { firstValueFrom, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LAST_SEEN_RELEASE_KEY,
  ReleaseNotes,
  ReleaseNotesService,
} from './release-notes.service';

function setup(serverMode: 'ok' | 'empty' | 'fail', jsonMode: 'ok' | 'fail' = 'ok') {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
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
  });

  const serverNotes: ReleaseNotes = {
    version: '3.65',
    date: '2026-12-25',
    title: 'Depuis admin',
    summary: 'Publié à chaud',
    imageUrl: 'data:image/jpeg;base64,/9j/',
    highlights: ['Admin 1'],
  };
  const bundledNotes: ReleaseNotes = {
    version: '3.64',
    date: '2026-12-24',
    title: 'Nouveautés JSON',
    summary: 'Bundled',
    imageUrl: 'releases/v3.64.jpg',
    highlights: ['Point 1'],
  };

  const http = {
    get: vi.fn((url: string) => {
      if (url.includes('release-notes/latest')) {
        if (serverMode === 'ok') return of(serverNotes);
        if (serverMode === 'empty') return of(null);
        return throwError(() => ({ status: 0 }));
      }
      return jsonMode === 'ok'
        ? of(bundledNotes)
        : throwError(() => ({ status: 0 }));
    }),
  };

  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      ReleaseNotesService,
    ],
  });

  const service = runInInjectionContext(injector, () =>
    injector.get(ReleaseNotesService)
  );
  return { service, map, serverNotes, bundledNotes, http };
}

describe('ReleaseNotesService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefers backend-published release notes and tracks seen version', async () => {
    const { service, map, serverNotes, http } = setup('ok');
    const fetched = await firstValueFrom(service.fetchLatest());

    expect(http.get).toHaveBeenCalledTimes(2);
    expect(fetched).toEqual(serverNotes);
    expect(service.shouldAutoShow(fetched)).toBe(true);

    service.markVersionSeen('3.65');
    expect(map.get(LAST_SEEN_RELEASE_KEY)).toBe('3.65');
    expect(service.shouldAutoShow(fetched)).toBe(false);
    expect(service.shouldAutoShow({ ...serverNotes, version: '3.66' })).toBe(true);
  });

  it('falls back to bundled latest.json when backend has none or is offline', async () => {
    const emptyCtx = setup('empty', 'ok');
    expect(await firstValueFrom(emptyCtx.service.fetchLatest())).toEqual(
      emptyCtx.bundledNotes
    );

    const failCtx = setup('fail', 'ok');
    expect(await firstValueFrom(failCtx.service.fetchLatest())).toEqual(
      failCtx.bundledNotes
    );
  });

  it('uses newer bundled news over stale admin content and never reopens older releases', async () => {
    const {service, bundledNotes, serverNotes} = setup('ok');
    bundledNotes.version = '3.71';
    expect(await firstValueFrom(service.fetchLatest())).toEqual(bundledNotes);
    service.markVersionSeen('3.71');
    expect(service.shouldAutoShow(serverNotes)).toBe(false);
    serverNotes.version = '3.71';
    expect(await firstValueFrom(service.fetchLatest())).toEqual(serverNotes);
  });

  it('returns null gracefully when both backend and json are unavailable', async () => {
    const { service } = setup('fail', 'fail');
    const fetched = await firstValueFrom(service.fetchLatest());
    expect(fetched).toBeNull();
    expect(service.shouldAutoShow(fetched)).toBe(false);
  });
});
