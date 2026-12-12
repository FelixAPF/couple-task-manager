import { BlindBoxItem, CardEffectType } from '../model/blind-box.model';

export type RevealTier = 1 | 2 | 3 | 4 | 5;

export interface RevealTierMeta {
  tier: RevealTier;
  code: 'common' | 'rare' | 'epic' | 'legendary' | 'mythic';
  label: string;
  suspenseHint: string;
  particleCount: number;
  confettiTotal: number;
}

const MYTHIC_EFFECTS = new Set<CardEffectType>([
  'COSMIC_VOID',
  'DIVINE_AURA',
  'RAINBOW_SHIMMER',
  'MATRIX_GLITCH',
]);

const LEGENDARY_EFFECTS = new Set<CardEffectType>([
  'GOLDEN_LUXURY',
  'FLAMES',
  'LIGHTNING',
  'FROST_ICE',
  'BLOOD_MOON',
  'SHADOW_SMOKE',
]);

const EPIC_EFFECTS = new Set<CardEffectType>([
  'HOLOGRAPHIC',
  'AMETHYST_CRYSTAL',
  'CHERRY_BLOSSOM',
  'POISON_TOXIC',
  'EARTH_QUAKE',
  'NEON_CYBERPUNK',
]);

const RARE_EFFECTS = new Set<CardEffectType>([
  'FOIL',
  'WIND_VORTEX',
  'BUBBLE_OCEAN',
]);

/**
 * Classifies a pulled BlindBoxItem into a 1..5 Hearthstone-style cinematic intensity tier
 * based on combined effects, effect type, and drop rate.
 */
export function resolveRevealTier(item: BlindBoxItem | null | undefined): RevealTier {
  if (!item) return 1;

  const override = item.overrideEffectType;
  const rarityEffect = item.rarity?.effectType ?? 'STANDARD';
  const effectiveEffect: CardEffectType =
    override && override !== 'STANDARD' ? override : rarityEffect;
  const dropRate = item.rarity?.defaultDropRate ?? 100;

  if (
    item.combineEffects ||
    MYTHIC_EFFECTS.has(effectiveEffect) ||
    (dropRate > 0 && dropRate <= 3)
  ) {
    return 5;
  }

  if (
    LEGENDARY_EFFECTS.has(effectiveEffect) ||
    (dropRate > 0 && dropRate <= 10)
  ) {
    return 4;
  }

  if (
    EPIC_EFFECTS.has(effectiveEffect) ||
    (dropRate > 0 && dropRate <= 25)
  ) {
    return 3;
  }

  if (
    RARE_EFFECTS.has(effectiveEffect) ||
    (dropRate > 0 && dropRate <= 45)
  ) {
    return 2;
  }

  return 1;
}

export function getRevealTierMeta(tier: RevealTier): RevealTierMeta {
  switch (tier) {
    case 5:
      return {
        tier: 5,
        code: 'mythic',
        label: '✦ MYTHIQUE ✦',
        suspenseHint: '✦ ANOMALIE MYTHIQUE DÉTECTÉE — TOUCHEZ ! ✦',
        particleCount: 22,
        confettiTotal: 220,
      };
    case 4:
      return {
        tier: 4,
        code: 'legendary',
        label: '✦ LÉGENDAIRE ✦',
        suspenseHint: '✦ ÉNERGIE LÉGENDAIRE DÉTECTÉE — TOUCHEZ ! ✦',
        particleCount: 16,
        confettiTotal: 165,
      };
    case 3:
      return {
        tier: 3,
        code: 'epic',
        label: '✦ ÉPIQUE ✦',
        suspenseHint: 'Aura épique détectée — Touchez la carte',
        particleCount: 10,
        confettiTotal: 110,
      };
    case 2:
      return {
        tier: 2,
        code: 'rare',
        label: '✦ RARE ✦',
        suspenseHint: 'Lueur rare détectée — Touchez la carte',
        particleCount: 6,
        confettiTotal: 75,
      };
    case 1:
    default:
      return {
        tier: 1,
        code: 'common',
        label: 'COMMUNE',
        suspenseHint: 'Énergie scellée — Touchez pour révéler',
        particleCount: 0,
        confettiTotal: 45,
      };
  }
}
