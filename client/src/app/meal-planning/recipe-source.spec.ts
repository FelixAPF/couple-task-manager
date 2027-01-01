import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { RecipeService } from '../service/recipe.service';
import { RecipeBookmarkComponent } from './recipe-bookmark.component';
import { FormBuilder } from '@angular/forms';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { RecipeCreationComponent } from './recipe-creation/recipe-creation.component';
import { bookmarkTitle, isRecipeBookmark, isVideoSource, recipeSource } from './recipe-source';

const link = 'https://youtu.be/abc?t=26#steps';
const recipe = {
  id: 9, name: 'Soupe', category: 'SOUPE', sourceUrl: link,
  ingredients: [{ name: 'Carottes', quantity: 3, unit: '' }],
};

function editor(existing?: typeof recipe, importing = false) {
  const service = {
    smartImportUrl: vi.fn().mockReturnValue(of({ ...recipe, sourceUrl: 'https://unrelated.example' })),
    addRecipe: vi.fn().mockReturnValue(of(recipe)),
    updateRecipe: vi.fn().mockReturnValue(of(recipe)),
  };
  const form = new RecipeCreationComponent(
    new FormBuilder(), service as any, {} as any, {} as any, { add: vi.fn() } as any,
    { instant: (key: string) => key } as any, { close: vi.fn() } as any,
    { data: { recipe: existing, importing } }, { detectChanges: vi.fn() } as any
  );
  form.ngOnInit();
  return { form, service };
}

describe('recipe sources', () => {
  it('keeps timestamps and only labels known video domains', () => {
    expect(recipeSource(' youtu.be/abc?t=26#steps ')?.href).toBe(link);
    expect(isVideoSource('m.youtube.com')).toBe(true);
    expect(bookmarkTitle(new URL('https://youtu.be/123456789?t=15'))).toBe('youtu.be · 456789');
    expect(isVideoSource('unrelatedyoutube.com')).toBe(false);
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', '//host', 'https://a:b@host',
      'https:///missing', 'https://x.org/' + 'a'.repeat(4096)]) {
      expect(recipeSource(bad)).toBeNull();
    }
  });

  it('imports and saves the submitted link without trusting a generated one', () => {
    const { form, service } = editor();
    form.sourceUrl.setValue(link);
    form.onUrlImport();
    expect(service.smartImportUrl).toHaveBeenCalledWith(link);
    form.onSubmit();
    expect(service.addRecipe).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Soupe', sourceUrl: link, ingredients: recipe.ingredients,
    }));
  });

  it('can save only a link after a failed import, but never a partial ingredient', () => {
    const { form, service } = editor();
    service.smartImportUrl.mockReturnValue(throwError(() => new Error('no metadata')));
    form.sourceUrl.setValue(link);
    form.onUrlImport();
    expect(form.linkImportFailed).toBe(true);
    form.recipeForm.patchValue({ name: 'Soupe', category: 'SOUPE' });
    form.ingredients.at(0).patchValue({ quantity: 2 });
    expect(form.recipeForm.invalid).toBe(true);
    form.ingredients.at(0).patchValue({ quantity: null });
    form.onSubmit();
    expect(service.addRecipe).toHaveBeenCalledWith(expect.objectContaining({ sourceUrl: link, ingredients: [] }));
  });

  it('preserves a saved link during image import and supports explicit removal', () => {
    const { form, service } = editor(recipe);
    form.populateForm({ ...recipe, sourceUrl: null } as any);
    expect(form.sourceUrl.value).toBe(link);
    form.sourceUrl.setValue('');
    form.onSubmit();
    expect(service.updateRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 9, sourceUrl: '' }));
  });

  it('keeps manual recipes valid and prevents unsafe imports and saves', () => {
    const { form, service } = editor();
    form.recipeForm.patchValue({ name: 'Soupe', category: 'SOUPE' });
    expect(form.recipeForm.invalid).toBe(true);
    form.ingredients.at(0).patchValue({ name: 'Eau' });
    expect(form.recipeForm.valid).toBe(true);
    form.sourceUrl.setValue('javascript:alert(1)');
    form.onUrlImport();
    form.onSubmit();
    expect(service.smartImportUrl).not.toHaveBeenCalled();
    expect(service.addRecipe).not.toHaveBeenCalled();
  });
});

describe('standalone recipe bookmarks', () => {
  const bookmark = { ...recipe, ingredients: [], description: '', imageUrl: '', basePortionRatio: 0 };

  function dialog(existing?: typeof recipe) {
    const api = {
      addRecipe: vi.fn().mockReturnValue(of(bookmark)),
      updateRecipe: vi.fn().mockReturnValue(of(bookmark)),
      smartImportUrl: vi.fn(),
    };
    const close = vi.fn();
    const injector = Injector.create({ providers: [
      { provide: RecipeService, useValue: api },
      { provide: DynamicDialogRef, useValue: { close } },
      { provide: DynamicDialogConfig, useValue: { data: { recipe: existing } } },
    ] });
    const component = runInInjectionContext(injector, () => new RecipeBookmarkComponent());
    return { component, api, close };
  }

  it('saves a URL alone without analyzing it or requiring category and ingredients', () => {
    const { component, api, close } = dialog();
    component.url.setValue(' youtu.be/abc?t=26#steps ');
    component.save();
    expect(api.smartImportUrl).not.toHaveBeenCalled();
    expect(api.addRecipe).toHaveBeenCalledWith(expect.objectContaining({
      sourceUrl: link, category: 'AUTRE', name: 'youtu.be', ingredients: [],
    }));
    expect(close).toHaveBeenCalledWith(bookmark);
  });

  it('rejects invalid links, keeps failed saves editable and supports retry', () => {
    const { component, api, close } = dialog();
    component.url.setValue('javascript:alert(1)');
    component.save();
    expect(api.addRecipe).not.toHaveBeenCalled();
    api.addRecipe.mockReturnValueOnce(throwError(() => new Error('offline')));
    component.url.setValue('example.org/recettes/soupe-aux-pois?private=123');
    component.save();
    expect(component.failed()).toBe(true);
    expect(component.saving()).toBe(false);
    expect(component.suggestion).toBe('Soupe aux pois');
    expect(close).not.toHaveBeenCalled();
    component.save();
    expect(close).toHaveBeenCalledOnce();
  });

  it('updates the same bookmark, preserving its original category', () => {
    const { component, api } = dialog(bookmark);
    component.title.setValue('  Soupe aux pois  ');
    component.save();
    expect(api.addRecipe).not.toHaveBeenCalled();
    expect(api.updateRecipe).toHaveBeenCalledWith({ ...bookmark, name: 'Soupe aux pois' });
  });

  it('converts a previous link in place without losing the URL or leaving a second entry', () => {
    const { form, service } = editor(bookmark, true);
    expect(form.importing).toBe(true);
    expect(isRecipeBookmark(bookmark as any)).toBe(true);
    form.onUrlImport();
    expect(form.importing).toBe(false);
    form.onSubmit();
    expect(service.addRecipe).not.toHaveBeenCalled();
    expect(service.updateRecipe).toHaveBeenCalledWith(expect.objectContaining({
      id: 9, sourceUrl: link, ingredients: recipe.ingredients,
    }));
    expect(isRecipeBookmark(service.updateRecipe.mock.calls[0][0])).toBe(false);
    expect(isRecipeBookmark({ ...bookmark, description: 'Cuire 20 minutes' } as any)).toBe(false);
  });
});
