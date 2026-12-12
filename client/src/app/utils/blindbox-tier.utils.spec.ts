import { describe, it, expect } from 'vitest';
import { getRevealTierMeta, resolveRevealTier } from './blindbox-tier.utils';
import { BlindBoxItem } from '../model/blind-box.model';

function makeItem(partial: Partial<BlindBoxItem>): BlindBoxItem {
  return {
    itemNumber: 1,
    name: 'Test',
    ...partial,
  };
}

describe('blindbox-tier.utils', () => {
  it('classifies tiers progressively from standard to mythic', () => {
    expect(
      resolveRevealTier(
        makeItem({
          rarity: {
            name: 'Common',
            borderColor: '#94a3b8',
            badgeColor: '#64748b',
            effectType: 'STANDARD',
            defaultDropRate: 60,
            displayOrder: 1,
          },
        })
      )
    ).toBe(1);

    expect(
      resolveRevealTier(
        makeItem({
          rarity: {
            name: 'Rare',
            borderColor: '#3b82f6',
            badgeColor: '#2563eb',
            effectType: 'FOIL',
            defaultDropRate: 30,
            displayOrder: 2,
          },
        })
      )
    ).toBe(2);

    expect(
      resolveRevealTier(
        makeItem({
          rarity: {
            name: 'Epic',
            borderColor: '#a855f7',
            badgeColor: '#9333ea',
            effectType: 'HOLOGRAPHIC',
            defaultDropRate: 15,
            displayOrder: 3,
          },
        })
      )
    ).toBe(3);

    expect(
      resolveRevealTier(
        makeItem({
          rarity: {
            name: 'Legendary',
            borderColor: '#ffd166',
            badgeColor: '#f59e0b',
            effectType: 'GOLDEN_LUXURY',
            defaultDropRate: 6,
            displayOrder: 4,
          },
        })
      )
    ).toBe(4);

    expect(
      resolveRevealTier(
        makeItem({
          rarity: {
            name: 'Mythic',
            borderColor: '#c084fc',
            badgeColor: '#7c3aed',
            effectType: 'COSMIC_VOID',
            defaultDropRate: 2,
            displayOrder: 5,
          },
        })
      )
    ).toBe(5);
  });

  it('promotes combined effects or override effects to higher tiers', () => {
    const combined = makeItem({
      combineEffects: true,
      rarity: {
        name: 'Common',
        borderColor: '#fff',
        badgeColor: '#000',
        effectType: 'STANDARD',
        defaultDropRate: 60,
        displayOrder: 1,
      },
    });
    expect(resolveRevealTier(combined)).toBe(5);
    expect(getRevealTierMeta(5).code).toBe('mythic');
  });
});
