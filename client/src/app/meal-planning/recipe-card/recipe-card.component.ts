import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  OnChanges,
  SimpleChanges,
  TemplateRef,
  ViewChild,
  AfterViewInit,
  inject,
  OnDestroy,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InputNumberModule } from 'primeng/inputnumber';
import { Ingredient, Recipe, RecipeType } from '../../model/recipes';
import { SharedModule } from '../../shared.module';
import { TagSeverity } from '../recipes-list/recipes-list.component';
import { ShoppingService } from '../../service/shopping.service';
import { ItemType, ShoppingItem, Store } from '../../model/shopping-item';
import { Subscription } from 'rxjs';
import { DialogService, DynamicDialogRef } from 'primeng/dynamicdialog';
import { SelectStoreComponent } from '../../shopping-planning/select-store/select-store.component';
import { RecipeCreationComponent } from '../recipe-creation/recipe-creation.component';
import { RecipeService } from '../../service/recipe.service';

import { RecipeSourceLinkComponent } from '../recipe-source-link.component';

@Component({
  selector: 'app-recipe-card',
  standalone: true,
  imports: [RecipeSourceLinkComponent, SharedModule, FormsModule, InputNumberModule],
  templateUrl: './recipe-card.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./recipe-card.component.css'],
})
export class RecipeCardComponent
  implements OnChanges, AfterViewInit, OnDestroy
{
  @Input() recipe!: Recipe;
  @Input() buttonsTemplate!: TemplateRef<any>;
  @Input() openIngredients: boolean = false;
  @Input() clampDescription: boolean = false;
  overrideDescriptionClamp = false;
  isDescriptionOverflowing = false;
  imageLoaded = false;

  @ViewChild('descriptionParagraph')
  descriptionParagraphRef!: ElementRef<HTMLParagraphElement>;

  shoppingService = inject(ShoppingService);
  dialogService = inject(DialogService);
  recipeService = inject(RecipeService);

  // --- Ingredient Scaling ---
  originalIngredients: Ingredient[] = [];
  scaledIngredients: Ingredient[] = [];
  displayPortionRatio: number | null = null;
  // --- End Ingredient Scaling ---

  subscription: Subscription = new Subscription();
  recipeDialogRef: DynamicDialogRef | null;

  constructor(private cdRef: ChangeDetectorRef) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['recipe']) {
      const prevUrl = changes['recipe'].previousValue?.imageUrl;
      const currUrl = changes['recipe'].currentValue?.imageUrl;
      if (prevUrl !== currUrl) {
        this.imageLoaded = false;
      }

      this.initializeIngredients();
      this.overrideDescriptionClamp = false;
      this.isDescriptionOverflowing = false;
      setTimeout(() => this.checkDescriptionOverflow(), 0);
    }

    if (changes['clampDescription'] && !changes['recipe']) {
      this.overrideDescriptionClamp = false;
      this.isDescriptionOverflowing = false;
      setTimeout(() => this.checkDescriptionOverflow(), 0);
    }
  }

  addIngredientToShopList(ingredient: Ingredient) {
    this.dialogService
      .open(SelectStoreComponent, {
        header: 'Choisir un commerce',
        style: {
          width: '50vw',
        },
        modal: true,
        dismissableMask: true,
        contentStyle: { overflow: 'auto' },
        baseZIndex: 10000,
      })
      ?.onClose.subscribe((resp) => {
        if (!resp) return;
        const shoppingItem: ShoppingItem = {
          bought: false,
          name: `${ingredient.name} ${
            ingredient.quantity >= 1 ? `x${ingredient.quantity}` : ''
          }`,
          store: resp.store as Store,
          id: 0,
          type: ItemType.GROCERY,
          quantity: resp.quantity,
        };
        this.subscription.add(
          this.shoppingService.addShoppingItem(shoppingItem).subscribe()
        );
      });
  }

  openEditRecipe(event: MouseEvent) {
    event.stopPropagation();
    if (!this.recipe) return;
    const recipeBeforeUpdate = { ...this.recipe };

    this.recipeDialogRef = this.dialogService.open(RecipeCreationComponent, {
      header: 'Modifier la recette',
      width: '90%',
      modal: true,
      dismissableMask: true,
      contentStyle: { 'max-height': '90vh', overflow: 'auto' },
      baseZIndex: 10001,
      data: {
        recipe: this.recipe,
      },
    });

    this.recipeDialogRef?.onClose.subscribe(() => {
      if (this.recipe !== recipeBeforeUpdate && this.recipe.id) {
        this.recipeService.getRecipeById(this.recipe.id).subscribe((recipe) => {
          if (recipe.imageUrl !== this.recipe.imageUrl) {
            this.imageLoaded = false;
          }
          this.recipe = recipe;
          this.initializeIngredients();
        });
      }
    });
  }

  ngAfterViewInit(): void {
    this.checkDescriptionOverflow();
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
  }

  initializeIngredients(): void {
    if (!this.recipe || !this.recipe.ingredients) {
      this.originalIngredients = [];
      this.scaledIngredients = [];
      this.displayPortionRatio = null;
      return;
    }

    this.originalIngredients = JSON.parse(
      JSON.stringify(this.recipe.ingredients)
    );
    this.scaledIngredients = JSON.parse(
      JSON.stringify(this.recipe.ingredients)
    );

    if (this.recipe.basePortionRatio && this.recipe.basePortionRatio > 0) {
      this.displayPortionRatio = this.recipe.basePortionRatio;
    } else {
      this.displayPortionRatio = null;
    }
    this.cdRef.markForCheck();
  }

  onPortionChange(): void {
    this.calculateScaledIngredients();
  }

  calculateScaledIngredients(): void {
    if (
      !this.recipe.basePortionRatio ||
      this.recipe.basePortionRatio <= 0 ||
      this.displayPortionRatio === null ||
      this.displayPortionRatio <= 0 ||
      !this.originalIngredients ||
      this.originalIngredients.length === 0
    ) {
      this.scaledIngredients = JSON.parse(
        JSON.stringify(this.originalIngredients)
      );
      this.cdRef.markForCheck();
      return;
    }

    const factor = this.displayPortionRatio / this.recipe.basePortionRatio;

    this.scaledIngredients = this.originalIngredients.map((ingredient) => {
      const scaledIngredient: Ingredient = { ...ingredient };
      scaledIngredient.quantity = parseFloat(
        (ingredient.quantity * factor).toFixed(2)
      );
      return scaledIngredient;
    });
    this.cdRef.markForCheck();
  }

  getCategoryTagSeverity(category: RecipeType): TagSeverity {
    switch (category) {
      case RecipeType.SANTE:
        return 'success';
      case RecipeType.VIANDE:
        return 'danger';
      case RecipeType.PATES:
        return 'warn';
      default:
        return 'info';
    }
  }

  formatIngredient(ingredient: Ingredient): string {
    let quantityStr = '';
    if (ingredient.quantity > 0) {
      if (ingredient.quantity % 1 === 0) {
        quantityStr = ingredient.quantity.toString();
      } else {
        quantityStr = ingredient.quantity.toFixed(2);
      }
    }

    return `${quantityStr} ${ingredient.unit || ''} ${ingredient.name}`
      .trim()
      .replace(/^ /, '');
  }

  checkDescriptionOverflow(): void {
    if (
      !this.clampDescription ||
      !this.descriptionParagraphRef?.nativeElement
    ) {
      this.isDescriptionOverflowing = false;
      this.cdRef.markForCheck();
      return;
    }

    const element = this.descriptionParagraphRef.nativeElement;
    const tolerance = 1;
    const isOverflowing =
      element.scrollHeight > element.clientHeight + tolerance;

    if (this.isDescriptionOverflowing !== isOverflowing) {
      this.isDescriptionOverflowing = isOverflowing;
      this.cdRef.markForCheck();
    }
  }

  toggleDescriptionClamp(): void {
    this.overrideDescriptionClamp = !this.overrideDescriptionClamp;
    this.cdRef.markForCheck();
  }
}
