import { DecimalInputDirective } from '../../shared/decimal-input.directive';
import {
  Component,
  inject,
  signal,
  computed,
  OnInit,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { InputNumberModule } from 'primeng/inputnumber';
import { RadioButtonModule } from 'primeng/radiobutton';
import { AvatarModule } from 'primeng/avatar';
import { SelectModule } from 'primeng/select';
import { TooltipModule } from 'primeng/tooltip';
import { DialogModule } from 'primeng/dialog';
import { ToastModule } from 'primeng/toast';
import { MessageService } from 'primeng/api';
import { TranslateModule } from '@ngx-translate/core';
import {
  CdkDragDrop,
  DragDropModule,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { FinanceService } from '../../service/finance.service';
import {
  CommonExpense,
  CommonExpensePreset,
  HouseholdMemberFinance,
} from '../../model/finance.model';

@Component({
  selector: 'app-household-expenses',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    ButtonModule,
    InputTextModule,
    InputNumberModule,
    DecimalInputDirective,
    RadioButtonModule,
    AvatarModule,
    SelectModule,
    TooltipModule,
    DialogModule,
    ToastModule,
    TranslateModule,
    DragDropModule,
  ],
  providers: [MessageService],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './household-expenses.component.html',
})
export class HouseholdExpensesComponent implements OnInit {
  public financeService = inject(FinanceService);
  private messageService = inject(MessageService);

  searchTerm = signal<string>('');
  selectedFundFilter = signal<string>('ALL');
  expandedExpenseId = signal<string | null>(null);
  showRatiosEditor = signal<boolean>(true);
  applyingPresetId = signal<string | null>(null);
  isSavingPreset = signal<boolean>(false);

  // Fun Celebration Banner when switching presets
  appliedBanner = signal<{ emoji: string; name: string; count: number; deltaMonthly: number } | null>(null);

  // Preset Create/Edit Dialog state
  showPresetDialog = false;
  editingPresetId: string | null = null;
  presetFormName = '';
  presetFormEmoji = '🏡';
  presetFormColor = '#10b981';
  presetFormDescription = '';

  funEmojis = ['🏡', '❄️', '☀️', '🏖️', '⚡', '🎄', '🔥', '🌱', '🎉', '🛠️', '💼', '🎯'];

  quickPalette = [
    '#10b981',
    '#6366f1',
    '#3b82f6',
    '#f59e0b',
    '#8b5cf6',
    '#ec4899',
    '#14b8a6',
    '#f43f5e',
  ];

  fundOptions = [
    { label: 'Aucun (Défaut)', value: 'NONE' },
    { label: "Fonds d'épicerie", value: 'GROCERY' },
    { label: 'Fonds Commun (Ménage)', value: 'HOUSEHOLD' },
    { label: 'Fonds Électricité', value: 'ELECTRICITY' },
  ];

  fundFilters = ['ALL', 'NONE', 'GROCERY', 'HOUSEHOLD', 'ELECTRICITY'];

  get members() {
    return this.financeService.householdMembers();
  }

  ratioTotal = computed(() => {
    return (
      Math.round(
        this.financeService
          .householdMembers()
          .reduce((sum, m) => sum + (m.proratedPercentage || 0), 0) * 10
      ) / 10
    );
  });

  myPercentage = computed(() => {
    const members = this.financeService.householdMembers();
    const me = members.find((m) => m.isCurrentUser) || members[0];
    return me ? me.proratedPercentage : 50;
  });

  isFilterActive = computed(
    () => this.searchTerm().trim().length > 0 || this.selectedFundFilter() !== 'ALL'
  );

  filteredExpenses = computed(() => {
    const term = this.searchTerm().toLowerCase().trim();
    const fund = this.selectedFundFilter();
    const list = this.financeService.commonExpenses();

    return list.filter((exp) => {
      const matchSearch =
        !term || (exp.name && exp.name.toLowerCase().includes(term));
      const matchFund = fund === 'ALL' || (exp.targetFund || 'NONE') === fund;
      return matchSearch && matchFund;
    });
  });

  totalHouseholdMonthly = computed(() => {
    return this.financeService
      .commonExpenses()
      .reduce((sum, exp) => sum + (exp.amount || 0), 0);
  });

  yourShareMonthly = computed(() => {
    const pct = this.myPercentage();
    return this.financeService.commonExpenses().reduce((sum, exp) => {
      return sum + this.getYourMonthlyShare(exp, pct);
    }, 0);
  });

  yourSharePerPaycheck = computed(() => {
    const config = this.financeService.paycheckConfig();
    const monthly = this.yourShareMonthly();
    if (!config) return monthly / 2;
    if (config.cycle === '14_DAYS' || config.cycle === 'TWICE_MONTHLY') {
      return (monthly * 12) / 24;
    }
    return monthly;
  });

  fundBreakdownPills = computed(() => {
    const pct = this.myPercentage();
    const config = this.financeService.paycheckConfig();
    const divisor = !config || config.cycle === '14_DAYS' || config.cycle === 'TWICE_MONTHLY' ? 2 : 1;
    const map = new Map<string, { label: string; perPaycheck: number }>();

    for (const exp of this.financeService.commonExpenses()) {
      const key = exp.targetFund || 'NONE';
      const mySharePaycheck = this.getYourMonthlyShare(exp, pct) / divisor;
      const cur = map.get(key) || { label: this.getFundLabel(key), perPaycheck: 0 };
      cur.perPaycheck += mySharePaycheck;
      map.set(key, cur);
    }

    return Array.from(map.values())
      .filter((f) => f.perPaycheck > 0)
      .sort((a, b) => b.perPaycheck - a.perPaycheck);
  });

  activePreset = computed(
    () => this.financeService.commonExpensePresets().find((p) => p.isActive) || null
  );

  hasUnsavedPresetChanges = computed(() => {
    const active = this.activePreset();
    if (!active) return false;
    const current = this.financeService.commonExpenses();
    if (current.length !== (active.items?.length || 0)) return true;
    return Math.abs(this.totalHouseholdMonthly() - (active.totalMonthly || 0)) > 0.01;
  });

  ngOnInit(): void {
    if (
      this.financeService.commonExpenses().length === 0 ||
      this.financeService.commonExpensePresets().length === 0 ||
      this.financeService.householdMembers().length === 0
    ) {
      this.financeService.loadFinanceData();
    }
  }

  getYourMonthlyShare(expense: CommonExpense, pct = this.myPercentage()): number {
    if (expense.splitType === 'EQUAL') {
      return (expense.amount || 0) / 2;
    }
    return (expense.amount || 0) * (pct / 100);
  }

  getFundLabel(fund?: string): string {
    switch (fund) {
      case 'GROCERY':
        return 'Épicerie';
      case 'HOUSEHOLD':
        return 'Fonds Ménage';
      case 'ELECTRICITY':
        return 'Électricité';
      default:
        return 'Direct';
    }
  }

  getFundFilterLabel(fund: string): string {
    if (fund === 'ALL') return 'Tous';
    if (fund === 'NONE') return 'Direct';
    return this.getFundLabel(fund);
  }

  getWeight(expense: CommonExpense): number {
    const total = this.totalHouseholdMonthly();
    if (total <= 0) return 0;
    return Math.round(((expense.amount || 0) / total) * 100);
  }

  toggleExpand(id: string) {
    this.expandedExpenseId.update((cur) => (cur === id ? null : id));
  }

  // --- Preset Actions ---

  openCreatePresetDialog() {
    this.editingPresetId = null;
    this.presetFormName = '';
    this.presetFormEmoji = '🏡';
    this.presetFormColor = '#10b981';
    this.presetFormDescription = '';
    this.showPresetDialog = true;
  }

  openEditPresetDialog(preset: CommonExpensePreset, event?: Event) {
    if (event) event.stopPropagation();
    this.editingPresetId = preset.id;
    this.presetFormName = preset.name;
    this.presetFormEmoji = preset.emoji || '🏡';
    this.presetFormColor = preset.color || '#10b981';
    this.presetFormDescription = preset.description || '';
    this.showPresetDialog = true;
  }

  savePresetDialog() {
    const trimmedName = this.presetFormName.trim();
    if (!trimmedName) return;

    this.isSavingPreset.set(true);
    const payload = {
      name: trimmedName,
      emoji: this.presetFormEmoji,
      color: this.presetFormColor,
      description: this.presetFormDescription.trim() || undefined,
    };

    if (this.editingPresetId) {
      this.financeService
        .updateCommonExpensePreset(this.editingPresetId, payload)
        .subscribe({
          next: (updated) => {
            this.isSavingPreset.set(false);
            this.showPresetDialog = false;
            this.messageService.add({
              severity: 'success',
              summary: 'Preset mis à jour',
              detail: `${updated.emoji} ${updated.name}`,
              life: 2500,
            });
          },
          error: () => this.isSavingPreset.set(false),
        });
    } else {
      this.financeService.createCommonExpensePreset(payload).subscribe({
        next: (created) => {
          this.isSavingPreset.set(false);
          this.showPresetDialog = false;
          this.messageService.add({
            severity: 'success',
            summary: 'Preset du foyer sauvegardé !',
            detail: `${created.emoji} « ${created.name} » (${created.itemCount} factures)`,
            life: 3000,
          });
        },
        error: () => this.isSavingPreset.set(false),
      });
    }
  }

  syncActivePresetWithCurrent() {
    const active = this.activePreset();
    if (!active) return;
    this.isSavingPreset.set(true);
    this.financeService
      .updateCommonExpensePreset(active.id, {
        name: active.name,
        emoji: active.emoji,
        color: active.color,
        description: active.description,
        overwriteWithCurrent: true,
      })
      .subscribe({
        next: (updated) => {
          this.isSavingPreset.set(false);
          this.messageService.add({
            severity: 'success',
            summary: 'Preset actualisé',
            detail: `${updated.emoji} « ${updated.name} » reflète maintenant vos ${updated.itemCount} dépenses communes.`,
            life: 3000,
          });
        },
        error: () => this.isSavingPreset.set(false),
      });
  }

  applyPreset(preset: CommonExpensePreset) {
    if (this.applyingPresetId()) return;
    const previousMonthly = this.totalHouseholdMonthly();
    this.applyingPresetId.set(preset.id);

    this.financeService.applyCommonExpensePreset(preset.id).subscribe({
      next: (res) => {
        this.applyingPresetId.set(null);
        this.expandedExpenseId.set(null);
        const newMonthly = this.totalHouseholdMonthly();
        const deltaMonthly = Math.round((newMonthly - previousMonthly) * 100) / 100;

        this.appliedBanner.set({
          emoji: preset.emoji || '🏡',
          name: preset.name,
          count: res.expenses.length,
          deltaMonthly,
        });
        setTimeout(() => this.appliedBanner.set(null), 5000);
      },
      error: () => {
        this.applyingPresetId.set(null);
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: "Impossible d'appliquer ce preset du foyer pour le moment.",
        });
      },
    });
  }

  deletePresetFromDialog() {
    if (!this.editingPresetId) return;
    const id = this.editingPresetId;
    this.financeService.deleteCommonExpensePreset(id).subscribe({
      next: () => {
        this.showPresetDialog = false;
        this.messageService.add({
          severity: 'info',
          summary: 'Preset supprimé',
          life: 2500,
        });
      },
    });
  }

  getPresetDeltaFromCurrent(preset: CommonExpensePreset): number {
    return (
      Math.round(((preset.totalMonthly || 0) - this.totalHouseholdMonthly()) * 100) / 100
    );
  }

  // --- Common Expense CRUD ---

  addExpense() {
    const newExp: CommonExpense = {
      id: '',
      name: 'Nouvelle dépense',
      amount: 0,
      splitType: 'EQUAL',
      targetFund: 'NONE',
      color:
        this.quickPalette[Math.floor(Math.random() * this.quickPalette.length)],
      orderIndex: this.financeService.commonExpenses().length,
    };
    this.financeService.addCommonExpense(newExp).subscribe((created) => {
      if (created?.id) {
        this.expandedExpenseId.set(created.id);
      }
    });
  }

  saveExpense(expense: CommonExpense) {
    if (expense.id) {
      this.financeService.updateCommonExpense(expense).subscribe();
    }
  }

  setColor(expense: CommonExpense, color: string) {
    expense.color = color;
    this.saveExpense(expense);
  }

  removeExpense(id: string, event?: Event) {
    if (event) event.stopPropagation();
    if (id) {
      if (this.expandedExpenseId() === id) {
        this.expandedExpenseId.set(null);
      }
      this.financeService.deleteCommonExpense(id).subscribe();
    }
  }

  updateMemberRatio(member: HouseholdMemberFinance) {
    this.financeService
      .updateMemberRatio(member.userId, member.proratedPercentage)
      .subscribe();
  }

  moveUp(expenseId: string, event?: Event) {
    if (event) event.stopPropagation();
    const currentList = [...this.financeService.commonExpenses()];
    const index = currentList.findIndex((e) => e.id === expenseId);
    if (index <= 0) return;
    [currentList[index], currentList[index - 1]] = [
      currentList[index - 1],
      currentList[index],
    ];
    this.persistOrder(currentList.map((e) => e.id));
  }

  moveDown(expenseId: string, event?: Event) {
    if (event) event.stopPropagation();
    const currentList = [...this.financeService.commonExpenses()];
    const index = currentList.findIndex((e) => e.id === expenseId);
    if (index < 0 || index >= currentList.length - 1) return;
    [currentList[index], currentList[index + 1]] = [
      currentList[index + 1],
      currentList[index],
    ];
    this.persistOrder(currentList.map((e) => e.id));
  }

  onDrop(event: CdkDragDrop<CommonExpense[]>) {
    if (this.isFilterActive()) return;
    const currentList = [...this.financeService.commonExpenses()];
    moveItemInArray(currentList, event.previousIndex, event.currentIndex);
    this.persistOrder(currentList.map((e) => e.id));
  }

  private persistOrder(orderedIds: string[]) {
    const map = new Map(
      this.financeService.commonExpenses().map((e) => [e.id, e])
    );
    const reordered = orderedIds.map((id) => map.get(id)!).filter(Boolean);
    this.financeService.commonExpenses.set(reordered);
    this.financeService.reorderCommonExpenses(orderedIds).subscribe();
  }

  trackById(index: number, item: CommonExpense): string {
    return item.id;
  }
}
