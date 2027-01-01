import '@angular/compiler';
import { FormBuilder } from '@angular/forms';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { RecipeCreationComponent } from './recipe-creation/recipe-creation.component';
import { isVideoSource, recipeSource } from './recipe-source';

const link = 'https://youtu.be/abc?t=26#steps';
const recipe = {
  id: 9, name: 'Soupe', category: 'SOUPE', sourceUrl: link,
  ingredients: [{ name: 'Carottes', quantity: 3, unit: '' }],
};

function editor(existing?: typeof recipe) {
  const service = {
    smartImportUrl: vi.fn().mockReturnValue(of({ ...recipe, sourceUrl: 'https://unrelated.example' })),
    addRecipe: vi.fn().mockReturnValue(of(recipe)),
    updateRecipe: vi.fn().mockReturnValue(of(recipe)),
  };
  const form = new RecipeCreationComponent(
    new FormBuilder(), service as any, {} as any, {} as any, { add: vi.fn() } as any,
    { instant: (key: string) => key } as any, { close: vi.fn() } as any,
    { data: { recipe: existing } }, { detectChanges: vi.fn() } as any
  );
  form.ngOnInit();
  return { form, service };
}

describe('recipe sources', () => {
  it('keeps timestamps and only labels known video domains', () => {
    expect(recipeSource(' youtu.be/abc?t=26#steps ')?.href).toBe(link);
    expect(isVideoSource('m.youtube.com')).toBe(true);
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
    expect(form.canBookmark).toBe(true);
    form.ingredients.at(0).patchValue({ quantity: 2 });
    expect(form.canBookmark).toBe(false);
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
