import type { Draft, Series } from './import.models';

// Drafts include personal crops. Scope them to the signed-in admin, on this device.
export interface ImportPrefs {
  series: Series[];
  limits?: Record<string,string>;
  last: Record<number,string>;
  ignored: Record<string,string[]>;
  processed: Record<string,string[]>;
  ranks: Record<number,number[]>;
}

export class DraftStore {
  private db: Promise<IDBDatabase>;
  constructor(private owner: number) {
    this.db = new Promise((resolve, reject) => {
      if (!owner) return reject(new Error('Session inconnue'));
      const open = indexedDB.open('ctm-pokedex-import',1);
      open.onblocked = () => reject(new Error('Base locale indisponible'));
      open.onupgradeneeded = () => open.result.createObjectStore('studio');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
  }

  private async access<T>(key: string, write?: T): Promise<T | undefined> {
    const db = await this.db;
    const address = [this.owner,key];
    return new Promise((resolve,reject) => {
      const transaction = db.transaction('studio', write === undefined ? 'readonly' : 'readwrite');
      const store = transaction.objectStore('studio');
      const req = write === undefined ? store.get(address) : store.put(write, address);
      transaction.oncomplete = () => resolve(write === undefined ? req.result : undefined);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  prefs(value?: ImportPrefs) { return this.access('prefs', value); }
  draft(collectionId: number, value?: Draft | null) { return this.access('draft:'+collectionId,value); }
}
