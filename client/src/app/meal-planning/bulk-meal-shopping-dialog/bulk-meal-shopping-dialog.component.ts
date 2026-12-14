import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, TitleCasePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TooltipModule } from 'primeng/tooltip';
import { SelectItem } from 'primeng/api';
import { forkJoin, of } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { Meal } from '../../model/meals';
import { GroceryBatchPeriodMode } from '../../model/household';
import {
  GrocerySuggestion,
  ItemType,
  ShoppingItem,
  ShoppingPeriod,
  Store,
} from '../../model/shopping-item';
import { ShoppingService } from '../../service/shopping.service';
import { MealService } from '../../service/meal.service';
import {
  CompiledShoppingRow,
  cleanIngredientName,
  compileIngredientsFromMeals,
} from '../../utils/ingredient-shopping.utils';

interface SelectableMeal {
  meal: Meal;
  checked: boolean;
  isWeekTwo: boolean;
  dateLabel: string;
}

@Component({
  selector: 'app-bulk-meal-shopping-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ButtonModule,
    CheckboxModule,
    InputTextModule,
    SelectModule,
    TooltipModule,
  ],
  templateUrl: './bulk-meal-shopping-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [DatePipe, TitleCasePipe],
})
export class BulkMealShoppingDialogComponent implements OnInit {
  private dialogRef = inject(DynamicDialogRef);
  private dialogConfig = inject(DynamicDialogConfig);
  private shoppingService = inject(ShoppingService);
  private mealService = inject(MealService);
  private datePipe = inject(DatePipe);
  private titleCasePipe = inject(TitleCasePipe);

  public readonly ShoppingPeriod = ShoppingPeriod;

  selectableMeals: SelectableMeal[] = [];
  compiledRows: CompiledShoppingRow[] = [];
  customRows: CompiledShoppingRow[] = [];
  catalogMatches: Record<string, GrocerySuggestion> = {};

  periodMode: GroceryBatchPeriodMode | 'UPCOMING_ALL' = 'CURRENT_WEEK';
  weekOneEndTimestamp = 0;

  storeOptions: SelectItem[] = [];
  periodModeOptions: { label: string; value: GroceryBatchPeriodMode | 'UPCOMING_ALL' }[] = [
    { label: 'Tout : Cette semaine', value: 'CURRENT_WEEK' },
    { label: 'Auto (Sem. 1 → Actuelle · Sem. 2 → Prochaine)', value: 'AUTO_SPLIT' },
    { label: 'Tout : Prochaine période', value: 'UPCOMING_ALL' },
  ];

  // Manual quick-add inputs
  customItemName = '';
  customItemStore: Store = Store.AUTRE;
  customItemQty = 1;

  isLoadingCatalog = signal<boolean>(true);
  isSubmitting = signal<boolean>(false);

  ngOnInit(): void {
    this.storeOptions = this.shoppingService.getStoreEnumValues().map((s) => ({
      label: this.titleCasePipe.transform(s.replace(/_/g, ' ')),
      value: s,
    }));

    const data = this.dialogConfig.data || {};
    const meals: Meal[] = Array.isArray(data.meals) ? data.meals : [];
    this.weekOneEndTimestamp =
      typeof data.weekOneEndTimestamp === 'number'
        ? data.weekOneEndTimestamp
        : Date.now() + 7 * 24 * 60 * 60 * 1000;
    this.periodMode =
      data.periodMode === 'AUTO_SPLIT' ? 'AUTO_SPLIT' : 'CURRENT_WEEK';

    this.selectableMeals = meals.map((meal) => {
      const mealTime = meal.date ? new Date(meal.date).getTime() : 0;
      const isWeekTwo = mealTime > this.weekOneEndTimestamp;
      const dateLabel =
        this.datePipe.transform(meal.date, 'EEE d', undefined, 'fr-CA') || '';
      return {
        meal,
        checked: !meal.ingredientsPurchased,
        isWeekTwo,
        dateLabel,
      };
    });

    this.fetchStoreHistoryAndCompile(meals);
  }

  private fetchStoreHistoryAndCompile(meals: Meal[]): void {
    const uniqueRawNames = new Set<string>();
    for (const m of meals) {
      for (const ing of m.recipe?.ingredients || []) {
        const clean = cleanIngredientName(ing.name);
        if (clean) uniqueRawNames.add(clean);
      }
    }

    const nameList = Array.from(uniqueRawNames);
    if (nameList.length === 0) {
      this.isLoadingCatalog.set(false);
      this.recompileRows();
      return;
    }

    this.shoppingService
      .matchStoresForIngredients(nameList)
      .pipe(finalize(() => this.isLoadingCatalog.set(false)))
      .subscribe({
        next: (matches) => {
          this.catalogMatches = matches || {};
          this.recompileRows();
        },
        error: () => {
          this.catalogMatches = {};
          this.recompileRows();
        },
      });
  }

  public onMealToggle(entry: SelectableMeal): void {
    entry.checked = !entry.checked;
    this.recompileRows();
  }

  public toggleAllMeals(checked: boolean): void {
    this.selectableMeals = this.selectableMeals.map((m) => ({
      ...m,
      checked,
    }));
    this.recompileRows();
  }

  public onPeriodModeChange(): void {
    this.recompileRows();
  }

  private recompileRows(): void {
    const includedMeals = this.selectableMeals
      .filter((m) => m.checked)
      .map((m) => m.meal);

    const existingCustomByKey = new Map(
      this.compiledRows.map((r) => [r.key, r])
    );

    const fresh = compileIngredientsFromMeals(
      includedMeals,
      this.weekOneEndTimestamp,
      this.periodMode,
      this.catalogMatches
    );

    this.compiledRows = fresh.map((row) => {
      const prev = existingCustomByKey.get(row.key);
      if (prev) {
        return {
          ...row,
          selected: prev.selected,
          store: prev.store,
          quantity: prev.quantity,
          name: prev.name,
        };
      }
      return row;
    });
  }

  public toggleRowPeriod(row: CompiledShoppingRow): void {
    row.period =
      row.period === ShoppingPeriod.CURRENT
        ? ShoppingPeriod.UPCOMING
        : ShoppingPeriod.CURRENT;
  }

  public incrementQty(row: CompiledShoppingRow): void {
    row.quantity = Math.max(1, (row.quantity || 1) + 1);
  }

  public decrementQty(row: CompiledShoppingRow): void {
    if ((row.quantity || 1) > 1) {
      row.quantity = row.quantity - 1;
    }
  }

  public removeRow(row: CompiledShoppingRow, isCustom = false): void {
    if (isCustom) {
      this.customRows = this.customRows.filter((r) => r.key !== row.key);
    } else {
      row.selected = false;
    }
  }

  public incrementCustomQty(): void {
    this.customItemQty = Math.max(1, (this.customItemQty || 1) + 1);
  }

  public decrementCustomQty(): void {
    this.customItemQty = Math.max(1, (this.customItemQty || 1) - 1);
  }

  public addCustomRow(): void {
    const clean = cleanIngredientName(this.customItemName);
    if (!clean) return;

    const targetPeriod =
      this.periodMode === 'UPCOMING_ALL'
        ? ShoppingPeriod.UPCOMING
        : ShoppingPeriod.CURRENT;

    this.customRows = [
      ...this.customRows,
      {
        key: `custom-${Date.now()}-${Math.random()}`,
        selected: true,
        name: clean,
        rawName: clean,
        store: this.customItemStore || Store.AUTRE,
        quantity: Math.max(1, this.customItemQty || 1),
        note: 'Ajout manuel',
        period: targetPeriod,
        isMeasured: false,
        hasRememberedStore: false,
        recipes: [],
        notesList: [],
      },
    ];

    this.customItemName = '';
    this.customItemQty = 1;
  }

  public get allRows(): CompiledShoppingRow[] {
    return [...this.compiledRows, ...this.customRows];
  }

  public get selectedItemsCount(): number {
    return this.allRows.filter((r) => r.selected && r.name.trim()).length;
  }

  public get checkedMealsCount(): number {
    return this.selectableMeals.filter((m) => m.checked && m.meal.id).length;
  }

  public toggleAllIngredients(selected: boolean): void {
    this.compiledRows.forEach((r) => (r.selected = selected));
    this.customRows.forEach((r) => (r.selected = selected));
  }

  public submitAll(): void {
    if (this.isSubmitting()) return;

    const selectedRows = this.allRows.filter((r) => r.selected && r.name.trim());
    const checkedMealIds = this.selectableMeals
      .filter((m) => m.checked && typeof m.meal.id === 'number')
      .map((m) => m.meal.id as number);

    if (selectedRows.length === 0 && checkedMealIds.length === 0) {
      this.dialogRef.close();
      return;
    }

    const batchPayload: ShoppingItem[] = selectedRows.map((row) => ({
      id: null as unknown as number,
      bought: false,
      name: row.name.trim(),
      store: row.store || Store.AUTRE,
      quantity: Math.max(1, row.quantity || 1),
      note: row.note?.trim() || undefined,
      period: row.period,
      type: ItemType.GROCERY,
    }));

    this.isSubmitting.set(true);

    const addObs =
      batchPayload.length > 0
        ? this.shoppingService.addShoppingItemsBatch(batchPayload)
        : of([]);
    const markObs =
      checkedMealIds.length > 0
        ? this.mealService.markIngredientsPurchased(checkedMealIds, true)
        : of([]);

    forkJoin({ added: addObs, markedMeals: markObs })
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: ({ added, markedMeals }) => {
          this.dialogRef.close({
            addedCount: Array.isArray(added) ? added.length : batchPayload.length,
            markedCount: Array.isArray(markedMeals)
              ? markedMeals.length
              : checkedMealIds.length,
          });
        },
        error: (err) => {
          console.error('Error submitting batch meal ingredients:', err);
          this.isSubmitting.set(false);
        },
      });
  }

  public cancel(): void {
    this.dialogRef.close();
  }
}
