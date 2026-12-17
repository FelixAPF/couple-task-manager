import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { BlindBoxAdminComponent } from '../../admin/blind-box-admin/blind-box-admin.component';
import { AdminService } from '../../service/admin.service';
import { BlindBoxService } from '../../service/blind-box.service';
import { FileService } from '../../service/file-upload.service';
import { HouseholdService } from '../../service/household.service';
import { SoundService } from '../../service/sound.service';
import type { BlindBoxItem, BlindBoxRarity } from '../../model/blind-box.model';
import { effectChoices, previewRevealTier, resolveEffects } from './effect-library';

const rarity: BlindBoxRarity = {
  id: 10,
  name: 'Moon',
  borderColor: '#010203',
  badgeColor: '#040506',
  defaultDropRate: 50,
  displayOrder: 1,
  effectType: 'FLAMES',
};
const card: BlindBoxItem = { id: 1, name: 'Lake', itemNumber: 12, rarity };

it('keeps all 20 effects dormant for both low tiers, even in combination', () => {
  expect(new Set(effectChoices.map((choice) => choice.value)).size).toBe(20);
  for (const { value } of effectChoices) {
    const combined = { ...card, overrideEffectType: value, combineEffects: true };
    expect(resolveEffects(combined, 1)).toEqual([]);
    expect(resolveEffects(combined, 2)).toEqual([]);
    expect(resolveEffects({ ...card, overrideEffectType: value }, 3)).toEqual([value]);
  }
});

it('inherits, replaces or layers the selected effects without doubling the same one', () => {
  expect(resolveEffects(card, 4)).toEqual(['FLAMES']);
  const combined = { ...card, combineEffects: true };
  expect(resolveEffects({ ...combined, overrideEffectType: 'FLAMES' }, 4)).toEqual(['FLAMES']);
  expect(resolveEffects({ ...combined, overrideEffectType: 'FROST_ICE' }, 5)).toEqual([
    'FLAMES',
    'FROST_ICE',
  ]);
  expect(resolveEffects({ ...combined, overrideEffectType: 'STANDARD' }, 4)).toEqual(['STANDARD']);
  expect(resolveEffects({ ...combined, overrideEffectType: null }, 5)).toEqual(['FLAMES']);
});

it('previews collection weights once per non-empty rank and respects edits', () => {
  const other = { ...card, id: 2, rarity: { ...rarity, id: 20 } };
  const collection = { name: 'Night', items: [card, other, { ...other, id: 3 }] };
  expect(previewRevealTier(card, collection)).toBe(1);
  const custom = { ...collection, rateOverrides: [{ rarity, customDropRate: 2 }] };
  expect(previewRevealTier(card, custom)).toBe(4);
  expect(previewRevealTier({ ...card, rarity: other.rarity }, custom)).toBe(1);
  expect(previewRevealTier(card, { ...custom, items: [card] })).toBe(1);
});

it('stages the gallery choice and sends it only on save for ranks and cards', () => {
  const api = { saveRarity: vi.fn(() => of({})), saveItem: vi.fn(() => of({})) };
  const injector = Injector.create({
    providers: [
      { provide: BlindBoxService, useValue: api },
      { provide: MessageService, useValue: { add: vi.fn() } },
      ...[ConfirmationService, AdminService, HouseholdService, FileService, SoundService].map(
        (provide) => ({ provide, useValue: {} })
      ),
    ],
  });
  const admin = runInInjectionContext(injector, () => new BlindBoxAdminComponent());
  vi.spyOn(admin, 'loadAllData').mockImplementation(() => {});
  vi.spyOn(admin, 'loadCollections').mockImplementation(() => {});
  admin.openEditRarity(rarity);
  admin.openEffectsShowcase('rarity');
  admin.selectShowcaseEffect('BUBBLE_OCEAN');
  expect(admin.previewEffects).toEqual(['BUBBLE_OCEAN']);
  admin.useShowcaseEffect();
  expect(rarity.effectType).toBe('FLAMES');
  expect(api.saveRarity).not.toHaveBeenCalled();
  admin.saveRarity();
  expect(api.saveRarity).toHaveBeenCalledWith(
    expect.objectContaining({ effectType: 'BUBBLE_OCEAN' })
  );
  admin.activeCollection = { id: 3, name: 'Night', items: [card] };
  admin.openEditItem(card);
  admin.editingItem.combineEffects = true;
  admin.openEffectsShowcase('item');
  admin.selectShowcaseEffect('AMETHYST_CRYSTAL');
  expect(admin.previewEffects).toEqual(['FLAMES', 'AMETHYST_CRYSTAL']);
  admin.useShowcaseEffect();
  expect(api.saveItem).not.toHaveBeenCalled();
  admin.saveItem();
  expect(api.saveItem).toHaveBeenCalledWith(
    expect.objectContaining({ overrideEffectType: 'AMETHYST_CRYSTAL', combineEffects: true })
  );
  admin.openPreview(admin.editingItem);
  expect(admin.previewEffects).toEqual([]);
});
