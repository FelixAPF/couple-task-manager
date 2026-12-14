import { Ingredient } from '../model/recipes';
import { Meal } from '../model/meals';
import { GrocerySuggestion, ShoppingPeriod, Store } from '../model/shopping-item';
import { GroceryBatchPeriodMode } from '../model/household';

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

export interface CompiledShoppingRow {
  key: string;
  selected: boolean;
  name: string;
  rawName: string;
  store: Store;
  quantity: number;
  note: string;
  period: ShoppingPeriod;
  isMeasured: boolean;
  hasRememberedStore: boolean;
  recipes: string[];
  notesList: string[];
}

export function toIngredientSkeletonKey(raw?: string | null): string {
  const cleaned = cleanIngredientName(raw);
  if (!cleaned) return '';

  const normalized = cleaned
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return '';

  const collapsed = normalized.replace(/([a-z])\1+/g, '$1');
  return collapsed
    .split(' ')
    .filter(Boolean)
    .map((token) =>
      token.length > 3 && (token.endsWith('s') || token.endsWith('x'))
        ? token.slice(0, -1)
        : token
    )
    .join(' ');
}

export function compileIngredientsFromMeals(
  meals: Meal[],
  weekOneEndTimestamp: number,
  periodMode: GroceryBatchPeriodMode | 'UPCOMING_ALL',
  catalogMatches: Record<string, GrocerySuggestion> = {}
): CompiledShoppingRow[] {
  const rowsByKey = new Map<string, CompiledShoppingRow>();

  for (const meal of meals) {
    const recipe = meal?.recipe;
    const ingredients = recipe?.ingredients || [];
    if (ingredients.length === 0) continue;

    const mealTime = meal.date ? new Date(meal.date).getTime() : 0;
    let period: ShoppingPeriod = ShoppingPeriod.CURRENT;
    if (periodMode === 'UPCOMING_ALL') {
      period = ShoppingPeriod.UPCOMING;
    } else if (periodMode === 'AUTO_SPLIT') {
      period =
        mealTime > weekOneEndTimestamp
          ? ShoppingPeriod.UPCOMING
          : ShoppingPeriod.CURRENT;
    }

    for (const ing of ingredients) {
      const defaults = convertIngredientToShoppingDefaults(ing);
      if (!defaults.cleanName) continue;

      const match =
        catalogMatches[defaults.cleanName] ||
        catalogMatches[ing.name] ||
        findCatalogMatchBySkeleton(catalogMatches, defaults.cleanName);

      const displayName = match?.name || defaults.cleanName;
      const skeleton = toIngredientSkeletonKey(displayName);
      if (!skeleton) continue;

      const mapKey = `${skeleton}__${period}`;
      const rememberedStore = match?.defaultStore || Store.AUTRE;
      const hasRemembered = Boolean(match?.defaultStore && match.defaultStore !== Store.AUTRE);

      const existing = rowsByKey.get(mapKey);
      if (existing) {
        if (!defaults.isMeasured && !existing.isMeasured) {
          existing.quantity += defaults.suggestedQuantity;
        } else if (!defaults.isMeasured && existing.isMeasured) {
          existing.quantity = Math.max(1, defaults.suggestedQuantity);
          existing.isMeasured = false;
        }

        if (defaults.suggestedNote && !existing.notesList.includes(defaults.suggestedNote)) {
          existing.notesList.push(defaults.suggestedNote);
          existing.note = existing.notesList.join(' + ');
        }
        if (recipe.name && !existing.recipes.includes(recipe.name)) {
          existing.recipes.push(recipe.name);
        }
        if (!existing.hasRememberedStore && hasRemembered) {
          existing.store = rememberedStore;
          existing.hasRememberedStore = true;
        }
      } else {
        const notesList = defaults.suggestedNote ? [defaults.suggestedNote] : [];
        rowsByKey.set(mapKey, {
          key: mapKey,
          selected: true,
          name: displayName,
          rawName: defaults.cleanName,
          store: rememberedStore,
          quantity: defaults.suggestedQuantity,
          note: notesList.join(' + '),
          period,
          isMeasured: defaults.isMeasured,
          hasRememberedStore: hasRemembered,
          recipes: recipe.name ? [recipe.name] : [],
          notesList,
        });
      }
    }
  }

  return Array.from(rowsByKey.values()).sort((a, b) => {
    if (a.period !== b.period) {
      return a.period === ShoppingPeriod.CURRENT ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'fr');
  });
}

function findCatalogMatchBySkeleton(
  catalogMatches: Record<string, GrocerySuggestion>,
  targetName: string
): GrocerySuggestion | undefined {
  const targetSkel = toIngredientSkeletonKey(targetName);
  if (!targetSkel) return undefined;
  for (const [k, v] of Object.entries(catalogMatches)) {
    if (toIngredientSkeletonKey(k) === targetSkel || toIngredientSkeletonKey(v?.name) === targetSkel) {
      return v;
    }
  }
  return undefined;
}
