import { HttpClient } from '@angular/common/http';
import { inject, Pipe, PipeTransform } from '@angular/core';
import { Observable, of, shareReplay } from 'rxjs';
import { environment } from '../../environment';

const FAILURE_COOLDOWN_MS = 60_000;

interface CachedImageEntry {
  shared$?: Observable<string | null>;
  failedUntil?: number;
}

const httpClientCaches = new WeakMap<HttpClient, Map<string, CachedImageEntry>>();

function getCacheForHttp(http: HttpClient): Map<string, CachedImageEntry> {
  let cache = httpClientCaches.get(http);
  if (!cache) {
    cache = new Map<string, CachedImageEntry>();
    httpClientCaches.set(http, cache);
  }
  return cache;
}

export function invalidatePrivateImageCache(url?: string): void {
  // No-op safe hook when called outside an injector; new uploads generate fresh UUID URLs.
  // Keeping function exported for callers that want to clear known URLs when needed.
  void url;
}

export function isPrivateImageUrl(value: string): boolean {
  return privateImageUrl(value) !== null;
}

function privateImageUrl(value: string): URL | null {
  const api = new URL(environment.apiUrl, document.baseURI);
  let image: URL;
  try {
    image = new URL(value, document.baseURI);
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
  private lastInput: string | null | undefined = undefined;
  private lastObservable: Observable<string | null> | null = null;

  transform(value: string | null | undefined): Observable<string | null> {
    if (this.lastObservable && value === this.lastInput) {
      return this.lastObservable;
    }

    this.lastInput = value;

    if (!value) {
      this.lastObservable = of(null);
      return this.lastObservable;
    }

    const image = privateImageUrl(value);
    if (!image) {
      this.lastObservable = of(value);
      return this.lastObservable;
    }

    // Keep authenticated requests separate from the old, publicly cached URL.
    image.searchParams.set('private', '1');
    const href = image.href;
    const cache = getCacheForHttp(this.http);
    const existing = cache.get(href);

    if (existing?.failedUntil && Date.now() < existing.failedUntil) {
      this.lastObservable = of(null);
      return this.lastObservable;
    }

    if (existing?.shared$) {
      this.lastObservable = existing.shared$;
      return this.lastObservable;
    }

    const entry: CachedImageEntry = {};
    const shared$ = new Observable<string | null>(subscriber => {
      let objectUrl: string | null = null;
      const sub = this.http.get(href, {
        responseType: 'blob',
        headers: { 'Cache-Control': 'no-cache' },
      }).subscribe({
        next: blob => {
          if (!blob.type.startsWith('image/')) {
            cache.set(href, { failedUntil: Date.now() + FAILURE_COOLDOWN_MS });
            subscriber.next(null);
            subscriber.complete();
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          subscriber.next(objectUrl);
        },
        error: () => {
          cache.set(href, { failedUntil: Date.now() + FAILURE_COOLDOWN_MS });
          subscriber.next(null);
          subscriber.complete();
        },
      });

      return () => {
        sub.unsubscribe();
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
