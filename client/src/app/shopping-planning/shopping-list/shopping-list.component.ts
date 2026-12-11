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
  imports: [SharedModule, ReactiveFormsModule, FormsModule, InputNumberModule],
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

  isAdding = signal(false);
  isMerging = signal(false);
  activePeriod = signal<ShoppingPeriod>(ShoppingPeriod.CURRENT);
  storeOptions: SelectItem[] = [];
  suggestions = signal<GrocerySuggestion[]>([]);
  shoppingItemsFlat = signal<ShoppingItem[]>([]);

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

  loadItems(): void {
    this.shoppingService.retrieveShoppingListNotBought().subscribe({
      next: (items) => {
        this.shoppingItemsFlat.set(
          items.map((item) => ({
            ...item,
            period: item.period ?? ShoppingPeriod.CURRENT,
            quantity:
              item.quantity === undefined ||
              item.quantity === null ||
              item.quantity < 1
                ? 1
                : item.quantity,
          }))
        );
      },
      error: (err) =>
        this.handleError(err, "Impossible de charger la liste d'épicerie."),
    });
  }

  loadStoreOptions(): void {
    this.storeOptions = this.shoppingService
      .getStoreEnumValues()
      .map((store) => ({
        label: this.formatStoreName(store),
        value: store,
      }));
  }

  searchNameSuggestions(event: AutoCompleteCompleteEvent): void {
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

    this.isAdding.set(true);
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

    this.shoppingService
      .addShoppingItem(newItemPrototype)
      .pipe(finalize(() => this.isAdding.set(false)))
      .subscribe({
        next: (addedItem) => {
          const normalizedItem: ShoppingItem = {
            ...addedItem,
            period: addedItem.period ?? targetPeriod,
            quantity: Math.max(1, addedItem.quantity || 1),
          };

          this.shoppingItemsFlat.update((currentItems) => {
            const exists = currentItems.some((i) => i.id === normalizedItem.id);
            if (exists) {
              return currentItems.map((i) =>
                i.id === normalizedItem.id ? normalizedItem : i
              );
            }
            return [...currentItems, normalizedItem];
          });

          this.messageService.add({
            severity: 'success',
            summary: 'Ajouté',
            detail: `"${normalizedItem.name}" ajouté (${
              targetPeriod === ShoppingPeriod.UPCOMING
                ? 'Prochaine période'
                : 'Cette semaine'
            }).`,
          });

          this.addItemForm.reset({
            store: addedItem.store,
            name: '',
            quantity: 1,
            period: this.activePeriod(),
          });
        },
        error: (err) =>
          this.handleError(err, "Impossible d'ajouter l'article."),
      });
  }

  moveItemPeriod(item: ShoppingItem, targetPeriod: ShoppingPeriod): void {
    this.shoppingService.moveItemPeriod(item.id, targetPeriod).subscribe({
      next: (updatedItem) => {
        this.loadItems();
        this.messageService.add({
          severity: 'info',
          summary: 'Déplacé',
          detail: `"${updatedItem.name}" déplacé vers ${
            targetPeriod === ShoppingPeriod.CURRENT
              ? 'cette semaine'
              : 'la prochaine période'
          }.`,
        });
      },
      error: (err) =>
        this.handleError(err, "Impossible de déplacer l'article."),
    });
  }

  confirmMergeUpcoming(): void {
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
    this.isMerging.set(true);
    this.shoppingService
      .mergeUpcomingToCurrent()
      .pipe(finalize(() => this.isMerging.set(false)))
      .subscribe({
        next: (items) => {
          this.shoppingItemsFlat.set(
            items.map((item) => ({
              ...item,
              period: item.period ?? ShoppingPeriod.CURRENT,
              quantity: Math.max(1, item.quantity || 1),
            }))
          );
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

  private _updateItemQuantity(item: ShoppingItem, newQuantity: number): void {
    const quantityToUpdate = Math.max(1, newQuantity);
    const originalQuantity = item.quantity;

    item.quantity = quantityToUpdate;
    this.shoppingItemsFlat.update((currentItems) =>
      currentItems.map((i) =>
        i.id === item.id ? { ...i, quantity: quantityToUpdate } : i
      )
    );

    this.shoppingService.updateQuantity(item.id, quantityToUpdate).subscribe({
      next: () => {
        this.messageService.add({
          severity: 'success',
          summary: 'Quantité mise à jour',
          detail: `"${item.name}" quantité: ${quantityToUpdate}.`,
        });
      },
      error: (err) => {
        item.quantity = originalQuantity;
        this.shoppingItemsFlat.update((currentItems) =>
          currentItems.map((i) =>
            i.id === item.id ? { ...i, quantity: originalQuantity! } : i
          )
        );
        this.handleError(
          err,
          `Impossible de mettre à jour la quantité pour "${item.name}".`
        );
      },
    });
  }

  incrementQuantity(item: ShoppingItem): void {
    if (item.bought) return;
    const currentQty =
      item.quantity === undefined || item.quantity === null ? 0 : item.quantity;
    this._updateItemQuantity(item, currentQty + 1);
  }

  decrementQuantity(item: ShoppingItem): void {
    if (item.bought) return;
    const currentQty =
      item.quantity === undefined || item.quantity === null ? 1 : item.quantity;
    if (currentQty <= 1) return;
    this._updateItemQuantity(item, currentQty - 1);
  }

  toggleBoughtStatus(item: ShoppingItem): void {
    const updatedItemState = { ...item, bought: !item.bought };

    item.bought = updatedItemState.bought;
    this.shoppingItemsFlat.update((currentItems) =>
      currentItems.map((i) =>
        i.id === item.id ? { ...i, bought: updatedItemState.bought } : i
      )
    );

    this.shoppingService.updateShoppingItem(updatedItemState).subscribe({
      next: (responseItem) => {
        this.shoppingItemsFlat.update((currentItems) =>
          currentItems.map((i) =>
            i.id === responseItem.id ? { ...i, ...responseItem } : i
          )
        );
        this.messageService.add({
          severity: 'info',
          summary: 'Statut modifié',
          detail: `"${responseItem.name}" marqué comme ${
            responseItem.bought ? 'acheté' : 'non acheté'
          }.`,
        });

        if (responseItem.bought) {
          setTimeout(() => this.loadItems(), 300);
        }
      },
      error: (err) => {
        item.bought = !updatedItemState.bought;
        this.shoppingItemsFlat.update((currentItems) =>
          currentItems.map((i) =>
            i.id === item.id ? { ...i, bought: !updatedItemState.bought } : i
          )
        );
        this.handleError(err, "Impossible de modifier le statut de l'article.");
      },
    });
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
