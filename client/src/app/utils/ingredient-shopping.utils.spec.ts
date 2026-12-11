import { describe, it, expect } from 'vitest';
import {
  cleanIngredientName,
  convertIngredientToShoppingDefaults,
  isMeasurementUnit,
} from './ingredient-shopping.utils';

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
});
