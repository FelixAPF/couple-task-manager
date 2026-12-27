import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  Observable,
  Subject,
  Subscription,
  catchError,
  firstValueFrom,
  map,
  of,
  throwError,
  timeout,
} from 'rxjs';
import {
  ElectricityTransaction,
  GroceryFund,
  GroceryTransaction,
  HouseholdTransaction,
} from '../model/finance.model';
import { FinanceService } from './finance.service';
import { HouseholdService } from './household.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from './offline-state.service';

export const OFFLINE_GROCERY_TX_PREFIX = 'offline-tx-';

export type FinanceQueueActionType =
  | 'ADD_GROCERY_TX'
  | 'DELETE_GROCERY_TX'
  | 'UPDATE_GROCERY_FUND'
  | 'ADD_ELECTRICITY_TX'
  | 'ADD_HOUSEHOLD_TX'
  | 'MARK_PAYCHECK_ACTIONED';

export interface FinanceQueueOperation {
  opId: string;
  type: FinanceQueueActionType;
  queuedAt: number;
  groceryTx?: GroceryTransaction;
  tempTxId?: string;
  txId?: string;
  balanceDelta?: number;
  groceryFundConfig?: Pick<GroceryFund, 'cycleAnchorDate' | 'cycleLengthDays'>;
  electricityTx?: ElectricityTransaction;
  householdTx?: HouseholdTransaction;
  paycheckActionedDate?: string;
}

export interface FinanceOfflineMutationResult {
  mode: 'synced' | 'queued';
  cancelled?: boolean;
}

export interface FinanceSyncEvent {
  applied: number;
  skipped: number;
}

const QUEUE_PREFIX = 'finance:queue:v1:';

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function generateOpId(now: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${now}-${Math.random().toString(36).slice(2)}`;
}

function toLocalDateString(date: Date | string): string {
  if (typeof date === 'string') {
    return date.split('T')[0];
  }
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().split('T')[0];
}

function isPermanentConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { status?: number }).status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

@Injectable({
  providedIn: 'root',
})
export class FinanceOfflineService implements OnDestroy {
  private readonly financeService = inject(FinanceService);
  private readonly householdService = inject(HouseholdService, { optional: true });
  private readonly offlineState = inject(OfflineStateService);

  private readonly sub = new Subscription();
  private readonly syncEventsSubject = new Subject<FinanceSyncEvent>();
  readonly syncEvents$ = this.syncEventsSubject.asObservable();

  private readonly queuedIdsSignal = signal<Set<string>>(new Set());
  private activeHouseholdKey: string = this.getHouseholdKey();
  private isReplaying = false;

  readonly isOffline = this.offlineState.isOffline;
  readonly pendingQueueCount = computed(
    () => this.offlineState.pendingQueueCounts()['finance'] ?? 0
  );
  readonly isSyncing = computed(() =>
    Boolean(this.offlineState.syncingDomains()['finance'])
  );
  readonly isStale = computed(() =>
    Boolean(this.offlineState.staleDomains()['finance'])
  );
  readonly queuedTempTxIds = this.queuedIdsSignal.asReadonly();

  constructor() {
    this.syncQueueMetadata(this.activeHouseholdKey);

    if (this.householdService?.household$) {
      this.sub.add(
        this.householdService.household$.subscribe((household) => {
          const nextKey = String(household?.id ?? 'default');
          if (nextKey !== this.activeHouseholdKey) {
            this.activeHouseholdKey = nextKey;
            this.syncQueueMetadata(nextKey);
            this.applyPendingOverlayIfNeeded();
            if (this.canAttemptNetwork()) {
              void this.replayQueue();
            }
          }
        })
      );
    }

    this.sub.add(
      this.offlineState.online$.subscribe(() => {
        // A completed replay already refreshes balances. A read-only visit needs
        // the same refresh even though replayQueue would have returned early.
        if (this.pendingQueueCount() || this.isReplaying) {
          void this.replayQueue();
        } else if (this.householdService?.getCurrentHousehold()?.id) {
          this.financeService.loadFinanceData();
        }
      })
    );

    if (this.financeService.dataRefreshed$) {
      this.sub.add(
        this.financeService.dataRefreshed$.subscribe(() => {
          this.applyPendingOverlayIfNeeded();
        })
      );
    }

    if (
      this.canAttemptNetwork() &&
      this.readQueue(this.activeHouseholdKey).length > 0
    ) {
      void this.replayQueue();
    }
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
  }

  isTransactionPendingOffline(txId?: string | null): boolean {
    if (!txId) return false;
    return this.queuedIdsSignal().has(txId);
  }

  addGroceryTransaction(
    tx: GroceryTransaction
  ): Observable<FinanceOfflineMutationResult> {
    if (!this.canAttemptNetwork()) {
      this.enqueueAndApplyAddGrocery(tx);
      return of({ mode: 'queued' });
    }

    return this.financeService.addGroceryTransaction(tx).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.offlineState.reportOnline();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (!isTransientNetworkError(err)) {
          return throwError(() => err);
        }
        this.offlineState.reportOutage();
        this.enqueueAndApplyAddGrocery(tx);
        return of({ mode: 'queued' as const });
      })
    );
  }

  deleteGroceryTransaction(
    tx: GroceryTransaction
  ): Observable<FinanceOfflineMutationResult> {
    if (!tx.id) {
      return of({ mode: 'synced' });
    }

    if (tx.id.startsWith(OFFLINE_GROCERY_TX_PREFIX)) {
      this.cancelQueuedAddGrocery(tx);
      return of({ mode: 'queued', cancelled: true });
    }

    const balanceDelta = tx.transactionType === 'ADD' ? -tx.amount : tx.amount;

    if (!this.canAttemptNetwork()) {
      this.enqueueAndApplyDeleteGrocery(tx.id, balanceDelta);
      return of({ mode: 'queued' });
    }

    return this.financeService.deleteGroceryTransaction(tx.id).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.offlineState.reportOnline();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (!isTransientNetworkError(err)) {
          return throwError(() => err);
        }
        this.offlineState.reportOutage();
        this.enqueueAndApplyDeleteGrocery(tx.id!, balanceDelta);
        return of({ mode: 'queued' as const });
      })
    );
  }

  updateGroceryFundConfig(
    updatedFund: GroceryFund
  ): Observable<FinanceOfflineMutationResult> {
    const configPatch: Pick<GroceryFund, 'cycleAnchorDate' | 'cycleLengthDays'> = {
      cycleAnchorDate: updatedFund.cycleAnchorDate,
      cycleLengthDays: updatedFund.cycleLengthDays,
    };

    if (!this.canAttemptNetwork()) {
      this.enqueueAndApplyUpdateGroceryFund(configPatch);
      return of({ mode: 'queued' });
    }

    return this.financeService.updateGroceryFund(updatedFund).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.offlineState.reportOnline();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (!isTransientNetworkError(err)) {
          return throwError(() => err);
        }
        this.offlineState.reportOutage();
        this.enqueueAndApplyUpdateGroceryFund(configPatch);
        return of({ mode: 'queued' as const });
      })
    );
  }

  markPaycheckActioned(
    date: Date | string
  ): Observable<FinanceOfflineMutationResult> {
    const localDate = toLocalDateString(date);

    if (!this.canAttemptNetwork()) {
      this.enqueueAndApplyMarkPaycheck(localDate);
      return of({ mode: 'queued' });
    }

    return this.financeService.markPaycheckActioned(localDate).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.offlineState.reportOnline();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (!isTransientNetworkError(err)) {
          return throwError(() => err);
        }
        this.offlineState.reportOutage();
        this.enqueueAndApplyMarkPaycheck(localDate);
        return of({ mode: 'queued' as const });
      })
    );
  }

  addElectricityTransaction(
    tx: ElectricityTransaction
  ): Observable<FinanceOfflineMutationResult> {
    if (!this.canAttemptNetwork()) {
      this.enqueueAndApplyAddElectricity(tx);
      return of({ mode: 'queued' });
    }

    return this.financeService.addElectricityTransaction(tx).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.offlineState.reportOnline();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (!isTransientNetworkError(err)) {
          return throwError(() => err);
        }
        this.offlineState.reportOutage();
        this.enqueueAndApplyAddElectricity(tx);
        return of({ mode: 'queued' as const });
      })
    );
  }

  addHouseholdTransaction(
    tx: HouseholdTransaction
  ): Observable<FinanceOfflineMutationResult> {
    if (!this.canAttemptNetwork()) {
      this.enqueueAndApplyAddHousehold(tx);
      return of({ mode: 'queued' });
    }

    return this.financeService.addHouseholdTransaction(tx).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.offlineState.reportOnline();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (!isTransientNetworkError(err)) {
          return throwError(() => err);
        }
        this.offlineState.reportOutage();
        this.enqueueAndApplyAddHousehold(tx);
        return of({ mode: 'queued' as const });
      })
    );
  }

  async replayQueue(): Promise<FinanceSyncEvent> {
    if (this.isReplaying || !this.isBrowserOnline()) {
      return { applied: 0, skipped: 0 };
    }

    const householdKey = this.getHouseholdKey();
    let queue = this.readQueue(householdKey);
    if (queue.length === 0) {
      this.offlineState.setDomainSyncing('finance', false);
      return { applied: 0, skipped: 0 };
    }

    this.isReplaying = true;
    this.offlineState.setDomainSyncing('finance', true);

    let applied = 0;
    let skipped = 0;

    try {
      while (queue.length > 0) {
        const op = queue[0];
        try {
          await this.replaySingleOp(op);
          applied += 1;
          queue = queue.slice(1);
          this.writeQueue(householdKey, queue);
        } catch (err) {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            break;
          }
          if (isPermanentConflictError(err)) {
            skipped += 1;
            queue = queue.slice(1);
            this.writeQueue(householdKey, queue);
            continue;
          }
          this.offlineState.reportOutage();
          break;
        }
      }

      if (queue.length === 0) {
        this.offlineState.reportOnline();
        this.offlineState.markDomainStale('finance', false);
        this.offlineState.markDomainStale('dashboard', false);
        this.financeService.loadFinanceData();
      }

      if (applied > 0 || skipped > 0) {
        this.syncEventsSubject.next({ applied, skipped });
      }
      return { applied, skipped };
    } finally {
      this.isReplaying = false;
      this.offlineState.setDomainSyncing('finance', false);
    }
  }

  private async replaySingleOp(op: FinanceQueueOperation): Promise<void> {
    switch (op.type) {
      case 'ADD_GROCERY_TX': {
        if (!op.groceryTx) return;
        if (op.tempTxId) {
          this.financeService.groceryTransactions.update((txs) =>
            txs.filter((t) => t.id !== op.tempTxId)
          );
        }
        await firstValueFrom(
          this.financeService
            .addGroceryTransaction(op.groceryTx)
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        return;
      }
      case 'DELETE_GROCERY_TX': {
        if (!op.txId) return;
        await firstValueFrom(
          this.financeService
            .deleteGroceryTransaction(op.txId)
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        return;
      }
      case 'UPDATE_GROCERY_FUND': {
        if (!op.groceryFundConfig) return;
        const base = this.financeService.groceryFund() ?? { balance: 0 };
        await firstValueFrom(
          this.financeService
            .updateGroceryFund({
              ...base,
              cycleAnchorDate: op.groceryFundConfig.cycleAnchorDate,
              cycleLengthDays: op.groceryFundConfig.cycleLengthDays,
            })
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        return;
      }
      case 'ADD_ELECTRICITY_TX': {
        if (!op.electricityTx) return;
        await firstValueFrom(
          this.financeService
            .addElectricityTransaction(op.electricityTx)
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        return;
      }
      case 'ADD_HOUSEHOLD_TX': {
        if (!op.householdTx) return;
        await firstValueFrom(
          this.financeService
            .addHouseholdTransaction(op.householdTx)
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        return;
      }
      case 'MARK_PAYCHECK_ACTIONED': {
        if (!op.paycheckActionedDate) return;
        await firstValueFrom(
          this.financeService
            .markPaycheckActioned(op.paycheckActionedDate)
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        return;
      }
    }
  }

  private enqueueAndApplyAddGrocery(tx: GroceryTransaction): void {
    const now = Date.now();
    const opId = generateOpId(now);
    const tempTxId = `${OFFLINE_GROCERY_TX_PREFIX}${opId}`;
    const cleanTx: GroceryTransaction = { ...tx, id: undefined };

    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey);
    queue.push({
      opId,
      type: 'ADD_GROCERY_TX',
      queuedAt: now,
      groceryTx: cleanTx,
      tempTxId,
    });
    this.writeQueue(householdKey, queue);

    const delta = tx.transactionType === 'ADD' ? tx.amount : -tx.amount;
    this.adjustOptimisticGroceryFundBalance(delta);
    this.financeService.groceryTransactions.update((txs) => [
      { ...cleanTx, id: tempTxId },
      ...txs,
    ]);
    this.markStaleAndPersist();
  }

  private cancelQueuedAddGrocery(tx: GroceryTransaction): void {
    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey);
    const nextQueue = queue.filter(
      (op) => !(op.type === 'ADD_GROCERY_TX' && op.tempTxId === tx.id)
    );
    this.writeQueue(householdKey, nextQueue);

    const reverseDelta = tx.transactionType === 'ADD' ? -tx.amount : tx.amount;
    this.adjustOptimisticGroceryFundBalance(reverseDelta);
    this.financeService.groceryTransactions.update((txs) =>
      txs.filter((item) => item.id !== tx.id)
    );
    this.financeService.persistSnapshot();
  }

  private enqueueAndApplyDeleteGrocery(
    txId: string,
    balanceDelta: number
  ): void {
    const now = Date.now();
    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey);
    if (!queue.some((op) => op.type === 'DELETE_GROCERY_TX' && op.txId === txId)) {
      queue.push({
        opId: generateOpId(now),
        type: 'DELETE_GROCERY_TX',
        queuedAt: now,
        txId,
        balanceDelta,
      });
      this.writeQueue(householdKey, queue);
    }

    this.adjustOptimisticGroceryFundBalance(balanceDelta);
    this.financeService.groceryTransactions.update((txs) =>
      txs.filter((item) => item.id !== txId)
    );
    this.markStaleAndPersist();
  }

  private enqueueAndApplyUpdateGroceryFund(
    config: Pick<GroceryFund, 'cycleAnchorDate' | 'cycleLengthDays'>
  ): void {
    const now = Date.now();
    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey).filter(
      (op) => op.type !== 'UPDATE_GROCERY_FUND'
    );
    queue.push({
      opId: generateOpId(now),
      type: 'UPDATE_GROCERY_FUND',
      queuedAt: now,
      groceryFundConfig: config,
    });
    this.writeQueue(householdKey, queue);

    const current = this.financeService.groceryFund() ?? { balance: 0 };
    this.financeService.groceryFund.set({
      ...current,
      cycleAnchorDate: config.cycleAnchorDate,
      cycleLengthDays: config.cycleLengthDays,
    });
    this.markStaleAndPersist();
  }

  private enqueueAndApplyMarkPaycheck(localDate: string): void {
    const now = Date.now();
    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey).filter(
      (op) => op.type !== 'MARK_PAYCHECK_ACTIONED'
    );
    queue.push({
      opId: generateOpId(now),
      type: 'MARK_PAYCHECK_ACTIONED',
      queuedAt: now,
      paycheckActionedDate: localDate,
    });
    this.writeQueue(householdKey, queue);

    const currentConfig = this.financeService.paycheckConfig();
    if (currentConfig) {
      this.financeService.paycheckConfig.set({
        ...currentConfig,
        lastActionedDate: localDate,
      });
    }
    this.markStaleAndPersist();
  }

  private enqueueAndApplyAddElectricity(tx: ElectricityTransaction): void {
    const now = Date.now();
    const opId = generateOpId(now);
    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey);
    queue.push({
      opId,
      type: 'ADD_ELECTRICITY_TX',
      queuedAt: now,
      electricityTx: tx,
    });
    this.writeQueue(householdKey, queue);

    const delta = tx.transactionType === 'ADD' ? tx.amount : -tx.amount;
    const currentFund = this.financeService.electricityFund() ?? { balance: 0 };
    this.financeService.electricityFund.set({
      ...currentFund,
      balance: round2((currentFund.balance ?? 0) + delta),
    });
    this.financeService.electricityTransactions.update((txs) => [
      { ...tx, id: `${OFFLINE_GROCERY_TX_PREFIX}${opId}` },
      ...txs,
    ]);
    this.markStaleAndPersist();
  }

  private enqueueAndApplyAddHousehold(tx: HouseholdTransaction): void {
    const now = Date.now();
    const opId = generateOpId(now);
    const householdKey = this.getHouseholdKey();
    const queue = this.readQueue(householdKey);
    queue.push({
      opId,
      type: 'ADD_HOUSEHOLD_TX',
      queuedAt: now,
      householdTx: tx,
    });
    this.writeQueue(householdKey, queue);

    const delta = tx.transactionType === 'ADD' ? tx.amount : -tx.amount;
    const currentFund = this.financeService.householdFund() ?? { balance: 0 };
    this.financeService.householdFund.set({
      ...currentFund,
      balance: round2((currentFund.balance ?? 0) + delta),
    });
    this.financeService.householdTransactions.update((txs) => [
      { ...tx, id: `${OFFLINE_GROCERY_TX_PREFIX}${opId}` },
      ...txs,
    ]);
    this.markStaleAndPersist();
  }

  private applyPendingOverlayIfNeeded(): void {
    const queue = this.readQueue(this.getHouseholdKey());
    if (queue.length === 0) return;

    for (const op of queue) {
      if (op.type === 'ADD_GROCERY_TX' && op.groceryTx && op.tempTxId) {
        const exists = this.financeService
          .groceryTransactions()
          .some((t) => t.id === op.tempTxId);
        if (!exists) {
          const delta =
            op.groceryTx.transactionType === 'ADD'
              ? op.groceryTx.amount
              : -op.groceryTx.amount;
          this.adjustOptimisticGroceryFundBalance(delta);
          this.financeService.groceryTransactions.update((txs) => [
            { ...op.groceryTx!, id: op.tempTxId },
            ...txs,
          ]);
        }
      } else if (op.type === 'DELETE_GROCERY_TX' && op.txId) {
        const stillPresent = this.financeService
          .groceryTransactions()
          .some((t) => t.id === op.txId);
        if (stillPresent) {
          if (typeof op.balanceDelta === 'number') {
            this.adjustOptimisticGroceryFundBalance(op.balanceDelta);
          }
          this.financeService.groceryTransactions.update((txs) =>
            txs.filter((t) => t.id !== op.txId)
          );
        }
      } else if (op.type === 'UPDATE_GROCERY_FUND' && op.groceryFundConfig) {
        const current = this.financeService.groceryFund() ?? { balance: 0 };
        this.financeService.groceryFund.set({
          ...current,
          cycleAnchorDate: op.groceryFundConfig.cycleAnchorDate,
          cycleLengthDays: op.groceryFundConfig.cycleLengthDays,
        });
      } else if (op.type === 'MARK_PAYCHECK_ACTIONED' && op.paycheckActionedDate) {
        const cfg = this.financeService.paycheckConfig();
        if (cfg && cfg.lastActionedDate !== op.paycheckActionedDate) {
          this.financeService.paycheckConfig.set({
            ...cfg,
            lastActionedDate: op.paycheckActionedDate,
          });
        }
      }
    }
  }

  private adjustOptimisticGroceryFundBalance(delta: number): void {
    const current = this.financeService.groceryFund() ?? { balance: 0 };
    this.financeService.groceryFund.set({
      ...current,
      balance: round2((current.balance ?? 0) + delta),
    });
  }

  private markStaleAndPersist(): void {
    this.offlineState.markDomainStale('finance', true);
    this.offlineState.markDomainStale('dashboard', true);
    this.financeService.persistSnapshot();
  }

  private isBrowserOnline(): boolean {
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }

  private canAttemptNetwork(): boolean {
    return this.isBrowserOnline() && !this.offlineState.isOffline();
  }

  private getHouseholdKey(): string {
    return String(this.householdService?.getCurrentHousehold()?.id ?? 'default');
  }

  private queueStorageKey(householdKey: string): string {
    return `${QUEUE_PREFIX}${householdKey}`;
  }

  private readQueue(householdKey: string): FinanceQueueOperation[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.queueStorageKey(householdKey));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeQueue(householdKey: string, queue: FinanceQueueOperation[]): void {
    if (typeof localStorage !== 'undefined') {
      try {
        if (queue.length === 0) {
          localStorage.removeItem(this.queueStorageKey(householdKey));
        } else {
          localStorage.setItem(
            this.queueStorageKey(householdKey),
            JSON.stringify(queue)
          );
        }
      } catch {
        // Ignore storage quota or private mode errors.
      }
    }
    this.syncQueueMetadataFromArray(queue);
  }

  private syncQueueMetadata(householdKey: string): void {
    this.syncQueueMetadataFromArray(this.readQueue(householdKey));
  }

  private syncQueueMetadataFromArray(queue: FinanceQueueOperation[]): void {
    this.offlineState.setQueueCount('finance', queue.length);
    const ids = new Set<string>();
    for (const op of queue) {
      if (op.tempTxId) {
        ids.add(op.tempTxId);
      }
    }
    this.queuedIdsSignal.set(ids);
  }
}
