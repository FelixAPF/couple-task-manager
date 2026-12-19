import '@angular/compiler';
import { HttpClient, HttpRequest, HttpResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { environment } from '../../environment';
import { AuthInterceptor } from '../../interceptors/auth.interceptor';
import { AuthService } from '../../service/auth.service';
import { HouseholdService } from '../../service/household.service';
import { OfflineAssetCacheService } from '../../service/offline-asset-cache.service';
import { OfflineStateService } from '../../service/offline-state.service';
import { PrivateImagePipe } from './private-image.pipe';

beforeEach(() => vi.stubGlobal('document', { baseURI: 'https://app.example/' }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads private images with a fresh URL and releases the blob after navigation', () => {
  const get = vi.fn(() => of(new Blob(['image'], { type: 'image/png' })));
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: { get } }] });
  const pipe = runInInjectionContext(injector, () => new PrivateImagePipe());
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const image = environment.apiUrl + 'files/photo.png?w=200';
  let displayed = '';
  const sub = pipe.transform(image).subscribe(url => displayed = url ?? '');
  expect(get).toHaveBeenCalledWith(image + '&private=1', expect.objectContaining({ responseType: 'blob' }));
  expect(displayed.startsWith('blob:')).toBe(true);
  sub.unsubscribe();
  expect(revoke).toHaveBeenCalledWith(displayed);
  pipe.transform('https://images.example/photo.png').subscribe();
  expect(get).toHaveBeenCalledTimes(1);
});

it('deduplicates concurrent loads and suppresses retry storms after 404 errors', () => {
  const missingUrl = environment.apiUrl + 'files/missing-avatar.jpg';
  const liveUrl = environment.apiUrl + 'files/live-avatar.jpg';
  const get = vi.fn((url: string) =>
    url.includes('missing-avatar')
      ? throwError(() => ({ status: 404 }))
      : of(new Blob(['image'], { type: 'image/jpeg' }))
  );
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: { get } }] });
  const pipeA = runInInjectionContext(injector, () => new PrivateImagePipe());
  const pipeB = runInInjectionContext(injector, () => new PrivateImagePipe());

  const sub1 = pipeA.transform(liveUrl).subscribe();
  const sub2 = pipeB.transform(liveUrl).subscribe();
  expect(get).toHaveBeenCalledTimes(1);
  sub1.unsubscribe();
  sub2.unsubscribe();

  let fallback: string | null = 'unset';
  pipeA.transform(missingUrl).subscribe(v => (fallback = v));
  pipeB.transform(missingUrl).subscribe(v => (fallback = v));
  pipeA.transform(missingUrl).subscribe(v => (fallback = v));
  expect(fallback).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
});

it('sends bearer credentials only to protected requests on the configured API origin', () => {
  const injector = Injector.create({ providers: [{ provide: AuthService, useValue: { getToken: () => 'test' } }] });
  const interceptor = runInInjectionContext(injector, () => new AuthInterceptor());
  const handle = vi.fn((request: HttpRequest<unknown>) => of(new HttpResponse()));
  for (const url of [environment.apiUrl + 'files/a.png', environment.apiUrl + 'auth/login',
    'https://example.org/files/a.png', environment.apiUrl.replace(/\/$/, '.example/') + 'files/a.png']) {
    interceptor.intercept(new HttpRequest('GET', url), { handle }).subscribe();
  }
  expect(handle.mock.calls.map(([req]) => req.headers.get('Authorization'))).toEqual(['Bearer test', null, null, null]);
});

it('persists blobs to OfflineAssetCacheService and falls back to cached blob when offline or failing', async () => {
  const stored = new Map<string, Blob>();
  const putBlob = vi.fn(async (url: string, blob: Blob, householdId?: number | null) => {
    stored.set(`${householdId}::${url}`, blob);
  });
  const getBlob = vi.fn(async (url: string, householdId?: number | null) => {
    return stored.get(`${householdId}::${url}`) ?? null;
  });

  const network = { onLine: true };
  vi.stubGlobal('navigator', network);

  const online$ = new Subject<void>();
  let offlineFlag = false;
  const get = vi
    .fn()
    .mockReturnValueOnce(of(new Blob(['img-bytes'], { type: 'image/png' })))
    .mockReturnValueOnce(throwError(() => ({ status: 0 })));

  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: { get } },
      { provide: OfflineAssetCacheService, useValue: { putBlob, getBlob } },
      { provide: OfflineStateService, useValue: { isOffline: () => offlineFlag, online$ } },
      { provide: HouseholdService, useValue: { getCurrentHousehold: () => ({ id: 7 }) } },
    ],
  });

  const pipe = runInInjectionContext(injector, () => new PrivateImagePipe());
  const image = environment.apiUrl + 'files/meal-1.png';
  const revoke = vi.spyOn(URL, 'revokeObjectURL');

  let firstUrl: string | null = null;
  const sub1 = pipe.transform(image).subscribe((u) => (firstUrl = u));
  expect(firstUrl?.startsWith('blob:')).toBe(true);
  expect(putBlob).toHaveBeenCalledTimes(1);
  sub1.unsubscribe();

  // Next load errors over HTTP, should fall back to cached IndexedDB blob
  let secondUrl: string | null = null;
  const sub2 = pipe.transform(image).subscribe((u) => (secondUrl = u));
  await vi.waitFor(() => {
    expect(secondUrl?.startsWith('blob:')).toBe(true);
  });
  expect(getBlob).toHaveBeenCalledTimes(1);
  sub2.unsubscribe();
  expect(revoke).toHaveBeenCalledWith(secondUrl);

  // When offline, skips HttpClient.get and serves directly from OfflineAssetCacheService
  network.onLine = false;
  offlineFlag = true;
  let thirdUrl: string | null = null;
  const sub3 = pipe.transform(image).subscribe((u) => (thirdUrl = u));
  await vi.waitFor(() => {
    expect(thirdUrl?.startsWith('blob:')).toBe(true);
  });
  expect(get).toHaveBeenCalledTimes(2);
  sub3.unsubscribe();
});

it('clears image failure cooldown when OfflineStateService.online$ emits', async () => {
  const online$ = new Subject<void>();
  const get = vi
    .fn()
    .mockReturnValueOnce(throwError(() => ({ status: 0 })))
    .mockReturnValueOnce(of(new Blob(['recovered'], { type: 'image/png' })));

  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: { get } },
      {
        provide: OfflineAssetCacheService,
        useValue: { putBlob: vi.fn(async () => {}), getBlob: vi.fn(async () => null) },
      },
      { provide: OfflineStateService, useValue: { isOffline: () => false, online$ } },
    ],
  });

  const pipe = runInInjectionContext(injector, () => new PrivateImagePipe());
  const url = environment.apiUrl + 'files/recover.png';

  let val: string | null = 'unset';
  pipe.transform(url).subscribe((v) => (val = v));
  await vi.waitFor(() => {
    expect(val).toBeNull();
  });

  // Cooldown suppresses immediate retry
  pipe.transform(url).subscribe((v) => (val = v));
  expect(get).toHaveBeenCalledTimes(1);

  // Back online clears cooldown
  online$.next();
  let recovered: string | null = null;
  const sub = pipe.transform(url).subscribe((v) => (recovered = v));
  expect(recovered?.startsWith('blob:')).toBe(true);
  expect(get).toHaveBeenCalledTimes(2);
  sub.unsubscribe();
});
