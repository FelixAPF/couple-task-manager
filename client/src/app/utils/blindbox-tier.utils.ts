import {
  BlindBoxItem,
  BlindBoxRarity,
  CardEffectType,
} from '../model/blind-box.model';

export type RevealTier = 1 | 2 | 3 | 4 | 5;

export interface RevealTierMeta {
  tier: RevealTier;
  code: 'tier-1' | 'tier-2' | 'tier-3' | 'tier-4' | 'tier-5';
  suspenseHint: string;
  particleCount: number;
  confettiTotal: number;
}

/**
 * Computes a 1..5 visual intensity tier dynamically from the item's rarity
 * relative to all rarities present in the collection (by drop rate & displayOrder),
 * with a fallback when the full rarity list isn't available.
 */
export function resolveRevealTier(
  item: BlindBoxItem | null | undefined,
  collectionRarities: BlindBoxRarity[] = []
): RevealTier {
  if (!item) return 1;

  const rarity = item.rarity;
  const distinctRarities = collectDistinctRarities(collectionRarities, rarity);

  let tier: RevealTier;
  if (distinctRarities.length >= 2 && rarity) {
    // Sort most common -> rarest (higher dropRate first, then lower displayOrder first)
    const sorted = [...distinctRarities].sort((a, b) => {
      const rateDiff = (b.defaultDropRate ?? 100) - (a.defaultDropRate ?? 100);
      if (Math.abs(rateDiff) > 0.0001) return rateDiff;
      return (a.displayOrder ?? 0) - (b.displayOrder ?? 0);
    });

    const idx = sorted.findIndex((r) =>
      rarity.id != null && r.id != null
        ? r.id === rarity.id
        : r.name === rarity.name
    );

    if (idx === -1) {
      tier = fallbackTierFromDropRateAndEffect(item);
    } else {
      const ratio = idx / (sorted.length - 1);
      if (idx === sorted.length - 1 || (rarity.defaultDropRate ?? 100) <= 3) {
        tier = 5;
      } else if (ratio >= 0.7 || (rarity.defaultDropRate ?? 100) <= 10) {
        tier = 4;
      } else if (ratio >= 0.45) {
        tier = 3;
      } else if (ratio >= 0.2) {
        tier = 2;
      } else {
        tier = 1;
      }
    }
  } else {
    tier = fallbackTierFromDropRateAndEffect(item);
  }

  // Combined or overridden special effects boost intensity by 1 step (max 5)
  const hasOverride =
    item.overrideEffectType && item.overrideEffectType !== 'STANDARD';
  if ((item.combineEffects || hasOverride) && tier < 5) {
    tier = (tier + 1) as RevealTier;
  }

  return tier;
}

function collectDistinctRarities(
  collectionRarities: BlindBoxRarity[],
  itemRarity?: BlindBoxRarity
): BlindBoxRarity[] {
  const byKey = new Map<string, BlindBoxRarity>();
  for (const r of collectionRarities) {
    if (!r) continue;
    const key = r.id != null ? `id:${r.id}` : `name:${r.name}`;
    if (!byKey.has(key)) byKey.set(key, r);
  }
  if (itemRarity) {
    const key =
      itemRarity.id != null ? `id:${itemRarity.id}` : `name:${itemRarity.name}`;
    if (!byKey.has(key)) byKey.set(key, itemRarity);
  }
  return Array.from(byKey.values());
}

function fallbackTierFromDropRateAndEffect(item: BlindBoxItem): RevealTier {
  const dropRate = item.rarity?.defaultDropRate ?? 100;
  const eff: CardEffectType =
    item.overrideEffectType && item.overrideEffectType !== 'STANDARD'
      ? item.overrideEffectType
      : item.rarity?.effectType ?? 'STANDARD';

  if (dropRate > 0 && dropRate <= 3) return 5;
  if (dropRate > 0 && dropRate <= 10) return 4;
  if (dropRate > 0 && dropRate <= 25) return 3;
  if (dropRate > 0 && dropRate <= 45) return 2;
  return eff !== 'STANDARD' ? 3 : 1;
}

export function getRevealTierMeta(tier: RevealTier): RevealTierMeta {
  switch (tier) {
    case 5:
      return {
        tier: 5,
        code: 'tier-5',
        suspenseHint: '✦ Surcharge d’énergie détectée — Touchez ! ✦',
        particleCount: 22,
        confettiTotal: 220,
      };
    case 4:
      return {
        tier: 4,
        code: 'tier-4',
        suspenseHint: '✦ Aura intense détectée — Touchez ! ✦',
        particleCount: 16,
        confettiTotal: 165,
      };
    case 3:
      return {
        tier: 3,
        code: 'tier-3',
        suspenseHint: 'Forte résonance — Touchez la carte',
        particleCount: 10,
        confettiTotal: 110,
      };
    case 2:
      return {
        tier: 2,
        code: 'tier-2',
        suspenseHint: 'Lueur inhabituelle — Touchez la carte',
        particleCount: 6,
        confettiTotal: 75,
      };
    case 1:
    default:
      return {
        tier: 1,
        code: 'tier-1',
        suspenseHint: 'Énergie scellée — Touchez pour révéler',
        particleCount: 0,
        confettiTotal: 45,
      };
  }
}
