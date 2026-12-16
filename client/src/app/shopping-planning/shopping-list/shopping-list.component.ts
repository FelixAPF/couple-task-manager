import { PriceDialogComponent } from './price-dialog.component';
import { ShoppingSyncService } from '../../service/shopping-sync.service';
import {
  Component,
  computed,
  inject,
  OnInit,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { SharedModule } from '../../shared.module';
import { ShoppingService } from '../../service/shopping.service';
import {
  GrocerySuggestion,
  ItemType,
  ShoppingItem,
  ShoppingPeriod,
  Store,
} from '../../model/shopping-item';
import { ConfirmationService, MessageService, SelectItem } from 'primeng/api';
import { TagSeverity } from '../../meal-planning/recipes-list/recipes-list.component';
import { TitleCasePipe } from '@angular/common';
import {
  FormBuilder,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { AutoCompleteCompleteEvent, AutoCompleteSelectEvent } from 'primeng/autocomplete';
import { finalize } from 'rxjs';
import { InputNumberModule } from 'primeng/inputnumber';

export interface GroupedShoppingItems {
  store: Store;
  storeDisplayName: string;
  items: ShoppingItem[];
  severity: TagSeverity;
}

@Component({
  selector: 'app-shopping-list',
  imports: [PriceDialogComponent, SharedModule, ReactiveFormsModule, FormsModule, InputNumberModule],
  templateUrl: './shopping-list.component.html',
  styleUrl: './shopping-list.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService, ConfirmationService, TitleCasePipe],
})
export class ShoppingListComponent implements OnInit {
  private shoppingService = inject(ShoppingService);
  private fb = inject(FormBuilder);
  private messageService = inject(MessageService);
  private confirmationService = inject(ConfirmationService);
  private titleCasePipe = inject(TitleCasePipe);

  public readonly ShoppingPeriod = ShoppingPeriod;
  public mainActionTooltipOptions = { showDelay: 500, hideDelay: 300 };
  public quantityButtonTooltipOptions = { showDelay: 700, hideDelay: 300 };

  readonly sync = inject(ShoppingSyncService);
  readonly canMerge = computed(() => this.sync.ready() && !this.sync.busy() && !this.sync.offline()
    && !this.sync.failed() && !this.sync.pending() && !this.isMerging());
  isMerging = signal(false);

  readonly assignStore = (item: ShoppingItem, store: Store) => {
    const current = this.sync.items().find(i => i.id === item.id);
    const accepted = !this.isMerging() && current?.name === item.name && !current.bought &&
      current.store === item.store && this.sync.edit(item.id, { action: 'STORE', store });
    this.messageService.add(accepted
      ? { severity: 'success', summary: item.name + ' → ' + this.formatStoreName(store) }
      : { severity: 'warn', summary: 'Liste modifiée ou indisponible. Rouvrez les prix.' });
    return !!accepted;
  };
  activePeriod = signal<ShoppingPeriod>(ShoppingPeriod.CURRENT);
  storeOptions: SelectItem[] = [];
  suggestions = signal<GrocerySuggestion[]>([]);
  shoppingItemsFlat = this.sync.items;

  currentItemsCount = computed(() =>
    this.shoppingItemsFlat().filter(
      (i) => (i.period ?? ShoppingPeriod.CURRENT) === ShoppingPeriod.CURRENT
    ).length
  );

  upcomingItemsCount = computed(() =>
    this.shoppingItemsFlat().filter(
      (i) => i.period === ShoppingPeriod.UPCOMING
    ).length
  );

  groupedShoppingList = computed(() => {
    const period = this.activePeriod();
    const flatList = this.shoppingItemsFlat().filter(
      (i) => (i.period ?? ShoppingPeriod.CURRENT) === period
    );
    const groups = new Map<Store, ShoppingItem[]>();
    const sortedFlatList = [...flatList].sort((a, b) => {
      const storeComparison = (a.store || Store.AUTRE).localeCompare(b.store || Store.AUTRE);
      if (storeComparison !== 0) return storeComparison;
      return a.name.localeCompare(b.name);
    });

    for (const item of sortedFlatList) {
      const storeKey = item.store || Store.AUTRE;
      if (!groups.has(storeKey)) {
        groups.set(storeKey, []);
      }
      groups.get(storeKey)!.push(item);
    }

    return Array.from(groups.entries())
      .map(([store, storeItems]) => ({
        store: store,
        storeDisplayName: this.formatStoreName(store),
        items: storeItems,
        severity: this.getStoreTagSeverity(store),
      }))
      .sort((a, b) => a.storeDisplayName.localeCompare(b.storeDisplayName));
  });

  addItemForm: FormGroup;

  constructor() {
    this.addItemForm = this.fb.group({
      name: ['', Validators.required],
      store: [Store.AUTRE, Validators.required],
      quantity: [1, [Validators.required, Validators.min(1)]],
      period: [ShoppingPeriod.CURRENT, Validators.required],
    });
  }

  ngOnInit(): void {
    this.loadItems();
    this.loadStoreOptions();
  }

  setActivePeriod(period: ShoppingPeriod): void {
    this.activePeriod.set(period);
    this.addItemForm.patchValue({ period });
  }

  formatStoreName(store?: Store | null): string {
    if (!store) return '';
    return this.titleCasePipe.transform(store.replace(/_/g, ' '));
  }

  incrementQuantityForm(): void {
    const current = this.addItemForm.get('quantity')?.value || 1;
    this.addItemForm.patchValue({ quantity: current + 1 });
  }

  decrementQuantityForm(): void {
    const current = this.addItemForm.get('quantity')?.value || 1;
    if (current > 1) {
      this.addItemForm.patchValue({ quantity: current - 1 });
    }
  }

  loadItems(): void { void this.sync.sync(); }

  loadStoreOptions(): void {
    this.storeOptions = this.shoppingService
      .getStoreEnumValues()
      .map((store) => ({
        label: this.formatStoreName(store),
        value: store,
      }));
  }

  searchNameSuggestions(event: AutoCompleteCompleteEvent): void {
    if (this.sync.offline() || this.sync.failed()) {
      this.suggestions.set([]);
      return;
    }
    this.shoppingService.searchSuggestions(event.query || '').subscribe({
      next: (results) => {
        this.suggestions.set(results);
      },
      error: () => {
        this.suggestions.set([]);
      },
    });
  }

  onSuggestionSelect(event: AutoCompleteSelectEvent): void {
    const selected = event.value as GrocerySuggestion | string;
    if (typeof selected === 'object' && selected !== null) {
      const patch: any = { name: selected.name };
      if (selected.defaultStore) {
        patch.store = selected.defaultStore;
      }
      this.addItemForm.patchValue(patch);
    }
  }

  hideSuggestion(suggestion: GrocerySuggestion, event: Event): void {
    event.stopPropagation();
    event.preventDefault();
    if (!suggestion.id) return;

    this.shoppingService.hideSuggestion(suggestion.id).subscribe({
      next: () => {
        this.suggestions.update((list) =>
          list.filter((s) => s.id !== suggestion.id)
        );
      },
      error: (err) =>
        this.handleError(err, 'Impossible de masquer cette suggestion.'),
    });
  }

  handleAddItem(): void {
    this.addItemForm.markAllAsTouched();
    const formValue = this.addItemForm.value;
    const rawName =
      typeof formValue.name === 'string'
        ? formValue.name
        : formValue.name?.name || '';
    const trimmedName = rawName.trim();

    if (this.addItemForm.invalid || !trimmedName) return;

    if (this.isMerging()) return;
    const targetPeriod: ShoppingPeriod =
      formValue.period || this.activePeriod();

    const newItemPrototype: ShoppingItem = {
      id: 0,
      name: trimmedName,
      store: formValue.store,
      quantity: formValue.quantity,
      bought: false,
      type: ItemType.GROCERY,
      period: targetPeriod,
    };

    if (this.sync.add(newItemPrototype)) {
      this.addItemForm.reset({ store: formValue.store, name: '', quantity: 1, period: this.activePeriod() });
      this.messageService.add({ severity: 'success', summary: 'Ajouté', detail: trimmedName });
    }
  }

  moveItemPeriod(item: ShoppingItem, period: ShoppingPeriod): void {
    if (!this.isMerging()) this.sync.edit(item.id, { action: 'MOVE', period });
  }

  confirmMergeUpcoming(): void {
    if (!this.canMerge()) return;
    const count = this.upcomingItemsCount();
    if (count === 0) return;

    this.confirmationService.confirm({
      header: 'Transférer vers cette semaine',
      message: `Voulez-vous fusionner les ${count} article(s) de la prochaine période dans votre liste actuelle ? Les articles identiques au même magasin verront leurs quantités additionnées.`,
      icon: 'pi pi-arrow-left',
      acceptLabel: 'Transférer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-primary',
      rejectButtonStyleClass: 'p-button-secondary p-button-text',
      accept: () => this.mergeUpcomingToCurrent(),
    });
  }

  mergeUpcomingToCurrent(): void {
    if (!this.canMerge()) return;
    this.isMerging.set(true);
    this.shoppingService
      .mergeUpcomingToCurrent()
      .pipe(finalize(() => this.isMerging.set(false)))
      .subscribe({
        next: () => {
          this.loadItems();
          this.setActivePeriod(ShoppingPeriod.CURRENT);
          this.messageService.add({
            severity: 'success',
            summary: 'Liste fusionnée',
            detail: 'Les articles à venir ont été transférés vers cette semaine.',
          });
        },
        error: (err) =>
          this.handleError(
            err,
            'Impossible de fusionner les articles de la prochaine période.'
          ),
      });
  }

  incrementQuantity(item: ShoppingItem): void {
    if (!this.isMerging()) this.sync.edit(item.id, { action: 'QUANTITY', quantity: 1 });
  }

  decrementQuantity(item: ShoppingItem): void {
    if (!this.isMerging() && (item.quantity ?? 1) > 1) {
      this.sync.edit(item.id, { action: 'QUANTITY', quantity: -1 });
    }
  }

  toggleBoughtStatus(item: ShoppingItem): void {
    if (!this.isMerging()) this.sync.edit(item.id, { action: 'BUY' });
  }

  private handleError(error: any, defaultMessage: string): void {
    console.error(error);
    this.messageService.add({
      severity: 'error',
      summary: 'Erreur',
      detail: defaultMessage,
    });
  }

  getStoreTagSeverity(store: Store): TagSeverity {
    switch (store) {
      case Store.COSTCO:
        return 'info';
      case Store.SUPER_C:
        return 'danger';
      case Store.MAXI:
        return 'warn';
      case Store.IGA:
        return 'success';
      case Store.METRO:
        return 'contrast';
      case Store.SAQ:
        return 'secondary';
      case Store.AMAZON:
        return 'warn';
      case Store.WALMART:
        return 'info';
      default:
        return 'secondary';
    }
  }

  trackById(index: number, item: ShoppingItem): number {
    return item.id;
  }
  trackStoreGroup(index: number, group: GroupedShoppingItems): string {
    return group.store;
  }
}
