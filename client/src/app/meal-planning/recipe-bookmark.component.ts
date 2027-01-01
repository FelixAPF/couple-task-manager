import { Component, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { InputTextModule } from 'primeng/inputtext';
import { Recipe, RecipeType } from '../model/recipes';
import { RecipeService } from '../service/recipe.service';
import { bookmarkTitle, recipeSource } from './recipe-source';
import { RecipeSourceLinkComponent } from './recipe-source-link.component';

@Component({
  selector: 'app-recipe-bookmark',
  standalone: true,
  imports: [ReactiveFormsModule, ButtonModule, InputTextModule, RecipeSourceLinkComponent],
  template: `
    <form class="flex flex-col gap-4 pt-1" (submit)="$event.preventDefault(); save()" novalidate>
      <p class="m-0 text-sm text-surface-600 dark:text-surface-300">
        Gardez une recette ou une vidéo pour plus tard. Vous pourrez compléter la fiche à tout moment.
      </p>
      <div>
        <label for="bookmark-url" class="block mb-2 font-semibold">Lien de la recette ou de la vidéo</label>
        <input id="bookmark-url" pInputText type="url" inputmode="url" autocapitalize="off" spellcheck="false"
          [formControl]="url" [readOnly]="saving()" class="w-full !text-base" placeholder="https://…"
          aria-describedby="bookmark-feedback" required />
        <div id="bookmark-feedback" aria-live="polite">
          @if (url.invalid && (url.dirty || url.touched)) {
            <small class="block mt-2 text-red-600 dark:text-red-300">Entrez un lien Web valide, sans identifiants.</small>
          } @else if (url.valid) {
            <app-recipe-source-link class="block mt-3" [source]="url.value" />
          }
        </div>
      </div>
      <div>
        <label for="bookmark-title" class="block mb-2 font-semibold">Titre <span class="font-normal">(facultatif)</span></label>
        <input id="bookmark-title" pInputText [formControl]="title" [readOnly]="saving()"
          class="w-full !text-base" maxlength="255" [placeholder]="suggestion" />
      </div>
      @if (failed()) {
        <small role="alert" class="text-red-600 dark:text-red-300">Impossible d’enregistrer le lien. Réessayez.</small>
      }
      <p-button type="submit" icon="pi pi-bookmark" [label]="existing ? 'Mettre à jour' : 'Enregistrer le lien'"
        [fluid]="true" [disabled]="url.invalid || saving()" [loading]="saving()" />
    </form>
  `,
})
export class RecipeBookmarkComponent {
  private readonly service = inject(RecipeService);
  private readonly ref = inject(DynamicDialogRef);
  readonly existing?: Recipe = inject(DynamicDialogConfig).data?.recipe;
  readonly saving = signal(false);
  readonly failed = signal(false);
  readonly url = new FormControl(this.existing?.sourceUrl ?? '', {
    nonNullable: true, validators: [Validators.required, control => recipeSource(control.value) ? null : { url: true }],
  });
  readonly title = new FormControl(this.existing?.name ?? '', { nonNullable: true });

  get suggestion(): string {
    const parsed = recipeSource(this.url.value);
    return parsed ? bookmarkTitle(parsed) : 'Ex. Lasagne aux légumes';
  }

  save(): void {
    const parsed = recipeSource(this.url.value);
    if (!parsed || this.saving()) return;
    this.saving.set(true);
    this.failed.set(false);
    const entry: Recipe = {
      category: RecipeType.AUTRE, ingredients: [], basePortionRatio: 0, description: '', imageUrl: '',
      ...this.existing,
      name: this.title.value.trim() || bookmarkTitle(parsed),
      sourceUrl: parsed.href,
    };
    const request = this.existing ? this.service.updateRecipe(entry) : this.service.addRecipe(entry);
    request.subscribe({
      next: saved => this.ref.close(saved),
      error: () => {
        this.saving.set(false);
        this.failed.set(true);
      },
    });
  }
}
