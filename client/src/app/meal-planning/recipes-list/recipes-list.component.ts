import {
  ChangeDetectorRef,
  Component,
  OnInit,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { SharedModule } from '../../shared.module';
import { Recipe, RecipeType } from '../../model/recipes';
import { RecipeService } from '../../service/recipe.service';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ToastModule } from 'primeng/toast';
import { AccordionModule } from 'primeng/accordion';
import { DialogService, DynamicDialogRef } from 'primeng/dynamicdialog';
import { RecipeCreationComponent } from '../recipe-creation/recipe-creation.component';
import { RecipeCardComponent } from '../recipe-card/recipe-card.component';
import { RecipeRandomDialogComponent } from '../recipe-random-dialog/recipe-random-dialog.component';
import { FormsModule } from '@angular/forms';
import { TooltipModule } from 'primeng/tooltip';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';

export type TagSeverity =
  | 'success'
  | 'info'
  | 'warn'
  | 'danger'
  | 'secondary'
  | 'contrast'
  | undefined;

export interface CategoryFilterItem {
  label: string;
  value: string;
  emoji: string;
  count: number;
}

@Component({
  selector: 'app-recipes-list',
  standalone: true,
  imports: [
    CommonModule,
    SharedModule,
    ConfirmDialogModule,
    FormsModule,
    ToastModule,
    AccordionModule,
    RecipeCardComponent,
    TooltipModule,
    ButtonModule,
    InputTextModule,
  ],
  templateUrl: './recipes-list.component.html',
  styleUrls: ['./recipes-list.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [ConfirmationService, MessageService, DialogService],
})
export class RecipesListComponent implements OnInit {
  private recipeService = inject(RecipeService);
  private confirmationService = inject(ConfirmationService);
  private messageService = inject(MessageService);
  private dialogService = inject(DialogService);
  private cdRef = inject(ChangeDetectorRef);

  allRecipes: Recipe[] = [];
  filteredRecipes: Recipe[] = [];
  errorLoading: boolean = false;
  ref: DynamicDialogRef | null;

  searchTerm: string = '';
  selectedCategory: string = 'ALL';
  categoriesWithCounts: CategoryFilterItem[] = [];

  // --- Pagination ---
  readonly pageSize = 50;
  currentPage = 1;

  categoryEmojis: Record<string, string> = {
    ALL: '🍽️',
    PATES: '🍝',
    POULET: '🍗',
    BOEUF: '🥩',
    VIANDE: '🍖',
    SANTE: '🥗',
    SALADE: '🥬',
    POISSON: '🐟',
    FRUITS_DE_MER: '🦐',
    BURGER: '🍔',
    SANDWICH: '🥪',
    WRAP: '🌯',
    SOUPE: '🍲',
    ENTREE: '🥟',
    TREMPETTE: '🥣',
    AUTRE: '🍳',
  };

  categoryLabels: Record<string, string> = {
    ALL: 'Toutes',
    PATES: 'Pâtes',
    POULET: 'Poulet',
    BOEUF: 'Boeuf',
    VIANDE: 'Viandes',
    SANTE: 'Santé',
    SALADE: 'Salades',
    POISSON: 'Poissons',
    FRUITS_DE_MER: 'Fruits de mer',
    BURGER: 'Burgers',
    SANDWICH: 'Sandwiches',
    WRAP: 'Wraps',
    SOUPE: 'Soupes',
    ENTREE: 'Entrées',
    TREMPETTE: 'Trempettes',
    AUTRE: 'Autres',
  };

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredRecipes.length / this.pageSize));
  }

  get paginatedRecipes(): Recipe[] {
    const start = (this.currentPage - 1) * this.pageSize;
    return this.filteredRecipes.slice(start, start + this.pageSize);
  }

  get pageRangeLabel(): string {
    const total = this.filteredRecipes.length;
    if (total === 0) return '0 recette trouvée';
    if (total <= this.pageSize) return `${total} recette(s) trouvée(s)`;
    const start = (this.currentPage - 1) * this.pageSize + 1;
    const end = Math.min(this.currentPage * this.pageSize, total);
    return `Affichage de ${start}–${end} sur ${total} recettes`;
  }

  get visiblePages(): (number | '...')[] {
    const total = this.totalPages;
    const current = this.currentPage;
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    if (current <= 3) {
      return [1, 2, 3, 4, '...', total];
    }
    if (current >= total - 2) {
      return [1, '...', total - 3, total - 2, total - 1, total];
    }
    return [1, '...', current - 1, current, current + 1, '...', total];
  }

  ngOnInit(): void {
    this.loadRecipes();
  }

  loadRecipes(): void {
    this.errorLoading = false;
    this.recipeService.getAllRecipes().subscribe({
      next: (recipes) => {
        this.allRecipes = recipes || [];
        this.buildCategoryCounts();
        this.applyFilters();
        this.cdRef.detectChanges();
      },
      error: (err) => {
        console.error('Error loading recipes:', err);
        this.errorLoading = true;
        this.allRecipes = [];
        this.filteredRecipes = [];
        this.currentPage = 1;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de charger les recettes.',
        });
        this.cdRef.detectChanges();
      },
    });
  }

  buildCategoryCounts(): void {
    const rawCategories = ['ALL', ...Object.keys(RecipeType)];
    this.categoriesWithCounts = rawCategories
      .map((cat) => {
        const count =
          cat === 'ALL'
            ? this.allRecipes.length
            : this.allRecipes.filter((r) => r.category === cat).length;

        return {
          value: cat,
          label: this.categoryLabels[cat] || cat,
          emoji: this.categoryEmojis[cat] || '🍽️',
          count,
        };
      })
      .filter((c) => c.value === 'ALL' || c.count > 0);
  }

  selectCategory(category: string): void {
    this.selectedCategory = category;
    this.applyFilters();
  }

  applyFilters(resetPage: boolean = true): void {
    const term = this.searchTerm.trim().toLowerCase();

    this.filteredRecipes = this.allRecipes.filter((recipe) => {
      const matchesCategory =
        this.selectedCategory === 'ALL' ||
        recipe.category === this.selectedCategory;
      const matchesSearch =
        !term ||
        recipe.name.toLowerCase().includes(term) ||
        recipe.sourceUrl?.toLowerCase().includes(term) ||
        (recipe.description &&
          recipe.description.toLowerCase().includes(term)) ||
        (recipe.ingredients &&
          recipe.ingredients.some((ing) =>
            ing.name?.toLowerCase().includes(term)
          ));

      return matchesCategory && matchesSearch;
    });

    if (resetPage) {
      this.currentPage = 1;
    } else if (this.currentPage > this.totalPages) {
      this.currentPage = this.totalPages;
    }
  }

  goToPage(page: number | '...'): void {
    if (
      page === '...' ||
      page < 1 ||
      page > this.totalPages ||
      page === this.currentPage
    ) {
      return;
    }
    this.currentPage = page;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilters();
  }

  resetAllFilters(): void {
    this.searchTerm = '';
    this.selectedCategory = 'ALL';
    this.applyFilters();
  }

  openRandomRecipeCard(): void {
    this.dialogService.open(RecipeRandomDialogComponent, {
      header: 'Recette au hasard 🎲',
      dismissableMask: true,
      modal: true,
      width: '90%',
      style: { maxWidth: '520px' },
    });
  }

  openCreateRecipeDialog(): void {
    this.ref = this.dialogService.open(RecipeCreationComponent, {
      header: 'Créer une nouvelle recette',
      width: '90%',
      contentStyle: { 'max-height': '80vh', overflow: 'auto' },
      baseZIndex: 10000,
    });

    this.ref?.onClose.subscribe((savedRecipe?: Recipe) => {
      if (savedRecipe) {
        this.loadRecipes();
      }
    });
  }

  openEditRecipeDialog(recipe: Recipe): void {
    this.ref = this.dialogService.open(RecipeCreationComponent, {
      header: `Modifier : ${recipe.name}`,
      width: '90%',
      contentStyle: { 'max-height': '80vh', overflow: 'auto' },
      baseZIndex: 10000,
      data: { recipe },
    });

    this.ref?.onClose.subscribe((savedRecipe?: Recipe) => {
      if (savedRecipe) {
        this.loadRecipes();
      }
    });
  }

  editRecipe(recipe: Recipe): void {
    this.openEditRecipeDialog(recipe);
  }

  confirmDelete(event: Event, recipe: Recipe): void {
    if (!recipe.id) return;
    this.confirmationService.confirm({
      target: event.target as EventTarget,
      message: `Êtes-vous sûr de vouloir supprimer la recette "${recipe.name}" ?`,
      header: 'Confirmation de suppression',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Oui, supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger p-button-sm font-bold',
      rejectButtonStyleClass:
        'p-button-text p-button-secondary p-button-sm font-bold',
      accept: () => {
        this.deleteRecipe(recipe.id!);
      },
    });
  }

  private deleteRecipe(id: number): void {
    this.recipeService.deleteRecipe(id).subscribe({
      next: () => {
        this.messageService.add({
          severity: 'success',
          summary: 'Supprimée',
          detail: 'Recette supprimée avec succès.',
        });
        this.allRecipes = this.allRecipes.filter((r) => r.id !== id);
        this.buildCategoryCounts();
        this.applyFilters(false);
      },
      error: (err) => {
        console.error('Error deleting recipe:', err);
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de supprimer la recette.',
        });
      },
    });
  }

  trackById(index: number, item: Recipe): number {
    return item.id ?? index;
  }
}
