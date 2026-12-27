import '@angular/compiler';
import { OfflineStateService } from './offline-state.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { afterEach, expect, it, vi } from 'vitest';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { ItemType, ShoppingPeriod, Store } from '../model/shopping-item';
import { HouseholdService } from './household.service';
import { ShoppingService } from './shopping.service';
import { ShoppingSyncService } from './shopping-sync.service';

const milk = { id: 0, name: 'Lait', store: Store.MAXI, quantity: 1,
  period: ShoppingPeriod.CURRENT, type: ItemType.GROCERY, bought: false };

function setup() {
  const cache = new Map<string, string>();
  const network = { onLine: false };
  vi.stubGlobal('navigator', network);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => cache.get(key),
    setItem: (key: string, value: string) => cache.set(key, value),
  });
  const household$ = new BehaviorSubject({ id: 9, currentUser: { id: 1 } });
  const api = {
    applyChange: vi.fn(() => of(42)),
    retrieveShoppingListNotBought: vi.fn(() => of([])),
  };
  const online$ = new Subject<void>();
  const injector = Injector.create({ providers: [
    { provide: OfflineStateService, useValue: { online$, isOffline: () => !network.onLine } },
    { provide: ShoppingService, useValue: api },
    { provide: HouseholdService, useValue: { household$ } },
  ] });
  const create = () => runInInjectionContext(injector, () => new ShoppingSyncService());
  return { api, network, online$, household$, create, sync: create() };
}

afterEach(() => vi.unstubAllGlobals());

it('restores offline edits, remaps temporary IDs and replays in order on reconnect', async () => {
  const { sync, create, api, network } = setup();
  sync.add(milk);
  sync.edit(-1, { action: 'QUANTITY', quantity: 1 });
  sync.edit(-1, { action: 'MOVE', period: ShoppingPeriod.UPCOMING });
  sync.edit(-1, { action: 'STORE', store: Store.SUPER_C });
  const restored = create();
  expect(restored.items()[0].store).toBe(Store.SUPER_C);
  expect(restored.items()[0]).toMatchObject({ quantity: 2, period: ShoppingPeriod.UPCOMING });
  restored.edit(-1, { action: 'BUY' });
  expect(restored.items()).toEqual([]);
  expect(api.applyChange).not.toHaveBeenCalled();
  network.onLine = true;
  await restored.sync();
  for (const [index, action] of ['ADD', 'QUANTITY', 'MOVE', 'STORE', 'BUY'].entries()) {
    expect(api.applyChange).toHaveBeenNthCalledWith(index + 1,
      expect.objectContaining({ action, id: index ? 42 : -1 }), 9, 1);
  }
  expect(restored.pending()).toBe(0);
});

it('keeps member queues separate and retries with the same operation key', async () => {
  const { sync, api, household$, network } = setup();
  sync.add(milk);
  household$.next({ id: 9, currentUser: { id: 2 } });
  expect(sync.items()).toEqual([]);
  expect(sync.pending()).toBe(0);
  household$.next({ id: 9, currentUser: { id: 1 } });
  api.applyChange.mockReturnValueOnce(throwError(() => ({ status: 503 })));
  network.onLine = true;
  await sync.sync();
  expect(sync.pending()).toBe(1);
  await sync.sync();
  expect(api.applyChange.mock.calls[0]).toEqual(api.applyChange.mock.calls[1]);
  expect(sync.pending()).toBe(0);
});

it('keeps one merged row when the refresh after an acknowledgement fails', async () => {
  const { sync, api, network } = setup();
  sync.add(milk);
  sync.add(milk);
  api.retrieveShoppingListNotBought.mockReturnValueOnce(throwError(() => ({ status: 503 })));
  network.onLine = true;
  await sync.sync();
  expect(sync.items()).toHaveLength(1);
  expect(sync.items()[0]).toMatchObject({ id: 42, quantity: 2 });
  expect(sync.pending()).toBe(0);
});

it('does not overwrite pending edits from another tab with a stale snapshot', () => {
  const { sync, create } = setup();
  const stale = create();
  sync.add(milk);
  expect(stale.add(milk)).toBe(false);
  expect(stale.pending()).toBe(1);
  expect(stale.storageError()).toBe(true);
});

it('refreshes a read-only list after server recovery without a browser event', async () => {
  const { sync, api, network, online$ } = setup();
  await sync.sync();
  expect(api.retrieveShoppingListNotBought).not.toHaveBeenCalled();
  network.onLine = true;
  online$.next();
  await vi.waitFor(() => expect(sync.fetched()).toBe(true));
  expect(api.retrieveShoppingListNotBought).toHaveBeenCalledTimes(1);
  expect(api.applyChange).not.toHaveBeenCalled();
});
