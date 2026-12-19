import { Injectable, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environment';
import { 
  HouseholdMemberFinance, CommonExpense, BankAccount, PaycheckConfig, 
  PersonalExpense, SubAccount, GroceryFund, GroceryTransaction,
  HouseholdFund, ElectricityFund, ElectricityTransaction, HouseholdTransaction, HydroBill,
  PendingTransfer, CreatePendingTransferRequest,
  PersonalExpensePreset, PersonalExpensePresetRequest, ApplyPersonalExpensePresetResponse,
  CommonExpensePreset, CommonExpensePresetRequest, ApplyCommonExpensePresetResponse
} from '../model/finance.model';
import { tap, timeout, catchError } from 'rxjs/operators';
import { of, Observable, Subject } from 'rxjs';
import { HouseholdService } from './household.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from './offline-state.service';

export interface FinanceDashboardCache {
  householdMembers?: HouseholdMemberFinance[];
  commonExpenses?: CommonExpense[];
  commonExpensePresets?: CommonExpensePreset[];
  bankAccounts?: BankAccount[];
  personalExpenses?: PersonalExpense[];
  personalExpensePresets?: PersonalExpensePreset[];
  paycheckConfig?: PaycheckConfig | null;
  groceryFund?: GroceryFund | null;
  groceryTransactions?: GroceryTransaction[];
  householdFund?: HouseholdFund | null;
  householdTransactions?: HouseholdTransaction[];
  electricityFund?: ElectricityFund | null;
  electricityTransactions?: ElectricityTransaction[];
  hydroBills?: HydroBill[];
  pendingTransfers?: PendingTransfer[];
  savedAt: number;
}

@Injectable({
  providedIn: 'root'
})
export class FinanceService {
  private http = inject(HttpClient);
  private householdService = inject(HouseholdService, { optional: true });
  private offlineState = inject(OfflineStateService, { optional: true });
  private apiUrl = `${environment.apiUrl}finance`;

  public householdMembers = signal<HouseholdMemberFinance[]>([]);
  public commonExpenses = signal<CommonExpense[]>([]);
  public commonExpensePresets = signal<CommonExpensePreset[]>([]);
  public bankAccounts = signal<BankAccount[]>([]);
  public personalExpenses = signal<PersonalExpense[]>([]);
  readonly personalPresetStatus = signal<'loading' | 'ready' | 'error'>('loading');
  public personalExpensePresets = signal<PersonalExpensePreset[]>([]);
  public paycheckConfig = signal<PaycheckConfig | null>(null);
  
  public groceryFund = signal<GroceryFund | null>(null);
  public groceryTransactions = signal<GroceryTransaction[]>([]);
  
  public householdFund = signal<HouseholdFund | null>(null);
  public householdTransactions = signal<HouseholdTransaction[]>([]);
  
  public electricityFund = signal<ElectricityFund | null>(null);
  public electricityTransactions = signal<ElectricityTransaction[]>([]);

  public hydroBills = signal<HydroBill[]>([]);
  public pendingTransfers = signal<PendingTransfer[]>([]);

  public skippedSetupSteps = signal<string[]>(this.readSkippedSetupSteps());

  private readonly dataRefreshedSubject = new Subject<void>();
  readonly dataRefreshed$ = this.dataRefreshedSubject.asObservable();

  constructor() {}

  private readSkippedSetupSteps(): string[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const parsed = JSON.parse(localStorage.getItem('financeWizardSkipped') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  markWizardStepCompleted(stepId: string) {
    if (!this.skippedSetupSteps().includes(stepId)) {
      const updated = [...this.skippedSetupSteps(), stepId];
      this.skippedSetupSteps.set(updated);
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('financeWizardSkipped', JSON.stringify(updated));
        } catch {
          // Ignore storage quota or private mode errors.
        }
      }
    }
  }

  private dashboardCacheKey(): string {
    const id = this.householdService?.getCurrentHousehold()?.id ?? 'default';
    return `finance:dashboard:v1:${id}`;
  }

  private readDashboardCache(key: string): FinanceDashboardCache | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as FinanceDashboardCache;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  private persistDashboardCache(key: string): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const snapshot: FinanceDashboardCache = {
        householdMembers: this.householdMembers(),
        commonExpenses: this.commonExpenses(),
        commonExpensePresets: this.commonExpensePresets(),
        bankAccounts: this.bankAccounts(),
        personalExpenses: this.personalExpenses(),
        personalExpensePresets: this.personalExpensePresets(),
        paycheckConfig: this.paycheckConfig(),
        groceryFund: this.groceryFund(),
        groceryTransactions: this.groceryTransactions(),
        householdFund: this.householdFund(),
        householdTransactions: this.householdTransactions(),
        electricityFund: this.electricityFund(),
        electricityTransactions: this.electricityTransactions(),
        hydroBills: this.hydroBills(),
        pendingTransfers: this.pendingTransfers(),
        savedAt: Date.now(),
      };
      localStorage.setItem(key, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota or private mode errors.
    }
  }

  persistSnapshot(): void {
    this.persistDashboardCache(this.dashboardCacheKey());
  }

  private hydrateFromCache(cached: FinanceDashboardCache): void {
    if (Array.isArray(cached.householdMembers)) {
      this.householdMembers.set(cached.householdMembers);
    }
    if (Array.isArray(cached.commonExpenses)) {
      this.commonExpenses.set(cached.commonExpenses);
    }
    if (Array.isArray(cached.commonExpensePresets)) {
      this.commonExpensePresets.set(cached.commonExpensePresets);
    }
    if (Array.isArray(cached.bankAccounts)) {
      this.bankAccounts.set(cached.bankAccounts);
    }
    if (Array.isArray(cached.personalExpenses)) {
      this.personalExpenses.set(cached.personalExpenses);
    }
    if (Array.isArray(cached.personalExpensePresets)) {
      this.personalExpensePresets.set(cached.personalExpensePresets);
      this.personalPresetStatus.set('ready');
    }
    if (cached.paycheckConfig !== undefined) {
      this.paycheckConfig.set(cached.paycheckConfig);
    }
    if (cached.groceryFund !== undefined) {
      this.groceryFund.set(cached.groceryFund);
    }
    if (Array.isArray(cached.groceryTransactions)) {
      this.groceryTransactions.set(cached.groceryTransactions);
    }
    if (cached.householdFund !== undefined) {
      this.householdFund.set(cached.householdFund);
    }
    if (Array.isArray(cached.householdTransactions)) {
      this.householdTransactions.set(cached.householdTransactions);
    }
    if (cached.electricityFund !== undefined) {
      this.electricityFund.set(cached.electricityFund);
    }
    if (Array.isArray(cached.electricityTransactions)) {
      this.electricityTransactions.set(cached.electricityTransactions);
    }
    if (Array.isArray(cached.hydroBills)) {
      this.hydroBills.set(cached.hydroBills);
    }
    if (Array.isArray(cached.pendingTransfers)) {
      this.pendingTransfers.set(cached.pendingTransfers);
    }
  }

  private safeGet<T>(
    url: string,
    onSuccess: (res: T) => void,
    onFailure?: () => void,
    onDone?: () => void
  ): void {
    this.http
      .get<T>(url)
      .pipe(
        timeout(API_FAST_TIMEOUT_MS),
        catchError((err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState?.reportOutage();
          }
          onFailure?.();
          onDone?.();
          return of(null);
        })
      )
      .subscribe((res) => {
        if (res !== null) {
          onSuccess(res);
          onDone?.();
        }
      });
  }

  loadFinanceData() {
    const cacheKey = this.dashboardCacheKey();
    const cached = this.readDashboardCache(cacheKey);
    if (cached) {
      this.hydrateFromCache(cached);
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.offlineState?.markDomainStale('dashboard', true);
      this.offlineState?.markDomainStale('finance', true);
      if (!cached || cached.personalExpensePresets === undefined) {
        this.personalPresetStatus.set('error');
      } else {
        this.personalPresetStatus.set('ready');
      }
      this.dataRefreshedSubject.next();
      return;
    }

    let anyFailure = false;
    let remainingGets = 15;
    this.offlineState?.setDomainSyncing('finance', true);

    const onEndpointDone = () => {
      remainingGets -= 1;
      if (remainingGets <= 0) {
        this.offlineState?.setDomainSyncing('finance', false);
        this.dataRefreshedSubject.next();
      }
    };

    const markDashboardFresh = () => {
      this.persistDashboardCache(cacheKey);
      this.offlineState?.reportOnline();
      this.offlineState?.markDomainStale('dashboard', false);
      if (!anyFailure) {
        this.offlineState?.markDomainStale('finance', false);
      }
      this.dataRefreshedSubject.next();
    };
    const markDashboardStale = () => {
      anyFailure = true;
      this.offlineState?.markDomainStale('dashboard', true);
      this.offlineState?.markDomainStale('finance', true);
    };

    this.safeGet<HouseholdMemberFinance[]>(
      `${this.apiUrl}/members`,
      (res) => {
        this.householdMembers.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<CommonExpense[]>(
      `${this.apiUrl}/common-expenses`,
      (res) => {
        this.commonExpenses.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<CommonExpensePreset[]>(
      `${this.apiUrl}/common-expense-presets`,
      (res) => {
        this.commonExpensePresets.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<BankAccount[]>(
      `${this.apiUrl}/bank-accounts`,
      (res) => {
        this.bankAccounts.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<PersonalExpense[]>(
      `${this.apiUrl}/personal-expenses`,
      (res) => {
        this.personalExpenses.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );

    if (!cached || cached.personalExpensePresets === undefined) {
      this.personalPresetStatus.set('loading');
    }
    this.loadPersonalExpensePresets()
      .pipe(
        timeout(API_FAST_TIMEOUT_MS),
        catchError((err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState?.reportOutage();
          }
          markDashboardStale();
          if (!cached || cached.personalExpensePresets === undefined) {
            this.personalPresetStatus.set('error');
          } else {
            this.personalPresetStatus.set('ready');
          }
          onEndpointDone();
          return of(null);
        })
      )
      .subscribe((res) => {
        if (res !== null) {
          this.personalPresetStatus.set('ready');
          markDashboardFresh();
          onEndpointDone();
        }
      });

    this.safeGet<PaycheckConfig>(
      `${this.apiUrl}/paycheck-config`,
      (res) => {
        this.paycheckConfig.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );

    this.safeGet<GroceryFund>(
      `${this.apiUrl}/grocery-fund`,
      (res) => {
        this.groceryFund.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<GroceryTransaction[]>(
      `${this.apiUrl}/grocery-transactions`,
      (res) => {
        this.groceryTransactions.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );

    this.safeGet<HouseholdFund>(
      `${this.apiUrl}/household-fund`,
      (res) => {
        this.householdFund.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<HouseholdTransaction[]>(
      `${this.apiUrl}/household-transactions`,
      (res) => {
        this.householdTransactions.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );

    this.safeGet<ElectricityFund>(
      `${this.apiUrl}/electricity-fund`,
      (res) => {
        this.electricityFund.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
    this.safeGet<ElectricityTransaction[]>(
      `${this.apiUrl}/electricity-transactions`,
      (res) => {
        this.electricityTransactions.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );

    // NEW: Load Hydro Bills
    this.safeGet<HydroBill[]>(
      `${this.apiUrl}/hydro-bills`,
      (res) => {
        this.hydroBills.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );

    // Load Pending Transfers
    this.safeGet<PendingTransfer[]>(
      `${this.apiUrl}/pending-transfers`,
      (res) => {
        this.pendingTransfers.set(res);
        markDashboardFresh();
      },
      markDashboardStale,
      onEndpointDone
    );
  }

  updateMemberRatio(userId: string, proratedPercentage: number) {
    return this.http.put<HouseholdMemberFinance>(`${this.apiUrl}/members/${userId}`, { proratedPercentage }).pipe(
      tap(updated => this.householdMembers.update(members => members.map(m => m.userId === updated.userId ? updated : m)))
    );
  }

  addCommonExpense(expense: CommonExpense) {
    return this.http.post<CommonExpense>(`${this.apiUrl}/common-expenses`, expense).pipe(
      tap(added => this.commonExpenses.update(exps => [...exps, added]))
    );
  }

  updateCommonExpense(expense: CommonExpense) {
    return this.http.put<CommonExpense>(`${this.apiUrl}/common-expenses/${expense.id}`, expense).pipe(
      tap(updated => this.commonExpenses.update(exps => exps.map(e => e.id === updated.id ? updated : e)))
    );
  }

  deleteCommonExpense(id: string) {
    return this.http.delete(`${this.apiUrl}/common-expenses/${id}`).pipe(
      tap(() => this.commonExpenses.update(exps => exps.filter(e => e.id !== id)))
    );
  }

  // --- Common (Household) Expense Presets ---
  loadCommonExpensePresets() {
    return this.http.get<CommonExpensePreset[]>(`${this.apiUrl}/common-expense-presets`).pipe(
      tap(res => this.commonExpensePresets.set(res))
    );
  }

  createCommonExpensePreset(request: CommonExpensePresetRequest) {
    return this.http.post<CommonExpensePreset>(`${this.apiUrl}/common-expense-presets`, request).pipe(
      tap(created => {
        this.commonExpensePresets.update(list => [
          ...list.map(p => ({ ...p, isActive: false })),
          created
        ]);
      })
    );
  }

  updateCommonExpensePreset(id: string, request: CommonExpensePresetRequest) {
    return this.http.put<CommonExpensePreset>(`${this.apiUrl}/common-expense-presets/${id}`, request).pipe(
      tap(updated => {
        this.commonExpensePresets.update(list => list.map(p => p.id === updated.id ? updated : p));
      })
    );
  }

  applyCommonExpensePreset(id: string) {
    return this.http.post<ApplyCommonExpensePresetResponse>(`${this.apiUrl}/common-expense-presets/${id}/apply`, {}).pipe(
      tap(res => {
        this.commonExpenses.set(res.expenses);
        this.commonExpensePresets.update(list =>
          list.map(p => ({ ...p, isActive: p.id === res.appliedPresetId }))
        );
      })
    );
  }

  deleteCommonExpensePreset(id: string) {
    return this.http.delete<void>(`${this.apiUrl}/common-expense-presets/${id}`).pipe(
      tap(() => this.commonExpensePresets.update(list => list.filter(p => p.id !== id)))
    );
  }

  
  updateElectricityFund(updatedFund: ElectricityFund) {
    return this.http.put<ElectricityFund>(`${this.apiUrl}/electricity-fund`, updatedFund).pipe(
      tap(saved => this.electricityFund.set(saved))
    );
  }

  addBankAccount(bank: BankAccount) {
    return this.http.post<BankAccount>(`${this.apiUrl}/bank-accounts`, bank).pipe(
      tap(added => this.bankAccounts.update(banks => [...banks, added]))
    );
  }

  updateBankAccount(bank: BankAccount) {
    return this.http.put<BankAccount>(`${this.apiUrl}/bank-accounts/${bank.id}`, bank).pipe(
      tap(updated => this.bankAccounts.update(banks => banks.map(b => b.id === updated.id ? updated : b)))
    );
  }

  deleteBankAccount(id: string) {
    return this.http.delete(`${this.apiUrl}/bank-accounts/${id}`).pipe(
      tap(() => this.bankAccounts.update(banks => banks.filter(b => b.id !== id)))
    );
  }

  addSubAccount(bankId: string, sub: SubAccount) {
    return this.http.post<BankAccount>(`${this.apiUrl}/bank-accounts/${bankId}/sub-accounts`, sub).pipe(
      tap(updatedBank => this.bankAccounts.update(banks => banks.map(b => b.id === updatedBank.id ? updatedBank : b)))
    );
  }

  deleteSubAccount(bankId: string, subId: string) {
    return this.http.delete<BankAccount>(`${this.apiUrl}/bank-accounts/${bankId}/sub-accounts/${subId}`).pipe(
      tap(updatedBank => this.bankAccounts.update(banks => banks.map(b => b.id === updatedBank.id ? updatedBank : b)))
    );
  }

  addPersonalExpense(expense: PersonalExpense) {
    return this.http.post<PersonalExpense>(`${this.apiUrl}/personal-expenses`, expense).pipe(
      tap(added => this.personalExpenses.update(exps => [...exps, added]))
    );
  }

  updatePersonalExpense(expense: PersonalExpense) {
    return this.http.put<PersonalExpense>(`${this.apiUrl}/personal-expenses/${expense.id}`, expense).pipe(
      tap(updated => this.personalExpenses.update(exps => exps.map(e => e.id === updated.id ? updated : e)))
    );
  }

  deletePersonalExpense(id: string) {
    return this.http.delete(`${this.apiUrl}/personal-expenses/${id}`).pipe(
      tap(() => this.personalExpenses.update(exps => exps.filter(e => e.id !== id)))
    );
  }

  // --- Personal Expense Presets ---
  loadPersonalExpensePresets() {
    return this.http.get<PersonalExpensePreset[]>(`${this.apiUrl}/personal-expense-presets`).pipe(
      tap(res => this.personalExpensePresets.set(res))
    );
  }

  createPersonalExpensePreset(request: PersonalExpensePresetRequest) {
    return this.http.post<PersonalExpensePreset>(`${this.apiUrl}/personal-expense-presets`, request).pipe(
      tap(created => {
        this.personalExpensePresets.update(list => [
          ...list.map(p => ({ ...p, isActive: false })),
          created
        ]);
      })
    );
  }

  updatePersonalExpensePreset(id: string, request: PersonalExpensePresetRequest) {
    return this.http.put<PersonalExpensePreset>(`${this.apiUrl}/personal-expense-presets/${id}`, request).pipe(
      tap(updated => {
        this.personalExpensePresets.update(list => list.map(p => p.id === updated.id ? updated : p));
      })
    );
  }

  applyPersonalExpensePreset(id: string) {
    return this.http.post<ApplyPersonalExpensePresetResponse>(`${this.apiUrl}/personal-expense-presets/${id}/apply`, {}).pipe(
      tap(res => {
        this.personalExpenses.set(res.expenses);
        this.personalExpensePresets.update(list =>
          list.map(p => ({ ...p, isActive: p.id === res.appliedPresetId }))
        );
      })
    );
  }

  deletePersonalExpensePreset(id: string) {
    return this.http.delete<void>(`${this.apiUrl}/personal-expense-presets/${id}`).pipe(
      tap(() => this.personalExpensePresets.update(list => list.filter(p => p.id !== id)))
    );
  }

  savePaycheckConfig(config: PaycheckConfig) {
    // Intercept and fix the timezone shift before it hits the backend
    if (config.referenceDate && config.referenceDate instanceof Date) {
        const offset = config.referenceDate.getTimezoneOffset() * 60000;
        config.referenceDate = new Date(config.referenceDate.getTime() - offset).toISOString().split('T')[0];
    }

    return this.http.post<PaycheckConfig>(`${this.apiUrl}/paycheck-config`, config).pipe(
      tap(saved => {
        this.paycheckConfig.set(saved);
        this.persistSnapshot();
      })
    );
  }
  
  markPaycheckActioned(date: Date | string): Observable<PaycheckConfig | null> {
    const config = this.paycheckConfig();
    if (config) {
      let localDateString: string;
      
      if (typeof date === 'string') {
        localDateString = date.split('T')[0];
      } else {
        const offset = date.getTimezoneOffset() * 60000;
        localDateString = new Date(date.getTime() - offset).toISOString().split('T')[0];
      }
      
      const updatedConfig = { ...config, lastActionedDate: localDateString };
      return this.savePaycheckConfig(updatedConfig);
    }
    return of(null);
  }

  updateGroceryFund(updatedFund: GroceryFund) {
    return this.http.put<GroceryFund>(`${this.apiUrl}/grocery-fund`, updatedFund).pipe(
      tap(saved => {
        this.groceryFund.set(saved);
        this.persistSnapshot();
      })
    );
  }
  addGroceryTransaction(transaction: GroceryTransaction) {
    return this.http.post<{ fund: GroceryFund, transaction: GroceryTransaction }>(`${this.apiUrl}/grocery-transactions`, transaction).pipe(
      tap(res => {
        this.groceryFund.set(res.fund);
        this.groceryTransactions.update(txs => [res.transaction, ...txs]);
        this.persistSnapshot();
      })
    );
  }

  reorderPersonalExpenses(orderedIds: string[]): Observable<PersonalExpense[]> {
    return this.http.put<PersonalExpense[]>(`${this.apiUrl}/personal-expenses/reorder`, orderedIds).pipe(
      tap(updated => this.personalExpenses.set(updated))
    );
  }

  reorderCommonExpenses(orderedIds: string[]): Observable<CommonExpense[]> {
    return this.http.put<CommonExpense[]>(`${this.apiUrl}/common-expenses/reorder`, orderedIds).pipe(
      tap(updated => this.commonExpenses.set(updated))
    );
  }

  deleteGroceryTransaction(id: string) {
    return this.http.delete<{ fund: GroceryFund }>(`${this.apiUrl}/grocery-transactions/${id}`).pipe(
      tap(res => {
        this.groceryFund.set(res.fund);
        this.groceryTransactions.update(txs => txs.filter(tx => tx.id !== id));
        this.persistSnapshot();
      })
    );
  }

  addElectricityTransaction(transaction: ElectricityTransaction) {
    return this.http.post<{ fund: ElectricityFund, transaction: ElectricityTransaction }>(`${this.apiUrl}/electricity-transactions`, transaction).pipe(
      tap(res => {
        this.electricityFund.set(res.fund);
        this.electricityTransactions.update(txs => [res.transaction, ...txs]);
        this.persistSnapshot();
      })
    );
  }

  deleteElectricityTransaction(id: string) {
    return this.http.delete<{ fund: ElectricityFund }>(`${this.apiUrl}/electricity-transactions/${id}`).pipe(
      tap(res => {
        this.electricityFund.set(res.fund);
        this.electricityTransactions.update(txs => txs.filter(tx => tx.id !== id));
        this.persistSnapshot();
      })
    );
  }

  addHouseholdTransaction(transaction: HouseholdTransaction) {
    return this.http.post<{ fund: HouseholdFund, transaction: HouseholdTransaction }>(`${this.apiUrl}/household-transactions`, transaction).pipe(
      tap(res => {
        this.householdFund.set(res.fund);
        this.householdTransactions.update(txs => [res.transaction, ...txs]);
        this.persistSnapshot();
      })
    );
  }

  deleteHouseholdTransaction(id: string) {
    return this.http.delete<{ fund: HouseholdFund }>(`${this.apiUrl}/household-transactions/${id}`).pipe(
      tap(res => {
        this.householdFund.set(res.fund);
        this.householdTransactions.update(txs => txs.filter(tx => tx.id !== id));
        this.persistSnapshot();
      })
    );
  }

  // --- NEW: Hydro Bills API ---
  addHydroBill(bill: HydroBill) {
    return this.http.post<HydroBill>(`${this.apiUrl}/hydro-bills`, bill).pipe(
      tap(res => this.hydroBills.update(bills => [res, ...bills]))
    );
  }

  deleteHydroBill(id: string) {
    return this.http.delete(`${this.apiUrl}/hydro-bills/${id}`).pipe(
      tap(() => this.hydroBills.update(bills => bills.filter(b => b.id !== id)))
    );
  }

  // --- Pending Household Transfers ---
  loadPendingTransfers() {
    return this.http.get<PendingTransfer[]>(`${this.apiUrl}/pending-transfers`).pipe(
      tap(res => this.pendingTransfers.set(res))
    );
  }

  createPendingTransfer(request: CreatePendingTransferRequest) {
    return this.http.post<PendingTransfer>(`${this.apiUrl}/pending-transfers`, request).pipe(
      tap(created => this.pendingTransfers.update(list => [created, ...list]))
    );
  }

  markPendingTransferPaid(id: number) {
    return this.http.post<PendingTransfer>(`${this.apiUrl}/pending-transfers/${id}/mark-paid`, {}).pipe(
      tap(updated => this.pendingTransfers.update(list => list.map(t => t.id === updated.id ? updated : t)))
    );
  }

  validatePendingTransfer(id: number) {
    return this.http.post<PendingTransfer>(`${this.apiUrl}/pending-transfers/${id}/validate`, {}).pipe(
      tap(updated => this.pendingTransfers.update(list => list.map(t => t.id === updated.id ? updated : t)))
    );
  }

  rejectPendingTransfer(id: number) {
    return this.http.post<PendingTransfer>(`${this.apiUrl}/pending-transfers/${id}/reject`, {}).pipe(
      tap(updated => this.pendingTransfers.update(list => list.map(t => t.id === updated.id ? updated : t)))
    );
  }

  deletePendingTransfer(id: number) {
    return this.http.delete<void>(`${this.apiUrl}/pending-transfers/${id}`).pipe(
      tap(() => this.pendingTransfers.update(list => list.filter(t => t.id !== id)))
    );
  }
}