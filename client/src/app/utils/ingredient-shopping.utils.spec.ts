import { describe, it, expect } from 'vitest';
import {
  cleanIngredientName,
  compileIngredientsFromMeals,
  convertIngredientToShoppingDefaults,
  isMeasurementUnit,
} from './ingredient-shopping.utils';
import { ShoppingPeriod, Store } from '../model/shopping-item';
import { Meal } from '../model/meals';

describe('ingredient-shopping.utils', () => {
  it('cleans legacy xN suffixes from ingredient names', () => {
    expect(cleanIngredientName('Tomates x2')).toBe('Tomates');
    expect(cleanIngredientName('  Huile d’olive  ')).toBe('Huile d’olive');
  });

  it('identifies measurement units vs countable/container units', () => {
    expect(isMeasurementUnit('tbsp')).toBe(true);
    expect(isMeasurementUnit('c. à soupe')).toBe(true);
    expect(isMeasurementUnit('g')).toBe(true);
    expect(isMeasurementUnit('ml')).toBe(true);
    expect(isMeasurementUnit('')).toBe(false);
    expect(isMeasurementUnit('boîte')).toBe(false);
  });

  it('defaults countable ingredients to required quantity', () => {
    const result = convertIngredientToShoppingDefaults({
      name: 'Tomates',
      quantity: 2,
      unit: '',
    });

    expect(result.isMeasured).toBe(false);
    expect(result.cleanName).toBe('Tomates');
    expect(result.suggestedQuantity).toBe(2);
    expect(result.suggestedNote).toBe('');
  });

  it('translates measured ingredients to 1 purchasable item with recipe measurement note', () => {
    const result = convertIngredientToShoppingDefaults({
      name: "Huile d'olive",
      quantity: 1,
      unit: 'tbsp',
    });

    expect(result.isMeasured).toBe(true);
    expect(result.cleanName).toBe("Huile d'olive");
    expect(result.suggestedQuantity).toBe(1);
    expect(result.suggestedNote).toBe('1 tbsp');
  });

  it('rounds up fractional unitless quantities and preserves recipe note', () => {
    const result = convertIngredientToShoppingDefaults({
      name: 'Oignon',
      quantity: 0.5,
      unit: '',
    });

    expect(result.isMeasured).toBe(false);
    expect(result.suggestedQuantity).toBe(1);
    expect(result.suggestedNote).toBe('Recette : 0.5');
  });

  it('compiles and merges ingredients across multiple recipes and resolves stores', () => {
    const day1 = new Date('2026-12-14T12:00:00Z');
    const week1End = new Date('2026-12-20T23:59:59Z').getTime();
    const day8 = new Date('2026-12-22T12:00:00Z');

    const meals: Meal[] = [
      {
        id: 1,
        date: day1,
        location: 'Maison',
        recipe: {
          name: 'Salade',
          ingredients: [
            { name: 'tomates', quantity: 1, unit: '' },
            { name: 'Huile olive', quantity: 1, unit: 'tbsp' },
          ],
        } as any,
      },
      {
        id: 2,
        date: day1,
        location: 'Maison',
        recipe: {
          name: 'Sauce tomate',
          ingredients: [
            { name: 'Tomate', quantity: 1, unit: '' },
            { name: 'Huile olive', quantity: 2, unit: 'tbsp' },
          ],
        } as any,
      },
      {
        id: 3,
        date: day8,
        location: 'Maison',
        recipe: {
          name: 'Pâtes',
          ingredients: [{ name: 'tomate', quantity: 2, unit: '' }],
        } as any,
      },
    ];

    const catalog = {
      tomates: { id: 10, name: 'Tomate', defaultStore: Store.IGA, usageCount: 4 },
    };

    const currentModeRows = compileIngredientsFromMeals(meals, week1End, 'CURRENT_WEEK', catalog);
    const tomatoCurrent = currentModeRows.find((r) => r.name === 'Tomate');
    const oliveCurrent = currentModeRows.find((r) => r.name === 'Huile olive');

    expect(tomatoCurrent?.quantity).toBe(4);
    expect(tomatoCurrent?.store).toBe(Store.IGA);
    expect(tomatoCurrent?.hasRememberedStore).toBe(true);
    expect(oliveCurrent?.quantity).toBe(1);
    expect(oliveCurrent?.note).toBe('1 tbsp + 2 tbsp');

    const splitRows = compileIngredientsFromMeals(meals, week1End, 'AUTO_SPLIT', catalog);
    expect(splitRows.filter((r) => r.name === 'Tomate').length).toBe(2);
    expect(
      splitRows.find((r) => r.name === 'Tomate' && r.period === ShoppingPeriod.CURRENT)?.quantity
    ).toBe(2);
    expect(
      splitRows.find((r) => r.name === 'Tomate' && r.period === ShoppingPeriod.UPCOMING)?.quantity
    ).toBe(2);
  });
});
