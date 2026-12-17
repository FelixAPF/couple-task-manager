import { describe, it, expect } from 'vitest';
import { resolveRevealTier } from './blindbox-tier.utils';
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

  it('keeps cosmetic effects independent of rarity, including combined effects', () => {
    const item = makeItem({
      rarity: customRarities[0],
      overrideEffectType: 'LIGHTNING',
      combineEffects: true,
    });
    expect(resolveRevealTier(item, customRarities)).toBe(1);
    expect(
      resolveRevealTier(item, customRarities, { chancePercent: 2, mostCommonPercent: 65 })
    ).toBe(5);
    const other = makeItem({ rarity: customRarities[4] });
    expect(resolveRevealTier(other, [], { chancePercent: 90, mostCommonPercent: 90 })).toBe(1);
  });

  it('keeps equal and near-equal pulls quiet regardless of rank or group count', () => {
    const item = makeItem({ rarity: customRarities[4] });
    for (const [chancePercent, mostCommonPercent] of [
      [49, 51],
      [2, 2],
      [100, 100],
      [8, 9],
    ]) {
      expect(resolveRevealTier(item, [], { chancePercent, mostCommonPercent })).toBe(1);
    }
  });

  it('handles missing odds, zero weights and differently sized custom collections', () => {
    const item = makeItem({ rarity: customRarities[4] });
    expect(resolveRevealTier(item, [customRarities[4]])).toBe(1);
    expect(resolveRevealTier(item, [], null)).toBe(1);
    expect(resolveRevealTier(item, [], { chancePercent: 0, mostCommonPercent: 100 })).toBe(1);
    expect(resolveRevealTier(undefined)).toBe(1);
    const regular = { ...customRarities[1], defaultDropRate: 19 };
    const special = { ...customRarities[4], defaultDropRate: 1 };
    expect(resolveRevealTier(makeItem({ rarity: special }), [regular, regular, special])).toBe(4);
  });
});
