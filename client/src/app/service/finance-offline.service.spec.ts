import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { BehaviorSubject, firstValueFrom, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BankAccount,
  CommonExpense,
  ElectricityFund,
  GroceryFund,
  GroceryTransaction,
  HouseholdFund,
  HouseholdMemberFinance,
  PaycheckConfig,
  PendingTransfer,
  PersonalExpense,
  PersonalExpensePreset,
} from '../model/finance.model';
import {
  FinanceOfflineService,
  OFFLINE_GROCERY_TX_PREFIX,
} from './finance-offline.service';
import { FinanceService } from './finance.service';
import { HouseholdService } from './household.service';
import { OfflineStateService } from './offline-state.service';

interface MockServerState {
  members: HouseholdMemberFinance[];
  commonExpenses: CommonExpense[];
  bankAccounts: BankAccount[];
  personalExpenses: PersonalExpense[];
  personalPresets: PersonalExpensePreset[];
  paycheckConfig: PaycheckConfig;
  groceryFund: GroceryFund;
  groceryTransactions: GroceryTransaction[];
  householdFund: HouseholdFund;
  electricityFund: ElectricityFund;
  pendingTransfers: PendingTransfer[];
}

function setup(initialOnline = true) {
  const storage = new Map<string, string>();
  const network = { onLine: initialOnline };

  vi.stubGlobal('navigator', network);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { baseURI: 'https://app.example/' });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    key: (idx: number) => Array.from(storage.keys())[idx] ?? null,
    get length() {
      return storage.size;
    },
  });

  const server: MockServerState = {
    members: [
      {
        userId: '1',
        name: 'Alice',
        iconUrl: '/files/alice.jpg',
        proratedPercentage: 50,
        isCurrentUser: true,
      },
      {
        userId: '2',
        name: 'Bob',
        iconUrl: '/files/bob.jpg',
        proratedPercentage: 50,
        isCurrentUser: false,
      },
    ],
    commonExpenses: [
      { id: 'c1', name: 'Loyer', amount: 1600, splitType: 'EQUAL', targetFund: 'HOUSEHOLD' },
    ],
    bankAccounts: [
      { id: 'b1', name: 'Banque A', subAccounts: [{ id: 's1', name: 'Courant' }] },
    ],
    personalExpenses: [
      {
        id: 'p1',
        name: 'Cellulaire',
        amount: 60,
        frequency: 'Mensuel',
        targetBankAccountId: 'b1',
        targetSubAccountId: 's1',
      },
    ],
    personalPresets: [
      {
        id: 'pr1',
        name: 'Standard',
        emoji: '✨',
        color: '#6366f1',
        isActive: true,
        itemCount: 1,
        totalMonthly: 60,
        items: [],
      },
    ],
    paycheckConfig: {
      id: 'pc1',
      cycle: '14_DAYS',
      referenceDate: '2026-12-01',
      amount: 2000,
      defaultBankAccountId: 'b1',
      lastActionedDate: '2026-12-01',
    },
    groceryFund: {
      id: 'gf1',
      balance: 250,
      cycleAnchorDate: '2026-12-01',
      cycleLengthDays: 14,
    },
    groceryTransactions: [
      {
        id: 'tx-1',
        userId: '1',
        storeName: 'Maxi',
        description: 'Fruits',
        amount: 45,
        transactionType: 'SPEND',
        date: '2026-12-10T12:00:00.000Z',
      },
    ],
    householdFund: { id: 'hf1', balance: 500 },
    electricityFund: { id: 'ef1', balance: 120 },
    pendingTransfers: [],
  };

  let failRequests = false;
  let delete404 = false;

  const calls: Array<{ method: string; url: string; body?: unknown }> = [];

  const httpClient = {
    get: vi.fn((url: string) => {
      if (url.endsWith('health')) {
        return failRequests
          ? throwError(() => ({ status: 0, message: 'offline' }))
          : of({ status: 'ok' });
      }
      if (failRequests) {
        return throwError(() => ({ status: 0, message: 'Network Error' }));
      }
      if (url.endsWith('/version')) return of('3.74');
      if (url.endsWith('/members')) return of(server.members);
      if (url.endsWith('/common-expenses')) return of(server.commonExpenses);
      if (url.endsWith('/common-expense-presets')) return of([]);
      if (url.endsWith('/bank-accounts')) return of(server.bankAccounts);
      if (url.endsWith('/personal-expenses')) return of(server.personalExpenses);
      if (url.endsWith('/personal-expense-presets')) return of(server.personalPresets);
      if (url.endsWith('/paycheck-config')) return of(server.paycheckConfig);
      if (url.endsWith('/grocery-fund')) return of({ ...server.groceryFund });
      if (url.endsWith('/grocery-transactions')) return of([...server.groceryTransactions]);
      if (url.endsWith('/household-fund')) return of({ ...server.householdFund });
      if (url.endsWith('/household-transactions')) return of([]);
      if (url.endsWith('/electricity-fund')) return of({ ...server.electricityFund });
      if (url.endsWith('/electricity-transactions')) return of([]);
      if (url.endsWith('/hydro-bills')) return of([]);
      if (url.endsWith('/pending-transfers')) return of([...server.pendingTransfers]);
      return of([]);
    }),
    post: vi.fn((url: string, body: unknown) => {
      calls.push({ method: 'POST', url, body });
      if (failRequests) {
        return throwError(() => ({ status: 0, message: 'Network Error' }));
      }
      if (url.endsWith('/grocery-transactions')) {
        const tx = body as GroceryTransaction;
        const delta = tx.transactionType === 'ADD' ? tx.amount : -tx.amount;
        server.groceryFund.balance = Math.round((server.groceryFund.balance + delta) * 100) / 100;
        const saved: GroceryTransaction = { ...tx, id: `srv-${Date.now()}-${calls.length}` };
        server.groceryTransactions = [saved, ...server.groceryTransactions];
        return of({ fund: { ...server.groceryFund }, transaction: saved });
      }
      if (url.endsWith('/electricity-transactions')) {
        const tx = body as { amount: number; transactionType: 'ADD' | 'SPEND'; userId: string; description: string; date: string };
        server.electricityFund.balance += tx.transactionType === 'ADD' ? tx.amount : -tx.amount;
        const saved = { ...tx, id: `srv-el-${calls.length}` };
        return of({ fund: { ...server.electricityFund }, transaction: saved });
      }
      if (url.endsWith('/household-transactions')) {
        const tx = body as { amount: number; transactionType: 'ADD' | 'SPEND'; userId: string; storeName: string; description: string; date: string };
        server.householdFund.balance += tx.transactionType === 'ADD' ? tx.amount : -tx.amount;
        const saved = { ...tx, id: `srv-hh-${calls.length}` };
        return of({ fund: { ...server.householdFund }, transaction: saved });
      }
      if (url.endsWith('/paycheck-config')) {
        server.paycheckConfig = body as PaycheckConfig;
        return of({ ...server.paycheckConfig });
      }
      return of(body);
    }),
    put: vi.fn((url: string, body: unknown) => {
      calls.push({ method: 'PUT', url, body });
      if (failRequests) {
        return throwError(() => ({ status: 0, message: 'Network Error' }));
      }
      if (url.endsWith('/grocery-fund')) {
        const patch = body as GroceryFund;
        server.groceryFund = {
          ...server.groceryFund,
          cycleAnchorDate: patch.cycleAnchorDate,
          cycleLengthDays: patch.cycleLengthDays,
        };
        return of({ ...server.groceryFund });
      }
      return of(body);
    }),
    delete: vi.fn((url: string) => {
      calls.push({ method: 'DELETE', url });
      if (failRequests) {
        return throwError(() => ({ status: 0, message: 'Network Error' }));
      }
      if (delete404) {
        return throwError(() => ({ status: 404, message: 'Not Found' }));
      }
      const id = url.split('/').pop()!;
      const existing = server.groceryTransactions.find((t) => t.id === id);
      if (existing) {
        const delta = existing.transactionType === 'ADD' ? -existing.amount : existing.amount;
        server.groceryFund.balance = Math.round((server.groceryFund.balance + delta) * 100) / 100;
        server.groceryTransactions = server.groceryTransactions.filter((t) => t.id !== id);
      }
      return of({ fund: { ...server.groceryFund } });
    }),
  };

  const household$ = new BehaviorSubject<{ id: number } | null>({ id: 7 });
  const householdService = {
    household$: household$.asObservable(),
    getCurrentHousehold: () => household$.value,
  };

  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: httpClient },
      { provide: HouseholdService, useValue: householdService },
      OfflineStateService,
      FinanceService,
      FinanceOfflineService,
    ],
  });

  const offlineState = injector.get(OfflineStateService);
  const financeService = injector.get(FinanceService);
  const financeOffline = runInInjectionContext(injector, () =>
    injector.get(FinanceOfflineService)
  );

  return {
    storage,
    network,
    server,
    calls,
    offlineState,
    financeService,
    financeOffline,
    setFailRequests: (val: boolean) => {
      failRequests = val;
    },
    setDelete404: (val: boolean) => {
      delete404 = val;
    },
  };
}

describe('FinanceOfflineService & FinanceService SWR', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes finances on recovery with no pending transactions', async () => {
    const ctx = setup(false);
    const load = vi.spyOn(ctx.financeService, 'loadFinanceData');
    ctx.network.onLine = true;
    await ctx.offlineState.checkReachabilityNow();
    expect(load).toHaveBeenCalledTimes(1);
    expect(ctx.financeService.groceryFund()?.balance).toBe(250);
    ctx.offlineState.ngOnDestroy();
  });

  it('caches full finance dashboard and keeps paycheck wizard ready offline', () => {
    const ctx = setup(true);
    ctx.financeService.loadFinanceData();

    expect(ctx.financeService.personalPresetStatus()).toBe('ready');
    expect(ctx.financeService.commonExpenses()).toHaveLength(1);
    expect(ctx.financeService.paycheckConfig()?.amount).toBe(2000);

    // Clear in-memory signals to simulate cold offline start
    ctx.financeService.commonExpenses.set([]);
    ctx.financeService.personalExpenses.set([]);
    ctx.financeService.personalExpensePresets.set([]);
    ctx.financeService.paycheckConfig.set(null);
    ctx.financeService.groceryFund.set(null);
    ctx.financeService.groceryTransactions.set([]);

    ctx.network.onLine = false;
    ctx.financeService.loadFinanceData();

    expect(ctx.financeService.personalPresetStatus()).toBe('ready');
    expect(ctx.financeService.commonExpenses()).toHaveLength(1);
    expect(ctx.financeService.personalExpenses()).toHaveLength(1);
    expect(ctx.financeService.paycheckConfig()?.amount).toBe(2000);
    expect(ctx.financeService.groceryFund()?.balance).toBe(250);
    expect(ctx.financeService.groceryTransactions()).toHaveLength(1);
    expect(ctx.offlineState.staleDomains()['finance']).toBe(true);
  });

  it('queues offline grocery add and replays optimistically when back online', async () => {
    const ctx = setup(true);
    ctx.financeService.loadFinanceData();

    // Switch offline and submit a grocery expense
    ctx.network.onLine = false;
    window.dispatchEvent(new Event('offline'));
    const res = await firstValueFrom(
      ctx.financeOffline.addGroceryTransaction({
        userId: '1',
        storeName: 'Super C',
        description: 'Épicerie semaine',
        amount: 75.5,
        transactionType: 'SPEND',
        date: '2026-12-18T15:00:00.000Z',
      })
    );

    expect(res.mode).toBe('queued');
    expect(ctx.financeService.groceryFund()?.balance).toBe(174.5);
    expect(ctx.financeService.groceryTransactions()).toHaveLength(2);
    const queuedTx = ctx.financeService.groceryTransactions()[0];
    expect(queuedTx.id?.startsWith(OFFLINE_GROCERY_TX_PREFIX)).toBe(true);
    expect(ctx.financeOffline.isTransactionPendingOffline(queuedTx.id)).toBe(true);
    expect(ctx.offlineState.pendingQueueCounts()['finance']).toBe(1);

    // Reconnect and verify FIFO replay
    ctx.network.onLine = true;
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 10));

    expect(ctx.offlineState.pendingQueueCounts()['finance']).toBe(0);
    expect(ctx.server.groceryFund.balance).toBe(174.5);
    expect(
      ctx.financeService
        .groceryTransactions()
        .some((t) => t.id?.startsWith(OFFLINE_GROCERY_TX_PREFIX))
    ).toBe(false);
    expect(ctx.offlineState.staleDomains()['finance']).toBe(false);
  });

  it('cancels queued offline grocery add cleanly if deleted before sync', async () => {
    const ctx = setup(true);
    ctx.financeService.loadFinanceData();

    ctx.network.onLine = false;
    await firstValueFrom(
      ctx.financeOffline.addGroceryTransaction({
        userId: '1',
        storeName: 'IGA',
        description: 'Erreur',
        amount: 30,
        transactionType: 'SPEND',
        date: '2026-12-18T15:00:00.000Z',
      })
    );

    expect(ctx.financeService.groceryFund()?.balance).toBe(220);
    const tempTx = ctx.financeService.groceryTransactions()[0];

    const delRes = await firstValueFrom(
      ctx.financeOffline.deleteGroceryTransaction(tempTx)
    );
    expect(delRes.cancelled).toBe(true);
    expect(ctx.financeService.groceryFund()?.balance).toBe(250);
    expect(ctx.offlineState.pendingQueueCounts()['finance']).toBe(0);
    expect(ctx.calls).toHaveLength(0);
  });

  it('queues delete of server grocery tx, reverses balance optimistically, and skips 404 conflicts on replay', async () => {
    const ctx = setup(true);
    ctx.financeService.loadFinanceData();

    // Go offline via transient outage
    ctx.setFailRequests(true);
    const existing = ctx.financeService.groceryTransactions()[0]; // SPEND 45
    const res = await firstValueFrom(
      ctx.financeOffline.deleteGroceryTransaction(existing)
    );

    expect(res.mode).toBe('queued');
    expect(ctx.financeService.groceryFund()?.balance).toBe(295);
    expect(ctx.financeService.groceryTransactions()).toHaveLength(0);
    expect(ctx.offlineState.pendingQueueCounts()['finance']).toBe(1);

    // Server deleted tx in the meantime (returns 404)
    ctx.setFailRequests(false);
    ctx.setDelete404(true);
    const syncRes = await ctx.financeOffline.replayQueue();

    expect(syncRes).toEqual({ applied: 0, skipped: 1 });
    expect(ctx.offlineState.pendingQueueCounts()['finance']).toBe(0);
  });

  it('queues grocery fund config updates & dashboard paycheck actions FIFO', async () => {
    const ctx = setup(true);
    ctx.financeService.loadFinanceData();

    ctx.network.onLine = false;

    await firstValueFrom(
      ctx.financeOffline.updateGroceryFundConfig({
        balance: 250,
        cycleAnchorDate: '2026-12-03',
        cycleLengthDays: 14,
      })
    );
    await firstValueFrom(
      ctx.financeOffline.updateGroceryFundConfig({
        balance: 250,
        cycleAnchorDate: '2026-12-05',
        cycleLengthDays: 21,
      })
    );
    await firstValueFrom(ctx.financeOffline.markPaycheckActioned('2026-12-15'));
    await firstValueFrom(
      ctx.financeOffline.addElectricityTransaction({
        userId: '1',
        description: 'Transfert de paie',
        amount: 80,
        transactionType: 'ADD',
        date: '2026-12-18T16:00:00.000Z',
      })
    );
    await firstValueFrom(
      ctx.financeOffline.addHouseholdTransaction({
        userId: '1',
        storeName: 'Dépôt de Paie',
        description: 'Transfert de paie',
        amount: 400,
        transactionType: 'ADD',
        date: '2026-12-18T16:00:00.000Z',
      })
    );

    // Two fund config updates coalesce into one -> 4 ops total
    expect(ctx.offlineState.pendingQueueCounts()['finance']).toBe(4);
    expect(ctx.financeService.paycheckConfig()?.lastActionedDate).toBe('2026-12-15');
    expect(ctx.financeService.electricityFund()?.balance).toBe(200);
    expect(ctx.financeService.householdFund()?.balance).toBe(900);

    ctx.network.onLine = true;
    const syncRes = await ctx.financeOffline.replayQueue();

    expect(syncRes).toEqual({ applied: 4, skipped: 0 });
    expect(ctx.server.groceryFund.cycleAnchorDate).toBe('2026-12-05');
    expect(ctx.server.groceryFund.cycleLengthDays).toBe(21);
    expect(ctx.server.paycheckConfig.lastActionedDate).toBe('2026-12-15');
    expect(ctx.server.electricityFund.balance).toBe(200);
    expect(ctx.server.householdFund.balance).toBe(900);
  });
});
