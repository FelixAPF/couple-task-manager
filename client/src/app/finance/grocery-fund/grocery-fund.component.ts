import { DecimalInputDirective } from '../../shared/decimal-input.directive';
import {
  Component,
  inject,
  computed,
  OnInit,
  OnDestroy,
  effect,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormsModule,
  ReactiveFormsModule,
  FormBuilder,
  Validators,
} from '@angular/forms';
import { RouterModule } from '@angular/router';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { InputNumberModule } from 'primeng/inputnumber';
import { DatePickerModule } from 'primeng/datepicker';
import { SelectButtonModule } from 'primeng/selectbutton';
import { AvatarModule } from 'primeng/avatar';
import { ChartModule } from 'primeng/chart';
import { ToastModule } from 'primeng/toast';
import { TooltipModule } from 'primeng/tooltip';
import { Subscription } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { FinanceOfflineService } from '../../service/finance-offline.service';
import { FinanceService } from '../../service/finance.service';
import { OfflineStateService } from '../../service/offline-state.service';
import { GroceryTransaction } from '../../model/finance.model';
import { PrivateImagePipe } from '../../shared/pipes/private-image.pipe';

@Component({
  selector: 'app-grocery-fund',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    FormsModule,
    RouterModule,
    ButtonModule,
    CardModule,
    ConfirmDialogModule,
    DialogModule,
    InputTextModule,
    InputNumberModule,
    DecimalInputDirective,
    DatePickerModule,
    SelectButtonModule,
    AvatarModule,
    ChartModule,
    ToastModule,
    TooltipModule,
    PrivateImagePipe,
  ],
  providers: [ConfirmationService, MessageService],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './grocery-fund.component.html',
  styleUrl: './grocery-fund.component.css',
})
export class GroceryFundComponent implements OnInit, OnDestroy {
  public financeService = inject(FinanceService);
  public financeOffline = inject(FinanceOfflineService);
  public offlineState = inject(OfflineStateService);
  private fb = inject(FormBuilder);
  private confirmationService = inject(ConfirmationService);
  private messageService = inject(MessageService);
  private sub = new Subscription();

  showTransactionDialog = false;
  showConfigDialog = false;
  configAnchorDate: Date = new Date();
  configCycleLength: number = 14;

  // Chart & form state
  chartData: any;
  chartOptions: any;
  isSaving = false;
  budgetTarget: number = parseInt(
    localStorage.getItem('groceryBudgetTarget') || '800',
    10
  );

  // Hold-to-delete & delete state
  private readonly holdDurationMs = 650;
  private holdTimer: ReturnType<typeof setInterval> | null = null;
  private holdStartTime = 0;
  holdingTxId = signal<string | null>(null);
  holdProgress = signal<number>(0);
  deletingTxId = signal<string | null>(null);

  transactionTypes = [
    { label: 'Dépense', value: 'SPEND' },
    { label: 'Ajout', value: 'ADD' },
  ];

  transactionForm = this.fb.group({
    transactionType: ['SPEND', Validators.required],
    storeName: ['', Validators.required],
    description: [''],
    amount: [
      null as number | null,
      [Validators.required, Validators.min(0.01)],
    ],
    date: [new Date(), Validators.required],
  });

  enrichedTransactions = computed(() => {
    const txs = this.financeService.groceryTransactions();
    const members = this.financeService.householdMembers();

    return txs.map((tx) => {
      const user = members.find((m) => String(m.userId) === String(tx.userId));
      return {
        ...tx,
        userIconUrl: user?.iconUrl,
        userName: user?.name || 'Membre',
      };
    });
  });

  constructor() {
    effect(() => {
      this.updateChartData();
    });
  }

  ngOnInit(): void {
    this.financeService.loadFinanceData();
    this.sub.add(
      this.financeOffline.syncEvents$.subscribe(({ applied }) => {
        if (applied > 0) {
          this.messageService.add({
            severity: 'success',
            summary: 'Synchronisation terminée',
            detail: `${applied} opération(s) d'épicerie synchronisée(s).`,
          });
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.cancelHoldToDelete();
    this.sub.unsubscribe();
  }

  parseLocalDate(dateString: string | Date | null | undefined): Date {
    if (!dateString) return new Date();
    if (dateString instanceof Date) return dateString;
    const [year, month, day] = dateString.split('T')[0].split('-');
    return new Date(Number(year), Number(month) - 1, Number(day));
  }

  openConfig(): void {
    const currentFund = this.financeService.groceryFund();
    if (currentFund) {
      if (currentFund.cycleAnchorDate) {
        const [year, month, day] = currentFund.cycleAnchorDate.split('-');
        this.configAnchorDate = new Date(
          Number(year),
          Number(month) - 1,
          Number(day)
        );
      } else {
        this.configAnchorDate = new Date();
      }
      this.configCycleLength = currentFund.cycleLengthDays || 14;
    }
    this.showConfigDialog = true;
  }

  saveConfig(): void {
    const offset = this.configAnchorDate.getTimezoneOffset() * 60000;
    const localDateString = new Date(this.configAnchorDate.getTime() - offset)
      .toISOString()
      .split('T')[0];

    const currentFund = this.financeService.groceryFund() || {};
    const updatedFund: any = {
      ...currentFund,
      cycleAnchorDate: localDateString,
      cycleLengthDays: this.configCycleLength,
    };

    this.financeOffline.updateGroceryFundConfig(updatedFund).subscribe({
      next: (res) => {
        this.showConfigDialog = false;
        if (res.mode === 'queued') {
          this.messageService.add({
            severity: 'info',
            summary: 'Enregistré hors ligne',
            detail: 'La configuration du cycle sera synchronisée au retour en ligne.',
          });
        } else {
          this.financeService.loadFinanceData();
          this.messageService.add({
            severity: 'success',
            summary: 'Succès',
            detail: 'Configuration du cycle sauvegardée.',
          });
        }
      },
      error: (err) => {
        console.error('Backend Error:', err);
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de sauvegarder la configuration du cycle.',
        });
      },
    });
  }

  updateBudgetTarget(): void {
    if (this.budgetTarget) {
      localStorage.setItem('groceryBudgetTarget', this.budgetTarget.toString());
      this.updateChartData();
    }
  }

  updateChartData(): void {
    const txs = this.financeService.groceryTransactions();
    const spendingByMonth = new Map<string, number>();

    const sortedTxs = [...txs].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    sortedTxs.forEach((tx) => {
      if (tx.transactionType === 'SPEND') {
        const d = new Date(tx.date);
        const monthYear = d.toLocaleString('fr-CA', {
          month: 'short',
          year: 'numeric',
        });
        const current = spendingByMonth.get(monthYear) || 0;
        spendingByMonth.set(monthYear, current + tx.amount);
      }
    });

    const labels = Array.from(spendingByMonth.keys());
    const data = Array.from(spendingByMonth.values());

    this.chartData = {
      labels: labels,
      datasets: [
        {
          type: 'line',
          label: 'Budget Mensuel',
          data: labels.map(() => this.budgetTarget),
          borderColor: '#f59e0b',
          borderWidth: 2,
          borderDash: [5, 5],
          fill: false,
          pointRadius: 0,
          tension: 0.4,
        },
        {
          type: 'bar',
          label: 'Dépenses',
          data: data,
          backgroundColor: '#10b981',
          borderRadius: 6,
        },
      ],
    };

    this.chartOptions = {
      plugins: {
        legend: { display: false },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: function (value: any) {
              return value + ' $';
            },
          },
        },
      },
    };
  }

  openTransactionDialog(): void {
    this.transactionForm.reset({
      transactionType: 'SPEND',
      storeName: '',
      description: '',
      amount: null,
      date: new Date(),
    });
    this.showTransactionDialog = true;
  }

  saveTransaction(): void {
    if (this.transactionForm.invalid || this.isSaving) return;

    this.isSaving = true;

    const formValue = this.transactionForm.value;
    const currentUser = this.financeService
      .householdMembers()
      .find((m) => m.isCurrentUser);

    const newTx: GroceryTransaction = {
      userId: currentUser?.userId ?? '',
      storeName: formValue.storeName!.trim(),
      description: formValue.description?.trim() || '',
      amount: formValue.amount!,
      transactionType: formValue.transactionType as 'ADD' | 'SPEND',
      date: formValue.date!.toISOString(),
    };

    this.financeOffline
      .addGroceryTransaction(newTx)
      .pipe(finalize(() => (this.isSaving = false)))
      .subscribe({
        next: (res) => {
          this.showTransactionDialog = false;
          if (res.mode === 'queued') {
            this.messageService.add({
              severity: 'info',
              summary: 'Enregistré hors ligne',
              detail: 'Transaction ajoutée localement et mise en file d’attente.',
            });
          } else {
            this.messageService.add({
              severity: 'success',
              summary: 'Transaction enregistrée',
              detail:
                newTx.transactionType === 'ADD'
                  ? `+${newTx.amount.toFixed(2)} $ ajouté au fonds.`
                  : `Dépense de ${newTx.amount.toFixed(2)} $ enregistrée.`,
            });
          }
        },
        error: (err) => {
          console.error('Error saving transaction', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: "Impossible d'enregistrer la transaction.",
          });
        },
      });
  }

  // --- Tap Delete (Confirmation Dialog) & Hold-to-Delete ---

  confirmDeleteTransaction(tx: GroceryTransaction, event?: Event): void {
    event?.stopPropagation();
    this.cancelHoldToDelete();
    if (!tx.id || this.deletingTxId() === tx.id) return;

    this.confirmationService.confirm({
      message: `Supprimer "${tx.storeName}" (${tx.transactionType === 'ADD' ? '+' : '-'}${tx.amount.toFixed(2)} $) ? Le solde du fonds sera ajusté.`,
      header: 'Supprimer la transaction',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => {
        this.executeDelete(tx);
      },
    });
  }

  startHoldToDelete(tx: GroceryTransaction, event: PointerEvent): void {
    if (!tx.id || this.deletingTxId() || event.button > 0) return;

    this.cancelHoldToDelete();
    this.holdingTxId.set(tx.id);
    this.holdStartTime = Date.now();
    this.holdProgress.set(0);

    this.holdTimer = setInterval(() => {
      const elapsed = Date.now() - this.holdStartTime;
      const pct = Math.min(100, Math.round((elapsed / this.holdDurationMs) * 100));
      this.holdProgress.set(pct);

      if (elapsed >= this.holdDurationMs) {
        this.cancelHoldToDelete();
        this.executeDelete(tx);
      }
    }, 25);
  }

  cancelHoldToDelete(): void {
    if (this.holdTimer) {
      clearInterval(this.holdTimer);
      this.holdTimer = null;
    }
    this.holdingTxId.set(null);
    this.holdProgress.set(0);
  }

  private executeDelete(tx: GroceryTransaction): void {
    if (!tx.id || this.deletingTxId() === tx.id) return;

    this.deletingTxId.set(tx.id);
    this.financeOffline
      .deleteGroceryTransaction(tx)
      .pipe(finalize(() => this.deletingTxId.set(null)))
      .subscribe({
        next: (res) => {
          if (res.cancelled) {
            this.messageService.add({
              severity: 'info',
              summary: 'Action annulée',
              detail: 'Transaction en attente retirée de la file hors ligne.',
            });
          } else if (res.mode === 'queued') {
            this.messageService.add({
              severity: 'info',
              summary: 'Suppression en attente',
              detail: 'Solde ajusté localement · synchronisation au retour en ligne.',
            });
          } else {
            this.messageService.add({
              severity: 'success',
              summary: 'Transaction supprimée',
              detail: 'Le solde du fonds a été mis à jour.',
            });
          }
        },
        error: (err) => {
          console.error('Error deleting grocery transaction:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Suppression impossible',
            detail: 'Une erreur est survenue lors de la suppression.',
          });
        },
      });
  }
}
