import { HttpClient } from '@angular/common/http';
import { inject, Pipe, PipeTransform } from '@angular/core';
import { Observable, of, shareReplay, Subscription, timeout } from 'rxjs';
import { environment } from '../../environment';
import { HouseholdService } from '../../service/household.service';
import { OfflineAssetCacheService } from '../../service/offline-asset-cache.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
} from '../../service/offline-state.service';

const FAILURE_COOLDOWN_MS = 60_000;

interface CachedImageEntry {
  shared$?: Observable<string | null>;
  failedUntil?: number;
}

interface HttpCacheState {
  entries: Map<string, CachedImageEntry>;
  onlineWired: boolean;
}

const httpClientCaches = new WeakMap<HttpClient, HttpCacheState>();

function getCacheForHttp(http: HttpClient): HttpCacheState {
  let state = httpClientCaches.get(http);
  if (!state) {
    state = {
      entries: new Map<string, CachedImageEntry>(),
      onlineWired: false,
    };
    httpClientCaches.set(http, state);
  }
  return state;
}

export function invalidatePrivateImageCache(url?: string): void {
  // No-op safe hook when called outside an injector; new uploads generate fresh UUID URLs.
  // Keeping function exported for callers that want to clear known URLs when needed.
  void url;
}

export function isPrivateImageUrl(value: string): boolean {
  return privateImageUrl(value) !== null;
}

function getBaseUri(): string {
  return typeof document !== 'undefined' ? document.baseURI : 'https://app.local/';
}

function privateImageUrl(value: string): URL | null {
  const baseUri = getBaseUri();
  const api = new URL(environment.apiUrl, baseUri);
  let image: URL;
  try {
    image = new URL(value, baseUri);
  } catch {
    return null;
  }
  const filesPath = new URL('files/', api).pathname;
  if (image.origin !== api.origin || !image.pathname.startsWith(filesPath)) return null;
  return image;
}

@Pipe({ name: 'privateImage', standalone: true })
export class PrivateImagePipe implements PipeTransform {
  private readonly http = inject(HttpClient);
  private readonly assetCache = inject(OfflineAssetCacheService, { optional: true });
  private readonly offlineState = inject(OfflineStateService, { optional: true });
  private readonly householdService = inject(HouseholdService, { optional: true });

  private lastInput: string | null | undefined = undefined;
  private lastObservable: Observable<string | null> | null = null;

  private ensureOnlineCooldownReset(cacheState: HttpCacheState): void {
    if (!this.offlineState || cacheState.onlineWired) return;
    cacheState.onlineWired = true;
    this.offlineState.online$.subscribe(() => {
      for (const [key, entry] of cacheState.entries.entries()) {
        if (entry.failedUntil && !entry.shared$) {
          cacheState.entries.delete(key);
        } else if (entry.failedUntil) {
          delete entry.failedUntil;
        }
      }
    });
  }

  transform(value: string | null | undefined): Observable<string | null> {
    const cacheState = getCacheForHttp(this.http);
    this.ensureOnlineCooldownReset(cacheState);

    if (!value) {
      if (this.lastObservable && value === this.lastInput) {
        return this.lastObservable;
      }
      this.lastInput = value;
      this.lastObservable = of(null);
      return this.lastObservable;
    }

    const image = privateImageUrl(value);
    if (!image) {
      if (this.lastObservable && value === this.lastInput) {
        return this.lastObservable;
      }
      this.lastInput = value;
      this.lastObservable = of(value);
      return this.lastObservable;
    }

    // Keep authenticated requests separate from the old, publicly cached URL.
    image.searchParams.set('private', '1');
    const href = image.href;
    const cache = cacheState.entries;
    const existing = cache.get(href);

    if (existing?.failedUntil && Date.now() < existing.failedUntil) {
      return of(null);
    }

    if (existing?.shared$) {
      return existing.shared$;
    }

    const entry: CachedImageEntry = {};
    const shared$ = new Observable<string | null>((subscriber) => {
      const householdId = this.householdService?.getCurrentHousehold()?.id ?? null;
      const isOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        (this.offlineState?.isOffline() ?? false);

      let objectUrl: string | null = null;
      let unsubscribed = false;
      let sub: Subscription | null = null;

      const recordFailure = () => {
        if (unsubscribed) return;
        cache.set(href, { failedUntil: Date.now() + FAILURE_COOLDOWN_MS });
        subscriber.next(null);
        subscriber.complete();
      };

      const fallbackFromAssetCache = () => {
        if (!this.assetCache) {
          recordFailure();
          return;
        }
        void this.assetCache
          .getBlob(href, householdId)
          .then((cachedBlob) => {
            if (unsubscribed) return;
            if (cachedBlob && cachedBlob.type.startsWith('image/')) {
              objectUrl = URL.createObjectURL(cachedBlob);
              subscriber.next(objectUrl);
            } else {
              recordFailure();
            }
          })
          .catch(() => {
            recordFailure();
          });
      };

      if (isOffline) {
        fallbackFromAssetCache();
      } else {
        sub = this.http
          .get(href, {
            responseType: 'blob',
            headers: { 'Cache-Control': 'no-cache' },
          })
          .pipe(timeout(API_FAST_TIMEOUT_MS))
          .subscribe({
            next: (blob) => {
              if (unsubscribed) return;
              if (!blob || !blob.type.startsWith('image/')) {
                fallbackFromAssetCache();
                return;
              }
              void this.assetCache?.putBlob(href, blob, householdId);
              objectUrl = URL.createObjectURL(blob);
              subscriber.next(objectUrl);
            },
            error: () => {
              fallbackFromAssetCache();
            },
          });
      }

      return () => {
        unsubscribed = true;
        sub?.unsubscribe();
        const current = cache.get(href);
        if (current?.shared$ === shared$) {
          cache.delete(href);
        }
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
      };
    }).pipe(shareReplay({ bufferSize: 1, refCount: true }));

    entry.shared$ = shared$;
    cache.set(href, entry);
    this.lastObservable = shared$;
    return shared$;
  }
}
