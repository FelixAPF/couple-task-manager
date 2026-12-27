import { OfflineStateService } from './offline-state.service';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { ShoppingItem, ShoppingPeriod } from '../model/shopping-item';
import { HouseholdService } from './household.service';
import { ShoppingChange, ShoppingService } from './shopping.service';

interface Snapshot {
  items: ShoppingItem[];
  pending: ShoppingChange[];
  fetched: boolean;
}

const empty = (): Snapshot => ({ items: [], pending: [], fetched: false });

@Injectable({ providedIn: 'root' })
export class ShoppingSyncService {
  private api = inject(ShoppingService);
  private scope?: { key: string; household: number; member: number };
  private state = signal(empty());
  readonly items = computed(() => this.state().items);
  readonly pending = computed(() => this.state().pending.length);
  readonly fetched = computed(() => this.state().fetched);
  private readonly connection = inject(OfflineStateService);
  readonly offline = this.connection.isOffline;
  readonly busy = signal(false);
  readonly ready = signal(false);
  readonly failed = signal(false);
  readonly storageError = signal(false);
  readonly skipped = signal(false);
  private retry?: ReturnType<typeof setTimeout>;
  private requested = false;
  private lastStored: string | null = null;

  private restore(raw: string | null) {
    const data: Snapshot = raw ? JSON.parse(raw) : empty();
    if (!Array.isArray(data.items) || !Array.isArray(data.pending)) throw Error('Invalid shopping cache');
    this.state.set(data);
    this.lastStored = raw;
  }

  constructor() {
    inject(HouseholdService).household$.subscribe(h => {
      const member = h?.currentUser?.id;
      const key = h?.id && member ? 'shopping:v1:' + h.id + ':' + member : '';
      if (key === (this.scope?.key ?? '')) return;
      clearTimeout(this.retry);
      this.scope = undefined;
      this.state.set(empty());
      this.busy.set(false);
      this.ready.set(false);
      this.failed.set(false);
      this.skipped.set(false);
      this.storageError.set(false);
      if (!h?.id || !member) return;
      this.scope = { key, household: h.id, member };
      try {
        this.restore(localStorage.getItem(key) ?? null);
      } catch {
        this.storageError.set(true);
        return;
      }
      this.ready.set(true);
      if (this.requested || this.pending()) void this.sync();
    });
    window.addEventListener('storage', event => {
      if (!this.scope || event.key !== this.scope.key) return;
      try {
        this.restore(localStorage.getItem(this.scope.key));
      } catch { this.storageError.set(true); }
    });
    this.connection.online$.subscribe(() => {
      if (this.requested || this.pending()) void this.sync();
    });
  }

  private save(next: Snapshot): boolean {
    if (!this.scope) return false;
    try {
      const current = localStorage.getItem(this.scope.key) ?? null;
      if (current !== this.lastStored) {
        this.restore(current);
        this.storageError.set(true);
        return false;
      }
      const raw = JSON.stringify(next);
      localStorage.setItem(this.scope.key, raw);
      this.lastStored = raw;
      this.storageError.set(false);
      this.state.set(next);
      return true;
    } catch {
      this.storageError.set(true);
      return false;
    }
  }

  add(item: ShoppingItem) {
    const id = Math.min(0, ...this.items().map(i => i.id)) - 1;
    const { name, store, quantity, period } = item;
    return this.enqueue({ action: 'ADD', id, name, store, quantity, period }, [...this.items(), { ...item, id }]);
  }

  edit(id: number, change: Pick<ShoppingChange, 'action' | 'quantity' | 'period' | 'store'>) {
    if (!this.items().some(i => i.id === id) || (change.action === 'STORE' && !change.store)) return false;
    const items = this.items().map(i => {
      if (i.id === id && change.action === 'STORE' && change.store) return { ...i, store: change.store };
      if (i.id !== id) return i;
      if (change.action === 'MOVE') return { ...i, period: change.period };
      if (change.action === 'BUY') return { ...i, bought: true };
      return { ...i, quantity: Math.max(1, (i.quantity ?? 1) + (change.quantity ?? 0)) };
    }).filter(i => !i.bought);
    return this.enqueue({ id, ...change }, items);
  }

  private enqueue(change: Omit<ShoppingChange, 'key'>, items: ShoppingItem[]) {
    if (!this.ready()) return false;
    const pending = [...this.state().pending, { ...change, key: crypto.randomUUID() }];
    if (!this.save({ ...this.state(), items, pending })) return false;
    void this.sync();
    return true;
  }

  async sync() {
    this.requested = true;
    const scope = this.scope;
    if (!scope || !this.ready() || this.busy() || this.offline()) return;
    if (!navigator.onLine) {
      this.connection.reportBrowserOffline();
      return;
    }
    clearTimeout(this.retry);
    this.busy.set(true);
    this.failed.set(false);
    try {
      while (this.scope === scope) {
        const change = this.state().pending[0];
        if (!change) {
          const items = await firstValueFrom(this.api.retrieveShoppingListNotBought().pipe(timeout(15000)));
          if (this.scope !== scope) return;
          // A tap during the refresh must win over this older response.
          if (this.pending()) continue;
          this.save({ items: items.map(i => ({
            ...i, period: i.period ?? ShoppingPeriod.CURRENT, quantity: Math.max(1, i.quantity || 1),
          })), pending: [], fetched: true });
          return;
        }
        const id = await firstValueFrom(this.api.applyChange(change, scope.household, scope.member).pipe(timeout(15000)));
        if (this.scope !== scope) return;
        // Another tab may already have acknowledged this action.
        if (this.state().pending[0]?.key !== change.key) continue;
        if (!Number.isSafeInteger(id) || id < 0) throw Error('Invalid shopping acknowledgement');
        if (!id && change.action !== 'BUY') this.skipped.set(true);
        // Adds and period moves may merge into a different server row.
        const remap = <T extends { id: number }>(row: T) => row.id === change.id ? { ...row, id } : row;
        const pending = this.state().pending.slice(1).map(remap).filter(c => c.id !== 0);
        const rows = new Map<number, ShoppingItem>();
        for (const item of this.items().map(remap)) {
          if (!item.id) continue;
          const existing = rows.get(item.id);
          rows.set(item.id, existing
            ? { ...existing, quantity: (existing.quantity ?? 1) + (item.quantity ?? 1) }
            : item);
        }
        const items = [...rows.values()];
        if (!this.save({ ...this.state(), pending, items })) return;
      }
    } catch (error: any) {
      if (this.scope !== scope) return;
      this.failed.set(true);
      if (this.pending() && (!error.status || error.status >= 500)) {
        this.retry = setTimeout(() => void this.sync(), 30000);
      }
    } finally {
      if (scope === this.scope) this.busy.set(false);
    }
  }
}
