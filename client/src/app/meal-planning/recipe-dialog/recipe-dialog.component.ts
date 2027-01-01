import {
  ApplicationRef,
  Component,
  EmbeddedViewRef,
  HostListener,
  OnDestroy,
  OnInit,
  TemplateRef,
  ViewChild,
  ViewContainerRef,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  DynamicDialogRef,
  DynamicDialogConfig,
  DialogService,
} from 'primeng/dynamicdialog';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { ButtonModule } from 'primeng/button';
import { TooltipModule } from 'primeng/tooltip';

import { SharedModule } from '../../shared.module';
import { Recipe, Ingredient } from '../../model/recipes';
import { ShoppingService } from '../../service/shopping.service';
import { RecipeService } from '../../service/recipe.service';
import { SelectStoreComponent } from '../../shopping-planning/select-store/select-store.component';
import { RecipeCreationComponent } from '../recipe-creation/recipe-creation.component';
import {
  ItemType,
  ShoppingItem,
  ShoppingPeriod,
  Store,
} from '../../model/shopping-item';

import { RecipeSourceLinkComponent } from '../recipe-source-link.component';

@Component({
  selector: 'app-recipe-dialog',
  standalone: true,
  imports: [
    RecipeSourceLinkComponent,
    CommonModule,
    FormsModule,
    SharedModule,
    ToastModule,
    ButtonModule,
    TooltipModule,
  ],
  templateUrl: './recipe-dialog.component.html',
  styleUrls: ['./recipe-dialog.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class RecipeDialogComponent implements OnInit, OnDestroy {
  public dialogRef = inject(DynamicDialogRef);
  public dialogConfig = inject(DynamicDialogConfig);
  private dialogService = inject(DialogService);
  private shoppingService = inject(ShoppingService);
  private recipeService = inject(RecipeService);
  private messageService = inject(MessageService);
  private viewContainerRef = inject(ViewContainerRef);
  private appRef = inject(ApplicationRef);

  @ViewChild('fullImageLightboxTpl')
  fullImageLightboxTpl!: TemplateRef<unknown>;

  private lightboxViewRef: EmbeddedViewRef<unknown> | null = null;

  recipe!: Recipe;
  originalIngredients: Ingredient[] = [];
  scaledIngredients: Ingredient[] = [];
  displayPortionRatio: number = 4;
  checkedIngredients: { [index: number]: boolean } = {};

  ngOnInit(): void {
    if (this.dialogConfig.data?.recipe) {
      this.recipe = this.dialogConfig.data.recipe;
      this.initIngredients();
    }
  }

  ngOnDestroy(): void {
    this.closeFullImage();
  }

  private initIngredients(): void {
    if (!this.recipe?.ingredients) return;
    this.originalIngredients = JSON.parse(
      JSON.stringify(this.recipe.ingredients)
    );
    this.displayPortionRatio =
      this.recipe.basePortionRatio && this.recipe.basePortionRatio > 0
        ? this.recipe.basePortionRatio
        : 4;
    this.recalculateIngredients();
  }

  adjustPortions(delta: number): void {
    const newPortions = this.displayPortionRatio + delta;
    if (newPortions >= 1) {
      this.displayPortionRatio = newPortions;
      this.recalculateIngredients();
    }
  }

  recalculateIngredients(): void {
    const base =
      this.recipe.basePortionRatio && this.recipe.basePortionRatio > 0
        ? this.recipe.basePortionRatio
        : this.displayPortionRatio;
    const factor = this.displayPortionRatio / base;

    this.scaledIngredients = this.originalIngredients.map((ing) => {
      const copy: Ingredient = { ...ing };
      if (copy.quantity && copy.quantity > 0) {
        copy.quantity = parseFloat((ing.quantity * factor).toFixed(2));
      }
      return copy;
    });
  }

  toggleIngredientChecked(index: number): void {
    this.checkedIngredients[index] = !this.checkedIngredients[index];
  }

  formatIngredient(ingredient: Ingredient): string {
    let qtyStr = '';
    if (ingredient.quantity && ingredient.quantity > 0) {
      qtyStr =
        ingredient.quantity % 1 === 0
          ? ingredient.quantity.toString()
          : ingredient.quantity.toFixed(1);
    }
    return `${qtyStr} ${ingredient.unit || ''} ${ingredient.name}`
      .trim()
      .replace(/\s+/g, ' ');
  }

  openFullImage(): void {
    if (!this.recipe?.imageUrl || this.lightboxViewRef || !this.fullImageLightboxTpl) {
      return;
    }
    this.lightboxViewRef = this.viewContainerRef.createEmbeddedView(
      this.fullImageLightboxTpl
    );
    this.lightboxViewRef.detectChanges();
    for (const node of this.lightboxViewRef.rootNodes) {
      document.body.appendChild(node);
    }
  }

  closeFullImage(): void {
    if (!this.lightboxViewRef) return;
    this.appRef.detachView(this.lightboxViewRef);
    this.lightboxViewRef.destroy();
    this.lightboxViewRef = null;
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscapeKey(event: Event): void {
    if (this.lightboxViewRef) {
      event.stopImmediatePropagation();
      event.preventDefault();
      this.closeFullImage();
    }
  }


  addSingleIngredientToShopList(ingredient: Ingredient, event?: Event): void {
    if (event) event.stopPropagation();

    this.dialogService
      .open(SelectStoreComponent, {
        header: 'Ajouter à la liste',
        width: '92%',
        style: { maxWidth: '460px' },
        modal: true,
        dismissableMask: true,
        data: {
          ingredient,
          recipeName: this.recipe?.name,
        },
      })
      ?.onClose.subscribe((resp) => {
        if (!resp) return;
        const shoppingItem: ShoppingItem = {
          id: 0,
          bought: false,
          name: resp.name || ingredient.name,
          store: (resp.store as Store) || Store.AUTRE,
          type: ItemType.GROCERY,
          quantity: resp.quantity || 1,
          period: (resp.period as ShoppingPeriod) || ShoppingPeriod.CURRENT,
          note: resp.note,
        };

        this.shoppingService.addShoppingItem(shoppingItem).subscribe({
          next: (saved) => {
            this.messageService.add({
              severity: 'success',
              summary: 'Ajouté',
              detail: `"${saved.name}" (x${saved.quantity ?? 1}) ajouté à la liste.`,
            });
          },
          error: () => {
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: "Impossible d'ajouter l'ingrédient.",
            });
          },
        });
      });
  }

  addAllIngredientsToShopList(): void {
    if (!this.scaledIngredients || this.scaledIngredients.length === 0) return;

    this.dialogService
      .open(SelectStoreComponent, {
        header: 'Ajouter les ingrédients aux courses',
        width: '94%',
        style: { maxWidth: '540px' },
        modal: true,
        dismissableMask: true,
        data: {
          ingredients: this.scaledIngredients,
          recipeName: this.recipe?.name,
        },
      })
      ?.onClose.subscribe((resp) => {
        if (!resp || !Array.isArray(resp.items) || resp.items.length === 0) {
          return;
        }

        const batch: ShoppingItem[] = resp.items.map((row: any) => ({
          id: 0,
          bought: false,
          name: row.name,
          store: (row.store as Store) || Store.AUTRE,
          type: ItemType.GROCERY,
          quantity: row.quantity || 1,
          period: (row.period as ShoppingPeriod) || ShoppingPeriod.CURRENT,
          note: row.note,
        }));

        this.shoppingService.addShoppingItemsBatch(batch).subscribe({
          next: (saved) => {
            this.messageService.add({
              severity: 'success',
              summary: 'Ajoutés !',
              detail: `${saved.length} ingrédient(s) ajouté(s) à la liste.`,
            });
          },
          error: () => {
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: "Impossible d'ajouter les ingrédients.",
            });
          },
        });
      });
  }

  openEditRecipe(): void {
    const editRef = this.dialogService.open(RecipeCreationComponent, {
      header: `Modifier : ${this.recipe.name}`,
      width: '95vw',
      style: { maxWidth: '820px' },
      contentStyle: { 'max-height': '80vh', overflow: 'auto' },
      baseZIndex: 10001,
      data: { recipe: this.recipe },
    });

    editRef?.onClose.subscribe((updated?: Recipe) => {
      if (updated && updated.id) {
        this.recipeService.getRecipeById(updated.id).subscribe((refreshed) => {
          this.recipe = refreshed;
          this.initIngredients();
        });
      }
    });
  }

  close(): void {
    this.closeFullImage();
    this.dialogRef.close();
  }
}
