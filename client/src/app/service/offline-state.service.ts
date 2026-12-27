import { Injectable, computed, inject, signal, OnDestroy } from '@angular/core';
import { Subject, catchError, firstValueFrom, of, takeUntil, timeout } from 'rxjs';
import { HttpClient, HttpContext, HttpContextToken } from '@angular/common/http';
import { environment } from '../environment';

export const API_FAST_TIMEOUT_MS = 3000;
export const REACHABILITY_CHECK = new HttpContextToken(() => false);
const RETRY_DELAYS = [2000, 5000, 10_000, 20_000, 30_000];

export type SyncStatusMode = 'SYNCED' | 'SYNCING' | 'STALE' | 'OFFLINE';

export function isTransientNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; name?: string; message?: string };
  if (e.name === 'TimeoutError') return true;
  if (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504) return true;
  if (typeof e.status === 'number' && e.status >= 500) return true;
  if (typeof e.message === 'string' && /timeout|network|failed to fetch/i.test(e.message)) {
    return true;
  }
  return false;
}

export function clearAllOfflineStorage(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const prefixes = ['tasks:', 'meals:', 'travel:', 'finance:', 'household:', 'ctm_'];
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && prefixes.some((p) => k.startsWith(p))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access failures in private/test environments.
  }
}

@Injectable({
  providedIn: 'root',
})
export class OfflineStateService implements OnDestroy {
  private http = inject(HttpClient);

  readonly browserOnline = signal<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  readonly serverUnreachable = signal<boolean>(false);
  readonly pendingQueueCounts = signal<Record<string, number>>({});
  readonly syncingDomains = signal<Record<string, boolean>>({});
  readonly staleDomains = signal<Record<string, boolean>>({});
  readonly lastSyncedAt = signal<number | null>(null);
  readonly isCheckingReachability = signal<boolean>(false);

  readonly isOffline = computed(
    () => !this.browserOnline() || this.serverUnreachable()
  );

  readonly pendingSyncCount = computed(() =>
    Object.values(this.pendingQueueCounts()).reduce((sum, n) => sum + (n || 0), 0)
  );

  readonly isSyncing = computed(() =>
    Object.values(this.syncingDomains()).some(Boolean)
  );

  readonly hasStaleData = computed(() =>
    Object.values(this.staleDomains()).some(Boolean)
  );

  readonly syncStatus = computed<SyncStatusMode>(() => {
    if (this.isOffline()) return 'OFFLINE';
    if (this.isSyncing() || this.pendingSyncCount() > 0) return 'SYNCING';
    if (this.hasStaleData()) return 'STALE';
    return 'SYNCED';
  });

  private readonly onlineSubject = new Subject<void>();
  readonly online$ = this.onlineSubject.asObservable();

  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private probe?: Promise<boolean>;
  private readonly cancelProbe = new Subject<void>();
  private retryIndex = 0;
  private lastRecovery = -Infinity;
  private destroyed = false;

  private readonly onBrowserOffline = () => this.reportBrowserOffline();

  readonly resumeIfOffline = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.reportBrowserOffline();
    } else if (this.isOffline()) {
      void this.checkReachabilityNow();
    }
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.resumeIfOffline);
      window.addEventListener('offline', this.onBrowserOffline);
      window.addEventListener('focus', this.resumeIfOffline);
      window.addEventListener('pageshow', this.resumeIfOffline);
      if (typeof document !== 'undefined') {
        document.addEventListener?.('visibilitychange', this.resumeIfOffline);
      }
      if (this.isOffline()) this.scheduleRetry();
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopRetry();
    this.cancelCurrentProbe();
    this.cancelProbe.complete();
    this.onlineSubject.complete();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.resumeIfOffline);
      window.removeEventListener('offline', this.onBrowserOffline);
      window.removeEventListener('focus', this.resumeIfOffline);
      window.removeEventListener('pageshow', this.resumeIfOffline);
      if (typeof document !== 'undefined') {
        document.removeEventListener?.('visibilitychange', this.resumeIfOffline);
      }
    }
  }

  setQueueCount(domain: string, count: number): void {
    this.pendingQueueCounts.update((curr) => ({
      ...curr,
      [domain]: Math.max(0, count),
    }));
  }

  setDomainSyncing(domain: string, active: boolean): void {
    this.syncingDomains.update((curr) => ({
      ...curr,
      [domain]: active,
    }));
  }

  markDomainStale(domain: string, stale: boolean): void {
    if (stale && typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.reportBrowserOffline();
    }
    this.staleDomains.update((curr) => ({
      ...curr,
      [domain]: stale,
    }));
    if (!stale && !this.isOffline()) {
      this.lastSyncedAt.set(Date.now());
    }
  }

  markSyncedNow(): void {
    this.lastSyncedAt.set(Date.now());
  }

  reportBrowserOffline(): void {
    this.retryIndex = 0;
    this.browserOnline.set(false);
    this.cancelCurrentProbe();
    this.scheduleRetry();
  }

  reportOutage(): void {
    if (!this.isOffline() && Date.now() - this.lastRecovery >= 30_000) this.retryIndex = 0;
    this.serverUnreachable.set(true);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.reportBrowserOffline();
    } else {
      this.scheduleRetry();
    }
  }

  reportOnline(): void {
    if (!this.isOffline() || this.destroyed) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    // A partial outage can mix successful responses with 5xxs from the same
    // dashboard refresh. Let the timer handle a relapse instead of recursing.
    if (Date.now() - this.lastRecovery < 30_000) return;
    this.cancelCurrentProbe();
    this.recover();
  }

  private recover(): void {
    const wasOffline = this.isOffline();
    this.browserOnline.set(true);
    this.serverUnreachable.set(false);
    this.stopRetry();
    if (wasOffline || this.hasStaleData()) {
      this.lastRecovery = Date.now();
      this.onlineSubject.next();
    }
  }

  checkReachabilityNow(): Promise<boolean> {
    if (this.destroyed) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.reportBrowserOffline();
      return Promise.resolve(false);
    }
    if (this.probe) return this.probe;
    this.stopRetry();
    this.isCheckingReachability.set(true);
    // A connectivity event alone doesn't prove that our server is back.
    const result = firstValueFrom(
      this.http.get(`${environment.apiUrl}version`, {
        responseType: 'text',
        context: new HttpContext().set(REACHABILITY_CHECK, true),
        params: { 'ngsw-bypass': 'true', t: Date.now() },
      }).pipe(
        timeout(API_FAST_TIMEOUT_MS),
        takeUntil(this.cancelProbe),
        catchError(() => of(null))
      ),
      { defaultValue: null }
    ).then(version => {
      if (this.probe !== result) return false;
      this.probe = undefined;
      this.isCheckingReachability.set(false);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.reportBrowserOffline();
        return false;
      }
      // Ignore captive portals and reverse proxies serving the index page.
      if (typeof version !== 'string' || !version.trim() || version.trimStart().startsWith('<')) {
        this.reportOutage();
        return false;
      }
      this.recover();
      return true;
    });
    this.probe = result;
    return result;
  }

  private cancelCurrentProbe(): void {
    if (!this.probe) return;
    this.probe = undefined;
    this.cancelProbe.next();
    this.isCheckingReachability.set(false);
  }

  private scheduleRetry(): void {
    if (this.destroyed || this.probe || this.probeTimer !== null || typeof window === 'undefined') return;
    // Re-read navigator even when the browser missed its online event.
    const noNetwork = typeof navigator !== 'undefined' && navigator.onLine === false;
    const delay = noNetwork ? 5000 : RETRY_DELAYS[this.retryIndex];
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      if (!this.isOffline() || (typeof document !== 'undefined' && document.hidden)) return;
      if (!noNetwork) this.retryIndex = Math.min(this.retryIndex + 1, RETRY_DELAYS.length - 1);
      void this.checkReachabilityNow();
    }, delay);
  }

  private stopRetry(): void {
    if (this.probeTimer !== null) clearTimeout(this.probeTimer);
    this.probeTimer = null;
  }
}
