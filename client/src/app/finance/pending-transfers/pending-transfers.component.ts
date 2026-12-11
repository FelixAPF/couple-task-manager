import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { ConfirmationService, MessageService } from 'primeng/api';
import { finalize } from 'rxjs';
import { SharedModule } from '../../shared.module';
import { FinanceService } from '../../service/finance.service';
import {
  HouseholdMemberFinance,
  PendingTransfer,
  TransferStatus,
} from '../../model/finance.model';

type TransferFilter = 'ACTIVE' | 'PAID' | 'ALL';

export interface NetTransferSummary {
  debtorName: string;
  creditorName: string;
  debtorImageUrl?: string;
  creditorImageUrl?: string;
  netAmount: number;
}

@Component({
  selector: 'app-pending-transfers',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, SharedModule],
  templateUrl: './pending-transfers.component.html',
  styleUrl: './pending-transfers.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService, ConfirmationService],
})
export class PendingTransfersComponent implements OnInit {
  public financeService = inject(FinanceService);
  private messageService = inject(MessageService);
  private confirmationService = inject(ConfirmationService);

  activeFilter = signal<TransferFilter>('ACTIVE');
  actionInProgressId = signal<number | null>(null);
  isCreating = signal(false);
  showCreateDialog = false;

  // Create dialog form state
  selectedFromUserId: number | null = null;
  selectedToUserId: number | null = null;
  newAmount: number | null = null;
  newDescription = '';

  members = computed(() => this.financeService.householdMembers());

  pendingCount = computed(
    () =>
      this.financeService
        .pendingTransfers()
        .filter((t) => t.status === 'PENDING').length
  );

  awaitingValidationCount = computed(
    () =>
      this.financeService
        .pendingTransfers()
        .filter((t) => t.status === 'AWAITING_VALIDATION').length
  );

  myValidationsCount = computed(
    () =>
      this.financeService.pendingTransfers().filter((t) => t.canValidate)
        .length
  );

  paidCount = computed(
    () =>
      this.financeService.pendingTransfers().filter((t) => t.status === 'PAID')
        .length
  );

  unpaidTotalAmount = computed(() =>
    this.financeService
      .pendingTransfers()
      .filter((t) => t.status !== 'PAID')
      .reduce((sum, t) => sum + (t.amount || 0), 0)
  );

  paidTotalAmount = computed(() =>
    this.financeService
      .pendingTransfers()
      .filter((t) => t.status === 'PAID')
      .reduce((sum, t) => sum + (t.amount || 0), 0)
  );

  filteredTransfers = computed(() => {
    const filter = this.activeFilter();
    const list = this.financeService.pendingTransfers();
    if (filter === 'ACTIVE') {
      return list.filter((t) => t.status !== 'PAID');
    }
    if (filter === 'PAID') {
      return list.filter((t) => t.status === 'PAID');
    }
    return list;
  });

  netSummaries = computed<NetTransferSummary[]>(() => {
    const active = this.financeService
      .pendingTransfers()
      .filter((t) => t.status !== 'PAID');

    const pairMap = new Map<
      string,
      {
        userAId: number;
        userAName: string;
        userAImg?: string;
        userBId: number;
        userBName: string;
        userBImg?: string;
        balanceA: number; // positive => B owes A
      }
    >();

    for (const t of active) {
      if (!t.fromUserId || !t.toUserId) continue;
      const minId = Math.min(t.fromUserId, t.toUserId);
      const maxId = Math.max(t.fromUserId, t.toUserId);
      const key = `${minId}-${maxId}`;

      if (!pairMap.has(key)) {
        const isFromMin = t.fromUserId === minId;
        pairMap.set(key, {
          userAId: minId,
          userAName: isFromMin ? t.fromUserName : t.toUserName,
          userAImg: isFromMin ? t.fromUserImageUrl : t.toUserImageUrl,
          userBId: maxId,
          userBName: isFromMin ? t.toUserName : t.fromUserName,
          userBImg: isFromMin ? t.toUserImageUrl : t.fromUserImageUrl,
          balanceA: 0,
        });
      }

      const entry = pairMap.get(key)!;
      if (t.fromUserId === entry.userAId) {
        entry.balanceA += t.amount || 0;
      } else {
        entry.balanceA -= t.amount || 0;
      }
    }

    const summaries: NetTransferSummary[] = [];
    for (const entry of pairMap.values()) {
      const rounded = Math.round(entry.balanceA * 100) / 100;
      if (Math.abs(rounded) < 0.01) continue;
      if (rounded > 0) {
        summaries.push({
          creditorName: entry.userAName,
          creditorImageUrl: entry.userAImg,
          debtorName: entry.userBName,
          debtorImageUrl: entry.userBImg,
          netAmount: rounded,
        });
      } else {
        summaries.push({
          creditorName: entry.userBName,
          creditorImageUrl: entry.userBImg,
          debtorName: entry.userAName,
          debtorImageUrl: entry.userAImg,
          netAmount: Math.abs(rounded),
        });
      }
    }
    return summaries;
  });

  selectedFromMember = computed(() =>
    this.members().find((m) => Number(m.userId) === this.selectedFromUserId)
  );

  selectedToMember = computed(() =>
    this.members().find((m) => Number(m.userId) === this.selectedToUserId)
  );

  ngOnInit(): void {
    this.financeService.loadFinanceData();
    this.financeService.loadPendingTransfers().subscribe();
  }

  openCreateDialog(): void {
    const members = this.members();
    const current = members.find((m) => m.isCurrentUser) || members[0];
    const other = members.find(
      (m) => current && m.userId !== current.userId
    );

    this.selectedFromUserId = current ? Number(current.userId) : null;
    this.selectedToUserId = other ? Number(other.userId) : null;
    this.newAmount = null;
    this.newDescription = '';
    this.showCreateDialog = true;
  }

  selectFromMember(member: HouseholdMemberFinance): void {
    const id = Number(member.userId);
    if (id === this.selectedToUserId) {
      // Swap automatically if clicking the current borrower
      this.selectedToUserId = this.selectedFromUserId;
    }
    this.selectedFromUserId = id;
  }

  selectToMember(member: HouseholdMemberFinance): void {
    const id = Number(member.userId);
    if (id === this.selectedFromUserId) {
      // Swap automatically if clicking the current lender
      this.selectedFromUserId = this.selectedToUserId;
    }
    this.selectedToUserId = id;
  }

  swapUsers(): void {
    const tmp = this.selectedFromUserId;
    this.selectedFromUserId = this.selectedToUserId;
    this.selectedToUserId = tmp;
  }

  canSubmitCreate(): boolean {
    return (
      this.selectedFromUserId !== null &&
      this.selectedToUserId !== null &&
      this.selectedFromUserId !== this.selectedToUserId &&
      this.newAmount !== null &&
      this.newAmount > 0
    );
  }

  submitCreate(): void {
    if (!this.canSubmitCreate()) return;

    this.isCreating.set(true);
    this.financeService
      .createPendingTransfer({
        fromUserId: this.selectedFromUserId!,
        toUserId: this.selectedToUserId!,
        amount: this.newAmount!,
        description: this.newDescription.trim() || undefined,
      })
      .pipe(finalize(() => this.isCreating.set(false)))
      .subscribe({
        next: () => {
          this.showCreateDialog = false;
          this.messageService.add({
            severity: 'success',
            summary: 'Transfert créé',
            detail: 'Le transfert en attente a été enregistré.',
          });
        },
        error: (err) => {
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message ||
              'Impossible de créer le transfert en attente.',
          });
        },
      });
  }

  markAsPaid(transfer: PendingTransfer): void {
    this.actionInProgressId.set(transfer.id);
    this.financeService
      .markPendingTransferPaid(transfer.id)
      .pipe(finalize(() => this.actionInProgressId.set(null)))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'info',
            summary: 'En attente de validation',
            detail:
              'Marqué comme payé ! Une notification a été envoyée pour validation.',
          });
        },
        error: (err) => {
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message ||
              'Impossible de marquer ce transfert comme payé.',
          });
        },
      });
  }

  validateTransfer(transfer: PendingTransfer): void {
    this.actionInProgressId.set(transfer.id);
    this.financeService
      .validatePendingTransfer(transfer.id)
      .pipe(finalize(() => this.actionInProgressId.set(null)))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Validé',
            detail: 'Le paiement a été validé et confirmé.',
          });
        },
        error: (err) => {
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message || 'Impossible de valider ce transfert.',
          });
        },
      });
  }

  rejectTransfer(transfer: PendingTransfer): void {
    this.actionInProgressId.set(transfer.id);
    this.financeService
      .rejectPendingTransfer(transfer.id)
      .pipe(finalize(() => this.actionInProgressId.set(null)))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'warn',
            summary: 'Refusé',
            detail:
              'Le transfert est revenu au statut Non payé et une notification a été envoyée.',
          });
        },
        error: (err) => {
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message || 'Impossible de refuser cette validation.',
          });
        },
      });
  }

  confirmDelete(transfer: PendingTransfer): void {
    this.confirmationService.confirm({
      header: 'Supprimer le transfert',
      message: `Voulez-vous vraiment supprimer ce transfert de ${transfer.amount.toFixed(
        2
      )} $ ?`,
      icon: 'pi pi-trash',
      acceptLabel: 'Supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger',
      rejectButtonStyleClass: 'p-button-secondary p-button-text',
      accept: () => {
        this.actionInProgressId.set(transfer.id);
        this.financeService
          .deletePendingTransfer(transfer.id)
          .pipe(finalize(() => this.actionInProgressId.set(null)))
          .subscribe({
            next: () => {
              this.messageService.add({
                severity: 'success',
                summary: 'Supprimé',
                detail: 'Le transfert a été supprimé.',
              });
            },
          });
      },
    });
  }

  getStatusLabel(status: TransferStatus): string {
    switch (status) {
      case 'PENDING':
        return 'Non payé';
      case 'AWAITING_VALIDATION':
        return 'En attente de validation';
      case 'PAID':
        return 'Payé et validé';
    }
  }

  getOtherPartyName(transfer: PendingTransfer): string {
    if (transfer.markedPaidById === transfer.fromUserId) {
      return transfer.toUserName;
    }
    return transfer.fromUserName;
  }

  getMemberById(id: number | null): HouseholdMemberFinance | undefined {
    if (id === null) return undefined;
    return this.members().find((m) => Number(m.userId) === id);
  }
}
