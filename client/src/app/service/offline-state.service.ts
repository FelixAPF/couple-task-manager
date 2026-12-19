import { Injectable, computed, inject, signal, OnDestroy } from '@angular/core';
import { Subject } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { timeout, catchError } from 'rxjs/operators';
import { of, firstValueFrom } from 'rxjs';
import { environment } from '../environment';

export const API_FAST_TIMEOUT_MS = 3000;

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

  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private lastProbeAt = 0;

  private readonly onBrowserOnline = () => {
    const wasOffline = this.isOffline();
    this.browserOnline.set(true);
    this.serverUnreachable.set(false);
    this.stopProbeLoop();
    if (wasOffline) {
      this.onlineSubject.next();
    }
  };

  private readonly onBrowserOffline = () => {
    this.browserOnline.set(false);
    this.stopProbeLoop();
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onBrowserOnline);
      window.addEventListener('offline', this.onBrowserOffline);
    }
  }

  ngOnDestroy(): void {
    this.stopProbeLoop();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onBrowserOnline);
      window.removeEventListener('offline', this.onBrowserOffline);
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

  reportOutage(): void {
    if (!this.serverUnreachable()) {
      this.serverUnreachable.set(true);
    }
    if (this.browserOnline()) {
      this.startProbeLoop();
    }
  }

  reportOnline(): void {
    const wasOffline = this.isOffline();
    this.browserOnline.set(true);
    if (this.serverUnreachable()) {
      this.serverUnreachable.set(false);
    }
    this.stopProbeLoop();
    if (wasOffline) {
      this.onlineSubject.next();
    }
  }

  async checkReachabilityNow(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.browserOnline.set(false);
      return false;
    }
    const now = Date.now();
    if (this.isCheckingReachability() || now - this.lastProbeAt < 1500) {
      return !this.isOffline();
    }
    this.lastProbeAt = now;
    this.isCheckingReachability.set(true);
    try {
      const ok = await firstValueFrom(
        this.http
          .get(`${environment.apiUrl}version`, { responseType: 'text' })
          .pipe(
            timeout(API_FAST_TIMEOUT_MS),
            catchError(() => of(null))
          )
      );
      if (ok !== null) {
        this.reportOnline();
        return true;
      }
      this.reportOutage();
      return false;
    } finally {
      this.isCheckingReachability.set(false);
    }
  }

  private startProbeLoop(): void {
    if (this.probeTimer !== null || typeof window === 'undefined') return;
    this.probeTimer = setInterval(() => {
      if (this.browserOnline() && this.serverUnreachable()) {
        void this.checkReachabilityNow();
      } else if (!this.serverUnreachable()) {
        this.stopProbeLoop();
      }
    }, 10_000);
  }

  private stopProbeLoop(): void {
    if (this.probeTimer !== null) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
  }
}
