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
import { SelectModule } from 'primeng/select';
import { CheckboxModule } from 'primeng/checkbox';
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
  PersonalExpense,
  PersonalExpensePreset,
} from '../../model/finance.model';

@Component({
  selector: 'app-personal-expenses',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    ButtonModule,
    InputTextModule,
    InputNumberModule,
    DecimalInputDirective,
    SelectModule,
    CheckboxModule,
    TooltipModule,
    DialogModule,
    ToastModule,
    TranslateModule,
    DragDropModule,
  ],
  providers: [MessageService],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './personal-expenses.component.html',
})
export class PersonalExpensesComponent implements OnInit {
  public financeService = inject(FinanceService);
  private messageService = inject(MessageService);

  searchTerm = signal<string>('');
  selectedFrequency = signal<string>('ALL');
  expandedExpenseId = signal<string | null>(null);
  applyingPresetId = signal<string | null>(null);
  isSavingPreset = signal<boolean>(false);

  // Fun Celebration Banner state when switching presets
  appliedBanner = signal<{ emoji: string; name: string; count: number; deltaMonthly: number } | null>(null);

  // Preset Create/Edit Dialog state
  showPresetDialog = false;
  editingPresetId: string | null = null;
  presetFormName = '';
  presetFormEmoji = '🚀';
  presetFormColor = '#6366f1';
  presetFormDescription = '';
  presetFormSkipHousehold = false;

  funEmojis = ['💼', '🚀', '❄️', '🏖️', '🔥', '💎', '🏡', '🎉', '🐷', '⚡', '🌱', '🎯'];

  quickPalette = [
    '#6366f1',
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#ec4899',
    '#8b5cf6',
    '#06b6d4',
    '#f97316',
  ];

  frequencies = [
    { label: 'Deux fois par mois', value: 'Deux fois par mois' },
    { label: 'Mensuel', value: 'Mensuel' },
    { label: 'Aux 2 semaines', value: 'Aux 2 semaines' },
    { label: 'Hebdomadaire', value: 'Hebdomadaire' },
    { label: 'Annuel', value: 'Annuel' },
  ];

  isFilterActive = computed(
    () => this.searchTerm().trim().length > 0 || this.selectedFrequency() !== 'ALL'
  );

  filteredExpenses = computed(() => {
    const term = this.searchTerm().toLowerCase().trim();
    const freq = this.selectedFrequency();
    const list = this.financeService.personalExpenses();

    return list.filter((exp) => {
      const matchSearch =
        !term || (exp.name && exp.name.toLowerCase().includes(term));
      const matchFreq = freq === 'ALL' || exp.frequency === freq;
      return matchSearch && matchFreq;
    });
  });

  totalMonthly = computed(() => {
    return this.financeService.personalExpenses().reduce((sum, exp) => {
      return sum + this.normalizeToMonthly(exp.amount || 0, exp.frequency);
    }, 0);
  });

  totalPerPaycheck = computed(() => {
    const config = this.financeService.paycheckConfig();
    return this.financeService.personalExpenses().reduce((sum, exp) => {
      return (
        sum +
        this.calculatePaycheckAmount(
          exp.amount || 0,
          exp.frequency,
          config?.cycle
        )
      );
    }, 0);
  });

  paycheckNetAmount = computed(() => this.financeService.paycheckConfig()?.amount || 0);

  householdSharePerPaycheck = computed(() => {
    if (this.activePreset()?.skipHouseholdContribution) return 0;
    const members = this.financeService.householdMembers();
    const me = members.find((m) => m.isCurrentUser) || members[0];
    const myPercentage = me ? me.proratedPercentage : 50;
    const monthly = this.financeService.commonExpenses().reduce((sum, exp) => {
      if (exp.splitType === 'EQUAL') return sum + (exp.amount || 0) / 2;
      return sum + (exp.amount || 0) * (myPercentage / 100);
    }, 0);
    return monthly / 2;
  });

  remainingPaycheck = computed(() => {
    const net = this.paycheckNetAmount();
    if (!net) return null;
    return (
      Math.round(
        (net - this.householdSharePerPaycheck() - this.totalPerPaycheck()) * 100
      ) / 100
    );
  });

  bankBreakdownPills = computed(() => {
    const config = this.financeService.paycheckConfig();
    const banks = this.financeService.bankAccounts();
    const map = new Map<string, { name: string; perPaycheck: number }>();

    for (const exp of this.financeService.personalExpenses()) {
      const amt = this.calculatePaycheckAmount(
        exp.amount || 0,
        exp.frequency,
        config?.cycle
      );
      if (exp.targetBankAccountId === 'JOINT_ACCOUNT') {
        const cur = map.get('JOINT_ACCOUNT') || { name: 'Conjoint', perPaycheck: 0 };
        cur.perPaycheck += amt;
        map.set('JOINT_ACCOUNT', cur);
      } else {
        const bank = banks.find((b) => b.id === exp.targetBankAccountId);
        const bankKey = bank ? bank.id : exp.targetBankAccountId || 'UNKNOWN';
        const bankName = bank ? bank.name : 'Banque';
        const cur = map.get(bankKey) || { name: bankName, perPaycheck: 0 };
        cur.perPaycheck += amt;
        map.set(bankKey, cur);
      }
    }

    return Array.from(map.values())
      .filter((b) => b.perPaycheck > 0)
      .sort((a, b) => b.perPaycheck - a.perPaycheck);
  });

  activePreset = computed(() =>
    this.financeService.personalExpensePresets().find((p) => p.isActive) || null
  );

  hasUnsavedPresetChanges = computed(() => {
    const active = this.activePreset();
    if (!active) return false;
    const current = this.financeService.personalExpenses();
    if (current.length !== (active.items?.length || 0)) return true;
    const diff = Math.abs(this.totalMonthly() - (active.totalMonthly || 0));
    return diff > 0.01;
  });

  ngOnInit(): void {
    if (
      this.financeService.personalExpenses().length === 0 ||
      this.financeService.personalExpensePresets().length === 0 ||
      this.financeService.bankAccounts().length === 0
    ) {
      this.financeService.loadFinanceData();
    }
  }

  get bankOptions() {
    const options = this.financeService
      .bankAccounts()
      .map((b) => ({ label: b.name, value: b.id }));
    return [{ label: 'Compte Conjoint', value: 'JOINT_ACCOUNT' }, ...options];
  }

  getSubAccountOptions(bankId: string) {
    if (bankId === 'JOINT_ACCOUNT') {
      return [{ label: 'Transfert Direct', value: 'JOINT_ACCOUNT_SUB' }];
    }
    const bank = this.financeService
      .bankAccounts()
      .find((b) => b.id === bankId);
    return bank
      ? bank.subAccounts.map((s) => ({ label: s.name, value: s.id }))
      : [];
  }

  getBankLabel(bankId: string): string {
    if (bankId === 'JOINT_ACCOUNT') return 'Compte Conjoint';
    return (
      this.financeService.bankAccounts().find((b) => b.id === bankId)?.name ||
      'Banque non définie'
    );
  }

  getSubAccountLabel(bankId: string, subId: string): string {
    if (bankId === 'JOINT_ACCOUNT') return 'Transfert Direct';
    const bank = this.financeService.bankAccounts().find((b) => b.id === bankId);
    return (
      bank?.subAccounts.find((s) => s.id === subId)?.name || 'Sous-compte'
    );
  }

  toggleExpand(id: string) {
    this.expandedExpenseId.update((cur) => (cur === id ? null : id));
  }

  // --- Preset Actions ---

  openCreatePresetDialog() {
    this.editingPresetId = null;
    this.presetFormName = '';
    this.presetFormEmoji = '🚀';
    this.presetFormColor = '#6366f1';
    this.presetFormDescription = '';
    this.presetFormSkipHousehold = false;
    this.showPresetDialog = true;
  }

  openEditPresetDialog(preset: PersonalExpensePreset, event?: Event) {
    if (event) event.stopPropagation();
    this.editingPresetId = preset.id;
    this.presetFormName = preset.name;
    this.presetFormEmoji = preset.emoji || '✨';
    this.presetFormColor = preset.color || '#6366f1';
    this.presetFormDescription = preset.description || '';
    this.presetFormSkipHousehold = !!preset.skipHouseholdContribution;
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
      skipHouseholdContribution: this.presetFormSkipHousehold,
    };

    if (this.editingPresetId) {
      this.financeService
        .updatePersonalExpensePreset(this.editingPresetId, payload)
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
      this.financeService.createPersonalExpensePreset(payload).subscribe({
        next: (created) => {
          this.isSavingPreset.set(false);
          this.showPresetDialog = false;
          this.messageService.add({
            severity: 'success',
            summary: 'Preset sauvegardé !',
            detail: `${created.emoji} « ${created.name} » (${created.itemCount} dépenses)`,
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
      .updatePersonalExpensePreset(active.id, {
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
            detail: `${updated.emoji} « ${updated.name} » reflète maintenant vos ${updated.itemCount} dépenses actuelles.`,
            life: 3000,
          });
        },
        error: () => this.isSavingPreset.set(false),
      });
  }

  applyPreset(preset: PersonalExpensePreset) {
    if (this.applyingPresetId()) return;
    const previousMonthly = this.totalMonthly();
    this.applyingPresetId.set(preset.id);

    this.financeService.applyPersonalExpensePreset(preset.id).subscribe({
      next: (res) => {
        this.applyingPresetId.set(null);
        this.expandedExpenseId.set(null);
        const newMonthly = this.totalMonthly();
        const deltaMonthly = Math.round((newMonthly - previousMonthly) * 100) / 100;

        this.appliedBanner.set({
          emoji: preset.emoji || '✨',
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
          detail: "Impossible d'appliquer ce preset pour le moment.",
        });
      },
    });
  }

  deletePresetFromDialog() {
    if (!this.editingPresetId) return;
    const id = this.editingPresetId;
    this.financeService.deletePersonalExpensePreset(id).subscribe({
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

  getPresetDeltaFromCurrent(preset: PersonalExpensePreset): number {
    return Math.round(((preset.totalMonthly || 0) - this.totalMonthly()) * 100) / 100;
  }

  // --- Calculations ---

  normalizeToMonthly(amount: number, frequency: string): number {
    const f = (frequency || '').toLowerCase().trim();
    if (f.includes('hebdo') || (f.includes('week') && !f.includes('2') && !f.includes('bi')))
      return (amount || 0) * 4;
    if (f.includes('2 semaines') || f.includes('deux fois') || f.includes('twice') || f.includes('bi'))
      return (amount || 0) * 2;
    if (f.includes('annuel') || f.includes('year')) return (amount || 0) / 12;
    return amount || 0;
  }

  calculatePaycheckAmount(amount: number, frequency: string, cycle?: string): number {
    const configCycle =
      cycle || this.financeService.paycheckConfig()?.cycle || '14_DAYS';
    let multiplier = 1;
    const freq = (frequency || '').toLowerCase().trim();

    if (configCycle === '14_DAYS' || configCycle === 'TWICE_MONTHLY') {
      if (freq.includes('hebdo') || (freq.includes('week') && !freq.includes('2') && !freq.includes('bi'))) {
        multiplier = 2;
      } else if (freq.includes('2 semaines') || freq.includes('bi-week') || freq.includes('biweek')) {
        multiplier = 1;
      } else if (freq.includes('annuel') || freq.includes('year')) {
        multiplier = 1 / 24;
      } else {
        multiplier = 1 / 2;
      }
    } else if (configCycle === 'MONTHLY') {
      if (freq.includes('hebdo') || (freq.includes('week') && !freq.includes('2') && !freq.includes('bi'))) {
        multiplier = 4;
      } else if (freq.includes('2 semaines') || freq.includes('bi-week') || freq.includes('biweek')) {
        multiplier = 2;
      } else if (freq.includes('annuel') || freq.includes('year')) {
        multiplier = 1 / 12;
      } else {
        multiplier = 1;
      }
    }

    return (amount || 0) * multiplier;
  }

  getWeight(expense: PersonalExpense): number {
    const total = this.totalMonthly();
    if (total <= 0) return 0;
    const monthlyAmount = this.normalizeToMonthly(
      expense.amount || 0,
      expense.frequency
    );
    return Math.round((monthlyAmount / total) * 100);
  }

  // --- Expense CRUD ---

  addExpense() {
    const newExp: PersonalExpense = {
      id: '',
      name: 'Nouvelle dépense',
      amount: 0,
      frequency: 'Mensuel',
      targetBankAccountId: 'JOINT_ACCOUNT',
      targetSubAccountId: 'JOINT_ACCOUNT_SUB',
      isGrocery: false,
      color:
        this.quickPalette[Math.floor(Math.random() * this.quickPalette.length)],
      orderIndex: this.financeService.personalExpenses().length,
    };
    this.financeService.addPersonalExpense(newExp).subscribe((created) => {
      if (created?.id) {
        this.expandedExpenseId.set(created.id);
      }
    });
  }

  saveExpense(expense: PersonalExpense) {
    if (expense.id) {
      this.financeService.updatePersonalExpense(expense).subscribe();
    }
  }

  setColor(expense: PersonalExpense, color: string) {
    expense.color = color;
    this.saveExpense(expense);
  }

  onBankChange(expense: PersonalExpense) {
    if (expense.targetBankAccountId === 'JOINT_ACCOUNT') {
      expense.targetSubAccountId = 'JOINT_ACCOUNT_SUB';
    } else {
      const subOptions = this.getSubAccountOptions(expense.targetBankAccountId);
      expense.targetSubAccountId =
        subOptions.length > 0 ? subOptions[0].value : '';
    }
    this.saveExpense(expense);
  }

  removeExpense(id: string, event?: Event) {
    if (event) event.stopPropagation();
    if (id) {
      if (this.expandedExpenseId() === id) {
        this.expandedExpenseId.set(null);
      }
      this.financeService.deletePersonalExpense(id).subscribe();
    }
  }

  moveUp(expenseId: string, event?: Event) {
    if (event) event.stopPropagation();
    const currentList = [...this.financeService.personalExpenses()];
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
    const currentList = [...this.financeService.personalExpenses()];
    const index = currentList.findIndex((e) => e.id === expenseId);
    if (index < 0 || index >= currentList.length - 1) return;
    [currentList[index], currentList[index + 1]] = [
      currentList[index + 1],
      currentList[index],
    ];
    this.persistOrder(currentList.map((e) => e.id));
  }

  onDrop(event: CdkDragDrop<PersonalExpense[]>) {
    if (this.isFilterActive()) return;
    const currentList = [...this.financeService.personalExpenses()];
    moveItemInArray(currentList, event.previousIndex, event.currentIndex);
    this.persistOrder(currentList.map((e) => e.id));
  }

  private persistOrder(orderedIds: string[]) {
    const map = new Map(
      this.financeService.personalExpenses().map((e) => [e.id, e])
    );
    const reordered = orderedIds.map((id) => map.get(id)!).filter(Boolean);
    this.financeService.personalExpenses.set(reordered);
    this.financeService.reorderPersonalExpenses(orderedIds).subscribe();
  }

  trackById(index: number, item: PersonalExpense): string {
    return item.id;
  }
}
