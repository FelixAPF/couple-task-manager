import type { BlindBoxItem, BlindBoxRarity, RarityOdds } from '../model/blind-box.model';

export type RevealTier = 1 | 2 | 3 | 4 | 5;

// Only the two highest intensities produce a celebration. A card's artwork,
// name, effect override and position in the admin list never change its odds.
export function resolveRevealTier(
  item: BlindBoxItem | null | undefined,
  collection: BlindBoxRarity[] = [],
  odds?: RarityOdds | null
): RevealTier {
  if (!item?.rarity) return 1;
  // Older servers omit odds. A null result means there was no valid distribution.
  const rates = odds === undefined ? estimateOdds(item.rarity, collection) : odds;
  if (!rates) return 1;
  const { chancePercent: chance, mostCommonPercent: peak } = rates;
  if (!(chance > 0 && peak >= chance && peak <= 100)) return 1;

  // A 49/51 box should feel quiet on both sides, as should equal-weight
  // collections with dozens of categories and tiny individual percentages.
  const relative = chance / peak;
  if (chance <= 3 && relative <= 0.1) return 5;
  if (chance <= 8 && relative <= 0.25) return 4;
  if (chance <= 18 && relative <= 0.4) return 3;
  return relative <= 0.6 ? 2 : 1;
}

function estimateOdds(rarity: BlindBoxRarity, collection: BlindBoxRarity[]): RarityOdds | null {
  const rate = rarity.defaultDropRate;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  if (!collection.length) return { chancePercent: rate, mostCommonPercent: 100 };

  const weights = new Map<number | string, number>();
  for (const entry of [...collection, rarity]) {
    if (entry?.defaultDropRate > 0) weights.set(entry.id ?? entry.name, entry.defaultDropRate);
  }
  const values = [...weights.values()];
  const total = values.reduce((sum, weight) => sum + weight, 0);
  return {
    chancePercent: (100 * rate) / total,
    mostCommonPercent: (100 * Math.max(...values)) / total,
  };
}
