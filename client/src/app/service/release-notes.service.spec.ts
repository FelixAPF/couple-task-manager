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

function setup(response: 'ok' | 'fail' = 'ok') {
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

  const sample: ReleaseNotes = {
    version: '3.64',
    date: '2026-12-24',
    title: 'Nouveautés',
    summary: 'Résumé',
    imageUrl: 'releases/v3.64.jpg',
    highlights: ['Point 1', 'Point 2'],
  };

  const http = {
    get: vi.fn(() =>
      response === 'ok' ? of(sample) : throwError(() => ({ status: 0 }))
    ),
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
  return { service, map, sample, http };
}

describe('ReleaseNotesService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches latest notes and shows once until marked seen', async () => {
    const { service, map, sample, http } = setup('ok');
    const fetched = await firstValueFrom(service.fetchLatest());

    expect(http.get).toHaveBeenCalledOnce();
    expect(fetched).toEqual(sample);
    expect(service.shouldAutoShow(fetched)).toBe(true);

    service.markVersionSeen('3.64');
    expect(map.get(LAST_SEEN_RELEASE_KEY)).toBe('3.64');
    expect(service.shouldAutoShow(fetched)).toBe(false);
    expect(service.shouldAutoShow({ ...sample, version: '3.65' })).toBe(true);
  });

  it('fails gracefully when offline', async () => {
    const { service } = setup('fail');
    const fetched = await firstValueFrom(service.fetchLatest());
    expect(fetched).toBeNull();
    expect(service.shouldAutoShow(fetched)).toBe(false);
  });
});
