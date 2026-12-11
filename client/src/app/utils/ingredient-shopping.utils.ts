import { Ingredient } from '../model/recipes';

export interface IngredientShoppingDefaults {
  cleanName: string;
  suggestedQuantity: number;
  suggestedNote: string;
  isMeasured: boolean;
  recipeSummary: string;
}

const MEASUREMENT_UNITS = new Set([
  'g', 'gr', 'gram', 'grams', 'gramme', 'grammes',
  'kg', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes',
  'mg',
  'ml', 'cl', 'dl', 'l', 'litre', 'litres', 'liter', 'liters',
  'oz', 'once', 'onces', 'ounce', 'ounces',
  'lb', 'lbs', 'livre', 'livres', 'pound', 'pounds',
  'tbsp', 'tsp', 'tablespoon', 'tablespoons', 'teaspoon', 'teaspoons',
  'c. à soupe', 'c. a soupe', 'c.à.s', 'c.a.s', 'cas', 'cuillère à soupe', 'cuillères à soupe',
  'c. à thé', 'c. a the', 'c.à.t', 'c.a.t', 'cat', 'cuillère à thé', 'cuillères à thé',
  'c. à café', 'c. a cafe', 'cuillère à café', 'cuillères à café',
  'tasse', 'tasses', 'cup', 'cups',
  'pincée', 'pincées', 'pincee', 'pincees', 'pinch', 'pinches', 'dash', 'dashes',
  'goutte', 'gouttes', 'drop', 'drops', 'filet', 'trait',
  'branche', 'branches', 'sprig', 'sprigs', 'feuille', 'feuilles',
  'gousse', 'gousses', 'clove', 'cloves',
]);

export function cleanIngredientName(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/\u00A0/g, ' ')
    .replace(/\s+x\d+(?:[.,]\d+)?$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isMeasurementUnit(unit?: string | null): boolean {
  if (!unit) return false;
  const normalized = unit
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\.$/, '')
    .trim();
  if (!normalized) return false;
  if (MEASUREMENT_UNITS.has(normalized)) return true;

  // Handle variants like "c. à s." or "c. à t."
  if (/^c\.?\s*[àa]\s*(s|soupe|t|th[ée]|caf[ée])\.?$/i.test(normalized)) {
    return true;
  }
  return false;
}

export function formatQuantityNumber(qty?: number | null): string {
  if (qty === null || qty === undefined || qty <= 0) return '';
  return qty % 1 === 0 ? qty.toString() : parseFloat(qty.toFixed(2)).toString();
}

export function convertIngredientToShoppingDefaults(
  ingredient: Ingredient
): IngredientShoppingDefaults {
  const cleanName = cleanIngredientName(ingredient.name);
  const rawQty = ingredient.quantity && ingredient.quantity > 0 ? ingredient.quantity : 1;
  const unit = (ingredient.unit || '').trim();
  const measured = isMeasurementUnit(unit);
  const qtyLabel = formatQuantityNumber(rawQty);

  const recipeSummary = [qtyLabel, unit, cleanName]
    .filter(Boolean)
    .join(' ')
    .trim();

  if (measured) {
    // Measured ingredients (e.g. 1 tbsp olive oil, 250 g flour) translate to buying 1 package/bottle,
    // while keeping the recipe measurement as a helpful shopping note.
    const suggestedNote = [qtyLabel, unit].filter(Boolean).join(' ').trim();
    return {
      cleanName,
      suggestedQuantity: 1,
      suggestedNote,
      isMeasured: true,
      recipeSummary,
    };
  }

  // Countable or container ingredients (e.g. 2 tomatoes, 2 cans) default to the required quantity rounded up.
  const suggestedQuantity = Math.max(1, Math.ceil(rawQty));
  const isFractional = rawQty !== suggestedQuantity;
  const suggestedNote = unit
    ? [qtyLabel, unit].filter(Boolean).join(' ').trim()
    : isFractional
      ? `Recette : ${qtyLabel}`
      : '';

  return {
    cleanName,
    suggestedQuantity,
    suggestedNote,
    isMeasured: false,
    recipeSummary,
  };
}
