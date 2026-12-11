import {
  Component,
  inject,
  OnInit,
  ChangeDetectionStrategy,
} from '@angular/core';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { SharedModule } from '../../shared.module';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import {
  GrocerySuggestion,
  ShoppingPeriod,
  Store,
} from '../../model/shopping-item';
import { TitleCasePipe } from '@angular/common';
import { ShoppingService } from '../../service/shopping.service';
import { SelectItem } from 'primeng/api';
import { Ingredient } from '../../model/recipes';
import {
  convertIngredientToShoppingDefaults,
  IngredientShoppingDefaults,
} from '../../utils/ingredient-shopping.utils';

export interface SelectStoreBulkItem {
  selected: boolean;
  name: string;
  store: Store;
  quantity: number;
  note: string;
  recipeSummary: string;
  isMeasured: boolean;
  hasRememberedStore: boolean;
}

@Component({
  selector: 'app-select-store',
  imports: [SharedModule, ReactiveFormsModule, FormsModule],
  templateUrl: './select-store.component.html',
  styleUrl: './select-store.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [TitleCasePipe],
})
export class SelectStoreComponent implements OnInit {
  dialogRef = inject(DynamicDialogRef);
  dialogConfig = inject(DynamicDialogConfig);
  shoppingService = inject(ShoppingService);
  titleCasePipe = inject(TitleCasePipe);

  public readonly ShoppingPeriod = ShoppingPeriod;
  storeOptions: SelectItem[] = [];
  periodOptions: SelectItem[] = [
    { label: 'Cette semaine', value: ShoppingPeriod.CURRENT },
    { label: 'Prochaine période', value: ShoppingPeriod.UPCOMING },
  ];

  isBulkMode = false;
  recipeName = '';
  period: ShoppingPeriod = ShoppingPeriod.CURRENT;

  // Single-item mode state
  ingredientDefaults: IngredientShoppingDefaults | null = null;
  itemName = '';
  store: Store = Store.AUTRE;
  quantity = 1;
  note = '';
  rememberedStoreHint = false;

  // Bulk mode state
  bulkDefaultStore: Store = Store.AUTRE;
  bulkItems: SelectStoreBulkItem[] = [];

  ngOnInit() {
    this.loadStoreOptions();

    const data = this.dialogConfig.data || {};
    this.recipeName = data.recipeName || '';
    if (data.period) {
      this.period = data.period;
    }

    if (Array.isArray(data.ingredients) && data.ingredients.length > 0) {
      this.isBulkMode = true;
      this.initBulkItems(data.ingredients);
    } else if (data.ingredient) {
      this.isBulkMode = false;
      this.initSingleIngredient(data.ingredient);
    }
  }

  private initSingleIngredient(ingredient: Ingredient): void {
    const defaults = convertIngredientToShoppingDefaults(ingredient);
    this.ingredientDefaults = defaults;
    this.itemName = defaults.cleanName;
    this.quantity = defaults.suggestedQuantity;
    this.note = defaults.suggestedNote;

    if (defaults.cleanName) {
      this.shoppingService.searchSuggestions(defaults.cleanName).subscribe({
        next: (suggestions) => {
          const best = this.findBestSuggestionMatch(
            suggestions,
            defaults.cleanName
          );
          if (best) {
            this.itemName = best.name;
            if (best.defaultStore) {
              this.store = best.defaultStore;
              this.rememberedStoreHint = true;
            }
          }
        },
      });
    }
  }

  private initBulkItems(ingredients: Ingredient[]): void {
    this.bulkItems = ingredients.map((ing) => {
      const defaults = convertIngredientToShoppingDefaults(ing);
      return {
        selected: true,
        name: defaults.cleanName,
        store: this.bulkDefaultStore,
        quantity: defaults.suggestedQuantity,
        note: defaults.suggestedNote,
        recipeSummary: defaults.recipeSummary,
        isMeasured: defaults.isMeasured,
        hasRememberedStore: false,
      };
    });

    this.shoppingService.searchSuggestions('').subscribe({
      next: (suggestions) => {
        if (!suggestions || suggestions.length === 0) return;
        this.bulkItems = this.bulkItems.map((row) => {
          const match = this.findBestSuggestionMatch(suggestions, row.name);
          if (!match) return row;
          return {
            ...row,
            name: match.name,
            store: match.defaultStore || row.store,
            hasRememberedStore: !!match.defaultStore,
          };
        });
      },
    });
  }

  private findBestSuggestionMatch(
    suggestions: GrocerySuggestion[],
    targetName: string
  ): GrocerySuggestion | undefined {
    const normalize = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
    const targetNorm = normalize(targetName);
    return (
      suggestions.find((s) => normalize(s.name) === targetNorm) ||
      suggestions.find((s) => normalize(s.name).includes(targetNorm))
    );
  }

  loadStoreOptions(): void {
    this.storeOptions = this.shoppingService
      .getStoreEnumValues()
      .map((store) => ({
        label: this.titleCasePipe.transform(store.replace(/_/g, ' ')),
        value: store,
      }));
  }

  applyStoreToAllBulk(overwriteRemembered = false): void {
    this.bulkItems = this.bulkItems.map((row) => {
      if (!overwriteRemembered && row.hasRememberedStore) {
        return row;
      }
      return {
        ...row,
        store: this.bulkDefaultStore,
      };
    });
  }

  toggleAllBulk(selected: boolean): void {
    this.bulkItems = this.bulkItems.map((row) => ({ ...row, selected }));
  }

  get selectedBulkCount(): number {
    return this.bulkItems.filter((i) => i.selected && i.name.trim()).length;
  }

  incrementBulkQty(item: SelectStoreBulkItem): void {
    item.quantity = Math.max(1, (item.quantity || 1) + 1);
  }

  decrementBulkQty(item: SelectStoreBulkItem): void {
    if ((item.quantity || 1) > 1) {
      item.quantity = item.quantity - 1;
    }
  }

  closeDialog() {
    this.dialogRef.close();
  }

  submitStore() {
    if (this.isBulkMode) {
      const selectedItems = this.bulkItems
        .filter((i) => i.selected && i.name.trim())
        .map((i) => ({
          name: i.name.trim(),
          store: i.store || Store.AUTRE,
          quantity: Math.max(1, i.quantity || 1),
          note: i.note?.trim() || undefined,
          period: this.period,
        }));
      this.dialogRef.close({ items: selectedItems });
      return;
    }

    this.dialogRef.close({
      name: this.itemName.trim(),
      store: this.store || Store.AUTRE,
      quantity: Math.max(1, this.quantity || 1),
      note: this.note?.trim() || undefined,
      period: this.period,
    });
  }
}
