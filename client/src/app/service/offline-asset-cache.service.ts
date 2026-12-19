import { Injectable } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { API_FAST_TIMEOUT_MS } from './offline-state.service';

interface StoredAssetRecord {
  key: string;
  fileKey: string;
  householdScope: string;
  blob: Blob;
  cachedAt: number;
}

const DB_NAME = 'ctm-offline-assets-v1';
const STORE_NAME = 'assets';
const MAX_CACHED_ASSETS = 150;

@Injectable({
  providedIn: 'root',
})
export class OfflineAssetCacheService {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private inflightPrefetch = new Set<string>();

  static extractFileKey(url: string): string {
    try {
      const parsed = new URL(
        url,
        typeof document !== 'undefined' ? document.baseURI : 'https://app.local/'
      );
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return url.split('?')[0];
    }
  }

  static scopeKey(householdId?: number | null): string {
    return householdId ? `h-${householdId}` : 'global';
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
              store.createIndex('fileKey', 'fileKey', { unique: false });
              store.createIndex('householdScope', 'householdScope', { unique: false });
              store.createIndex('cachedAt', 'cachedAt', { unique: false });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  async getBlob(url: string, householdId?: number | null): Promise<Blob | null> {
    const db = await this.openDb();
    if (!db) return null;

    const scope = OfflineAssetCacheService.scopeKey(householdId);
    const exactKey = `${scope}::${url}`;
    const exact = await this.readByKey(db, exactKey);
    if (exact?.blob) return exact.blob;

    // Fallback to any cached size variant (?w=200/400/600 or original) of the same file within this household.
    const fileKey = OfflineAssetCacheService.extractFileKey(url);
    return this.readByFileKey(db, fileKey, scope);
  }

  async putBlob(url: string, blob: Blob, householdId?: number | null): Promise<void> {
    if (!blob || !blob.type.startsWith('image/')) return;
    const db = await this.openDb();
    if (!db) return;

    const scope = OfflineAssetCacheService.scopeKey(householdId);
    const record: StoredAssetRecord = {
      key: `${scope}::${url}`,
      fileKey: OfflineAssetCacheService.extractFileKey(url),
      householdScope: scope,
      blob,
      cachedAt: Date.now(),
    };

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    void this.trimOldEntries(db);
  }

  async prefetchUrls(
    urls: string[],
    fetcher: (url: string) => Observable<Blob>,
    householdId?: number | null
  ): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const unique = Array.from(new Set(urls.filter(Boolean)));
    for (const url of unique) {
      if (this.inflightPrefetch.has(url)) continue;
      this.inflightPrefetch.add(url);
      try {
        const existing = await this.getBlob(url, householdId);
        if (existing) continue;
        const blob = await firstValueFrom(fetcher(url).pipe(timeout(API_FAST_TIMEOUT_MS)));
        if (blob && blob.type.startsWith('image/')) {
          await this.putBlob(url, blob, householdId);
        }
      } catch {
        // Best-effort offline image warm-up.
      } finally {
        this.inflightPrefetch.delete(url);
      }
    }
  }

  async clearAll(): Promise<void> {
    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private readByKey(db: IDBDatabase, key: string): Promise<StoredAssetRecord | null> {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as StoredAssetRecord) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private readByFileKey(
    db: IDBDatabase,
    fileKey: string,
    householdScope: string
  ): Promise<Blob | null> {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const idx = tx.objectStore(STORE_NAME).index('fileKey');
        const req = idx.getAll(fileKey);
        req.onsuccess = () => {
          const rows = (req.result as StoredAssetRecord[]) || [];
          const match = rows
            .filter((r) => r.householdScope === householdScope && r.blob)
            .sort((a, b) => b.cachedAt - a.cachedAt)[0];
          resolve(match?.blob || null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async trimOldEntries(db: IDBDatabase): Promise<void> {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const countReq = store.count();
        countReq.onsuccess = () => {
          const total = countReq.result || 0;
          if (total <= MAX_CACHED_ASSETS) {
            resolve();
            return;
          }
          let toDelete = total - MAX_CACHED_ASSETS;
          const idx = store.index('cachedAt');
          idx.openCursor().onsuccess = (evt) => {
            const cursor = (evt.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            } else {
              resolve();
            }
          };
        };
        countReq.onerror = () => resolve();
      });
    } catch {
      // Ignore cleanup failures.
    }
  }
}
