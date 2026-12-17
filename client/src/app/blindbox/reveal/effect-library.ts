import type { BlindBoxCollection, BlindBoxItem, CardEffectType } from '../../model/blind-box.model';
import { resolveRevealTier, type RevealTier } from '../../utils/blindbox-tier.utils';

export const effectLibrary = {
  STANDARD: { label: 'Éclat classique', color: '#e5bb7c' },
  FOIL: { label: 'Argent brossé', color: '#bae0ff' },
  HOLOGRAPHIC: { label: 'Prisme holographique', color: '#68f4fa' },
  RAINBOW_SHIMMER: { label: 'Poussière d’étoiles', color: '#fa91eb' },
  LIGHTNING: { label: 'Orage électrique', color: '#758dff' },
  FLAMES: { label: 'Brasier', color: '#ff722e' },
  FROST_ICE: { label: 'Givre boréal', color: '#8de7ff' },
  COSMIC_VOID: { label: 'Trou noir', color: '#9b84ff' },
  CHERRY_BLOSSOM: { label: 'Fleurs de cerisier', color: '#ffaec9' },
  GOLDEN_LUXURY: { label: 'Or liquide', color: '#ffc047' },
  SHADOW_SMOKE: { label: 'Brume des ombres', color: '#9270cf' },
  BLOOD_MOON: { label: 'Éclipse carmin', color: '#fd4357' },
  NEON_CYBERPUNK: { label: 'Horizon néon', color: '#ff52cb' },
  POISON_TOXIC: { label: 'Venin', color: '#b2fa4a' },
  DIVINE_AURA: { label: 'Auréole céleste', color: '#fff3c3' },
  EARTH_QUAKE: { label: 'Faille volcanique', color: '#ff4b23' },
  WIND_VORTEX: { label: 'Cyclone de jade', color: '#84f9d6' },
  BUBBLE_OCEAN: { label: 'Profondeurs marines', color: '#3dcaff' },
  AMETHYST_CRYSTAL: { label: 'Géode d’améthyste', color: '#cc89ff' },
  MATRIX_GLITCH: { label: 'Pluie de code', color: '#56fc98' },
} satisfies Record<CardEffectType, { label: string; color: string }>;

export const effectChoices = (Object.keys(effectLibrary) as CardEffectType[]).map((value) => ({
  value,
  ...effectLibrary[value],
}));

export function canCombineEffects(item: BlindBoxItem): boolean {
  const base = item.rarity?.effectType;
  const override = item.overrideEffectType;
  return (
    !!base && !!override && base !== override && base !== 'STANDARD' && override !== 'STANDARD'
  );
}

export function resolveEffects(item: BlindBoxItem, tier: RevealTier): CardEffectType[] {
  if (tier < 3) return [];
  const base = item.rarity?.effectType ?? 'STANDARD';
  const override = item.overrideEffectType;
  if (!override) return [base];
  if (item.combineEffects && canCombineEffects(item)) {
    return [base, override];
  }
  return [override];
}

export const durationMs = (tier: RevealTier) => [0, 0, 0, 2200, 3050, 3900][tier];

// For an unsaved edit, replace the previous version of that card before
// grouping weights. Empty rarities do not participate in the draw.
export function previewRevealTier(item: BlindBoxItem, collection: BlindBoxCollection | null) {
  const rates = new Map(collection?.rateOverrides?.map((o) => [o.rarity.id, o.customDropRate]));
  const peers = (collection?.items ?? []).filter((c) => item.id == null || c.id !== item.id);
  const weights = new Map<number, number>();
  for (const card of [...peers, item]) {
    const r = card.rarity;
    if (r?.id != null) weights.set(r.id, rates.get(r.id) ?? r.defaultDropRate);
  }
  if (item.rarity?.id == null) return resolveRevealTier(item);
  const total = [...weights.values()].reduce((n, w) => n + w, 0);
  if (total <= 0) return 1;
  return resolveRevealTier(item, [], {
    chancePercent: (100 * (weights.get(item.rarity.id) ?? 0)) / total,
    mostCommonPercent: (100 * Math.max(...weights.values())) / total,
  });
}
