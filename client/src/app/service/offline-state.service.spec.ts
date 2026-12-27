import '@angular/compiler';
import { HttpClient, HttpContext, HttpRequest, HttpResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { Preferences } from '@capacitor/preferences';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { environment } from '../environment';

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(),
    set: vi.fn(),
    remove: vi.fn(),
  },
}));
import { AuthInterceptor } from '../interceptors/auth.interceptor';
import { AuthService } from './auth.service';
import { HouseholdService } from './household.service';
import {
  OfflineStateService,
  REACHABILITY_CHECK,
  clearAllOfflineStorage,
  isTransientNetworkError,
} from './offline-state.service';
import { PushNotificationService } from './push.notification.service';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

let mockStorage: ReturnType<typeof createMemoryStorage>;
let mockWindow: EventTarget;
let mockNavigator: { onLine: boolean };

beforeEach(() => {
  mockStorage = createMemoryStorage();
  mockWindow = new EventTarget();
  mockNavigator = { onLine: true };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('navigator', mockNavigator);
  vi.stubGlobal('document', { baseURI: 'https://app.example/' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('transitions syncStatus across SYNCED, STALE, SYNCING, OFFLINE and emits online$ on recovery', async () => {
  const http = { get: vi.fn(() => of('1.0.0')) };
  const injector = Injector.create({
    providers: [{ provide: HttpClient, useValue: http }],
  });
  const offlineState = runInInjectionContext(injector, () => new OfflineStateService());
  let recoveries = 0;
  offlineState.online$.subscribe(() => recoveries++);

  expect(offlineState.syncStatus()).toBe('SYNCED');

  offlineState.markDomainStale('household', true);
  expect(offlineState.syncStatus()).toBe('STALE');

  offlineState.setDomainSyncing('shopping', true);
  expect(offlineState.syncStatus()).toBe('SYNCING');

  offlineState.setQueueCount('shopping', 2);
  expect(offlineState.pendingSyncCount()).toBe(2);
  offlineState.setDomainSyncing('shopping', false);
  expect(offlineState.syncStatus()).toBe('SYNCING');

  offlineState.reportOutage();
  expect(offlineState.syncStatus()).toBe('OFFLINE');
  expect(offlineState.isOffline()).toBe(true);

  offlineState.reportOnline();
  expect(recoveries).toBe(1);
  expect(offlineState.isOffline()).toBe(false);
  expect(offlineState.syncStatus()).toBe('SYNCING');

  offlineState.setQueueCount('shopping', 0);
  offlineState.markDomainStale('household', false);
  expect(offlineState.syncStatus()).toBe('SYNCED');

  mockNavigator.onLine = false;
  mockWindow.dispatchEvent(new Event('offline'));
  expect(offlineState.syncStatus()).toBe('OFFLINE');

  mockNavigator.onLine = true;
  mockWindow.dispatchEvent(new Event('online'));
  await offlineState.checkReachabilityNow();
  expect(recoveries).toBe(2);
  expect(offlineState.isOffline()).toBe(false);

  offlineState.ngOnDestroy();
});

it('checkReachabilityNow probes /version and updates online/outage state', async () => {
  const get = vi
    .fn()
    .mockReturnValueOnce(throwError(() => ({ status: 0 })))
    .mockReturnValueOnce(of('1.2.3'));
  const injector = Injector.create({
    providers: [{ provide: HttpClient, useValue: { get } }],
  });
  const offlineState = runInInjectionContext(injector, () => new OfflineStateService());

  const first = await offlineState.checkReachabilityNow();
  expect(first).toBe(false);
  expect(offlineState.syncStatus()).toBe('OFFLINE');

  const second = await offlineState.checkReachabilityNow();
  expect(second).toBe(true);
  expect(offlineState.syncStatus()).toBe('SYNCED');
  expect(get).toHaveBeenCalledWith(`${environment.apiUrl}version`, expect.objectContaining({ responseType: 'text' }));

  offlineState.ngOnDestroy();
});

it('detects transient errors and clears only offline storage prefixes', () => {
  expect(isTransientNetworkError({ name: 'TimeoutError' })).toBe(true);
  expect(isTransientNetworkError({ status: 0 })).toBe(true);
  expect(isTransientNetworkError({ status: 503 })).toBe(true);
  expect(isTransientNetworkError({ status: 401 })).toBe(false);

  mockStorage.setItem('tasks:v1', '[]');
  mockStorage.setItem('household:v1', '{}');
  mockStorage.setItem('ctm_has_session', '1');
  mockStorage.setItem('language', 'fr');

  clearAllOfflineStorage();

  expect(mockStorage.getItem('tasks:v1')).toBeNull();
  expect(mockStorage.getItem('household:v1')).toBeNull();
  expect(mockStorage.getItem('ctm_has_session')).toBeNull();
  expect(mockStorage.getItem('language')).toBe('fr');
});

it('AuthService boots instantaneously offline and preserves session on transient refresh failure', async () => {
  const payload = btoa(JSON.stringify({ sub: 'alice', email: 'alice@example.com', role: 'ADMIN' }));
  const jwt = `header.${payload}.sig`;
  mockStorage.setItem('ctm_has_session', '1');
  mockStorage.setItem(
    'ctm_cached_user',
    JSON.stringify({ sub: 'alice', email: 'alice@example.com', role: 'ADMIN' })
  );

  vi.mocked(Preferences.get).mockResolvedValue({ value: 'refresh-123' });
  vi.mocked(Preferences.set).mockResolvedValue();
  const removePref = vi.mocked(Preferences.remove).mockResolvedValue();

  const post = vi.fn(() => throwError(() => ({ status: 503 })));
  const get = vi.fn(() => of('1.0.0'));
  const navigate = vi.fn(async () => true);

  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: { post, get } },
      { provide: Router, useValue: { navigate } },
      { provide: HouseholdService, useValue: { setHousehold: vi.fn() } },
      { provide: PushNotificationService, useValue: { sendTokenToBackend: vi.fn() } },
      OfflineStateService,
    ],
  });

  const auth = runInInjectionContext(
    injector,
    () =>
      new AuthService(
        injector.get(HttpClient),
        injector.get(HouseholdService),
        injector.get(PushNotificationService)
      )
  );
  const offlineState = injector.get(OfflineStateService);

  expect(auth.hasOfflineSession()).toBe(true);
  expect(auth.getCurrentUser()).toMatchObject({ email: 'alice@example.com', role: 'ADMIN' });

  // Offline boot: no HTTP call made, immediately logged in
  mockNavigator.onLine = false;
  let loggedIn = false;
  auth.isLoggedIn$.subscribe((v) => (loggedIn = v));
  await new Promise<void>((resolve) => {
    auth.attemptSilentLogin().subscribe(() => resolve());
  });
  expect(loggedIn).toBe(true);
  expect(post).not.toHaveBeenCalled();

  // Online boot with 503 transient failure: keeps session and reports outage
  mockNavigator.onLine = true;
  await new Promise<void>((resolve) => {
    auth.attemptSilentLogin().subscribe(() => resolve());
  });
  expect(offlineState.isOffline()).toBe(true);
  expect(removePref).not.toHaveBeenCalled();

  // Online 200 refresh updates in-memory token and cached user metadata
  post.mockReturnValueOnce(of({ token: jwt, refreshToken: 'refresh-456' }));
  await new Promise<void>((resolve) => {
    auth.attemptSilentLogin().subscribe(() => resolve());
  });
  expect(auth.getToken()).toBe(jwt);
  expect(offlineState.isOffline()).toBe(false);

  // Online 401 on refresh logs out cleanly and clears offline session
  (auth as unknown as { inMemoryAccessToken: string | null }).inMemoryAccessToken = null;
  post.mockReturnValueOnce(throwError(() => ({ status: 401 })));
  await new Promise<void>((resolve) => {
    auth.attemptSilentLogin().subscribe(() => resolve());
  });
  expect(removePref).toHaveBeenCalledWith({ key: 'refreshToken' });
  expect(mockStorage.getItem('ctm_has_session')).toBeNull();
  expect(navigate).toHaveBeenCalledWith(['/login'], {
    queryParams: { sessionExpired: 'true' },
  });

  offlineState.ngOnDestroy();
});

it('HouseholdService emits cached household immediately and revalidates in background', () => {
  const cached = { id: 1, name: 'Foyer Test', members: [], currentUser: { id: 1, name: 'Alice' } };
  const fresh = { id: 1, name: 'Foyer Live', members: [], currentUser: { id: 1, name: 'Alice' } };
  mockStorage.setItem('household:v1', JSON.stringify(cached));

  const get = vi.fn(() => of(fresh));
  const injector = Injector.create({
    providers: [{ provide: HttpClient, useValue: { get } }, OfflineStateService],
  });
  const offlineState = injector.get(OfflineStateService);
  const service = runInInjectionContext(
    injector,
    () => new HouseholdService(injector.get(HttpClient))
  );

  let emitted: unknown = null;
  service.retrieveHousehold().subscribe((h) => (emitted = h));
  expect(emitted).toEqual(cached);
  expect(service.getCurrentHousehold()?.name).toBe('Foyer Live');
  expect(offlineState.hasStaleData()).toBe(false);
  expect(JSON.parse(mockStorage.getItem('household:v1') ?? '{}').name).toBe('Foyer Live');

  // When background revalidation fails transiently, keep cached household and report outage
  mockStorage.setItem('household:v1', JSON.stringify(cached));
  const getFail = vi.fn(() => throwError(() => ({ status: 503 })));
  const injectorFail = Injector.create({
    providers: [{ provide: HttpClient, useValue: { get: getFail } }, OfflineStateService],
  });
  const offlineStateFail = injectorFail.get(OfflineStateService);
  const serviceFail = runInInjectionContext(
    injectorFail,
    () => new HouseholdService(injectorFail.get(HttpClient))
  );
  serviceFail.retrieveHousehold().subscribe((h) => (emitted = h));
  expect(emitted).toEqual(cached);
  expect(serviceFail.getCurrentHousehold()?.name).toBe('Foyer Test');
  expect(offlineStateFail.isOffline()).toBe(true);
  expect(offlineStateFail.hasStaleData()).toBe(true);

  offlineStateFail.ngOnDestroy();
  offlineState.ngOnDestroy();
});

it('AuthInterceptor fails fast when offline without token and tracks online/outage state', () => {
  const offlineState = new OfflineStateServiceMock();
  const injector = Injector.create({
    providers: [
      {
        provide: AuthService,
        useValue: {
          getToken: () => null,
          hasOfflineSession: () => true,
        },
      },
      { provide: OfflineStateService, useValue: offlineState },
    ],
  });
  const interceptor = runInInjectionContext(injector, () => new AuthInterceptor());
  const handle = vi.fn(() => of(new HttpResponse()));

  mockNavigator.onLine = false;
  let caught: unknown = null;
  interceptor
    .intercept(new HttpRequest('GET', environment.apiUrl + 'tasks'), { handle })
    .subscribe({ error: (err) => (caught = err) });

  expect(handle).not.toHaveBeenCalled();
  expect(caught).toEqual({ status: 0, message: 'Offline' });
});

class OfflineStateServiceMock {
  reportBrowserOffline = vi.fn();
  reportOnline = vi.fn();
  reportOutage = vi.fn();
}

function connectionWith(get: ReturnType<typeof vi.fn>) {
  return Injector.create({ providers: [
    { provide: HttpClient, useValue: { get } }, OfflineStateService,
  ] }).get(OfflineStateService);
}

it('recovers after an offline launch without an online event or manual tap', async () => {
  vi.useFakeTimers();
  mockNavigator.onLine = false;
  const get = vi.fn(() => of('3.74'));
  const state = connectionWith(get);
  const refresh = vi.fn();
  state.online$.subscribe(refresh);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get).not.toHaveBeenCalled();
  mockNavigator.onLine = true;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(state.isOffline()).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(get).toHaveBeenCalledTimes(1);
  state.ngOnDestroy();
});

it('backs off after outages, ignores portal pages and stops on success', async () => {
  vi.useFakeTimers();
  const get = vi.fn().mockReturnValueOnce(of('<html>Login</html>'))
    .mockReturnValue(throwError(() => ({ status: 503 })));
  const state = connectionWith(get);
  const refresh = vi.fn();
  state.online$.subscribe(refresh);
  state.reportOutage();
  state.reportOutage();
  for (const [index, delay] of [2000, 5000, 10000, 20000, 30000, 30000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(get).toHaveBeenCalledTimes(index);
    await vi.advanceTimersByTimeAsync(1);
    expect(get).toHaveBeenCalledTimes(index + 1);
    expect(state.isOffline()).toBe(true);
  }
  expect(refresh).not.toHaveBeenCalled();
  get.mockReturnValueOnce(of('3.74'));
  await vi.advanceTimersByTimeAsync(30000);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  state.ngOnDestroy();
});

it('waits for a real response on network return and shares simultaneous resume and manual checks', async () => {
  vi.useFakeTimers();
  const pending = new Subject<string>();
  const get = vi.fn(() => pending);
  const state = connectionWith(get);
  const refresh = vi.fn();
  state.online$.subscribe(refresh);
  mockNavigator.onLine = false;
  mockWindow.dispatchEvent(new Event('offline'));
  mockNavigator.onLine = true;
  mockWindow.dispatchEvent(new Event('online'));
  mockWindow.dispatchEvent(new Event('focus'));
  mockWindow.dispatchEvent(new Event('pageshow'));
  const manual = state.checkReachabilityNow();
  expect(get).toHaveBeenCalledTimes(1);
  expect(state.isOffline()).toBe(true);
  pending.next('3.74');
  expect(await manual).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
  state.ngOnDestroy();
});

it('retries a timed out check, cancels on disconnect and cleans up on destroy', async () => {
  vi.useFakeTimers();
  const get = vi.fn(() => new Subject<string>());
  const state = connectionWith(get);
  state.reportOutage();
  await vi.advanceTimersByTimeAsync(5000);
  expect(state.isCheckingReachability()).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(state.isCheckingReachability()).toBe(true);
  mockNavigator.onLine = false;
  mockWindow.dispatchEvent(new Event('offline'));
  expect(state.isCheckingReachability()).toBe(false);
  expect(state.isOffline()).toBe(true);
  state.ngOnDestroy();
  mockNavigator.onLine = true;
  mockWindow.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(90000);
  expect(get).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('checks immediately on foreground return even if the online event was lost', async () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal('document', doc);
  const get = vi.fn(() => of('3.74'));
  const state = connectionWith(get);
  state.reportOutage();
  await vi.advanceTimersByTimeAsync(30000);
  expect(get).not.toHaveBeenCalled();
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledTimes(1);
  expect(state.isOffline()).toBe(false);
  state.ngOnDestroy();
});

it('keeps reachability checks independent from token refresh and other API responses', () => {
  const offlineState = new OfflineStateServiceMock();
  const injector = Injector.create({ providers: [
    { provide: AuthService, useValue: {} },
    { provide: OfflineStateService, useValue: offlineState },
  ] });
  const interceptor = runInInjectionContext(injector, () => new AuthInterceptor());
  const request = new HttpRequest('GET', environment.apiUrl + 'version', {
    context: new HttpContext().set(REACHABILITY_CHECK, true),
  });
  const handle = vi.fn(() => of(new HttpResponse({ body: '3.74' })));
  interceptor.intercept(request, { handle }).subscribe();
  expect(handle).toHaveBeenCalledWith(request);
  expect(offlineState.reportOnline).not.toHaveBeenCalled();
});

it('recovers after serving cached data when both network events were missed', async () => {
  vi.useFakeTimers();
  const state = connectionWith(vi.fn(() => of('3.74')));
  const refresh = vi.fn();
  state.online$.subscribe(refresh);
  mockNavigator.onLine = false;
  state.markDomainStale('finance', true);
  expect(state.isOffline()).toBe(true);
  mockNavigator.onLine = true;
  await vi.advanceTimersByTimeAsync(5000);
  expect(refresh).toHaveBeenCalledTimes(1);
  state.ngOnDestroy();
});

it('keeps a partial server failure from starting an immediate refresh loop', async () => {
  vi.useFakeTimers();
  const state = connectionWith(vi.fn(() => of('3.74')));
  const refresh = vi.fn();
  state.online$.subscribe(refresh);
  state.reportOutage();
  state.reportOnline();
  state.reportOutage();
  state.reportOnline();
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(refresh).toHaveBeenCalledTimes(2);
  state.ngOnDestroy();
});
