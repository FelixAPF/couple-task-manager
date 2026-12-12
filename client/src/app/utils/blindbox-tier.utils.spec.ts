import { describe, it, expect } from 'vitest';
import { getRevealTierMeta, resolveRevealTier } from './blindbox-tier.utils';
import { BlindBoxItem, BlindBoxRarity } from '../model/blind-box.model';

function makeItem(partial: Partial<BlindBoxItem>): BlindBoxItem {
  return {
    itemNumber: 1,
    name: 'Test',
    ...partial,
  };
}

describe('blindbox-tier.utils', () => {
  const customRarities: BlindBoxRarity[] = [
    {
      id: 1,
      name: 'Genin',
      borderColor: '#94a3b8',
      badgeColor: '#64748b',
      effectType: 'STANDARD',
      defaultDropRate: 55,
      displayOrder: 1,
    },
    {
      id: 2,
      name: 'Chunin',
      borderColor: '#3b82f6',
      badgeColor: '#2563eb',
      effectType: 'FOIL',
      defaultDropRate: 25,
      displayOrder: 2,
    },
    {
      id: 3,
      name: 'Jonin',
      borderColor: '#a855f7',
      badgeColor: '#9333ea',
      effectType: 'HOLOGRAPHIC',
      defaultDropRate: 12,
      displayOrder: 3,
    },
    {
      id: 4,
      name: 'Kage',
      borderColor: '#ffd166',
      badgeColor: '#f59e0b',
      effectType: 'FLAMES',
      defaultDropRate: 6,
      displayOrder: 4,
    },
    {
      id: 5,
      name: 'Akatsuki',
      borderColor: '#ef4444',
      badgeColor: '#dc2626',
      effectType: 'COSMIC_VOID',
      defaultDropRate: 2,
      displayOrder: 5,
    },
  ];

  it('ranks custom dynamic rarities progressively from 1 to 5', () => {
    expect(resolveRevealTier(makeItem({ rarity: customRarities[0] }), customRarities)).toBe(1);
    expect(resolveRevealTier(makeItem({ rarity: customRarities[1] }), customRarities)).toBe(2);
    expect(resolveRevealTier(makeItem({ rarity: customRarities[2] }), customRarities)).toBe(3);
    expect(resolveRevealTier(makeItem({ rarity: customRarities[3] }), customRarities)).toBe(4);
    expect(resolveRevealTier(makeItem({ rarity: customRarities[4] }), customRarities)).toBe(5);
  });

  it('boosts intensity when item has combineEffects or overrideEffectType', () => {
    const boosted = makeItem({
      rarity: customRarities[0],
      overrideEffectType: 'LIGHTNING',
    });
    expect(resolveRevealTier(boosted, customRarities)).toBe(2);
    expect(getRevealTierMeta(5).code).toBe('tier-5');
  });
});
