import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { of, Subject } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { BlindBoxAdminComponent } from '../../admin/blind-box-admin/blind-box-admin.component';
import { AdminService } from '../../service/admin.service';
import { BlindBoxService } from '../../service/blind-box.service';
import { FileService } from '../../service/file-upload.service';
import { OfflineStateService } from '../../service/offline-state.service';
import { HouseholdService } from '../../service/household.service';
import { SoundService } from '../../service/sound.service';
import type { BlindBoxItem, BlindBoxRarity, BlindBoxItemSave } from '../../model/blind-box.model';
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

function setupAdmin() {
  const sound = { playKeyAdded: vi.fn(), playRaritySound: vi.fn(() => true), stopRaritySound: vi.fn() };
  let stored = card;
  const api = {
    updateItemRarity: vi.fn(() => of<void>(undefined)),
    saveKey: vi.fn(key => of(key)),
    grantKey: vi.fn(() => of(undefined)),
    saveRarity: vi.fn((rank: BlindBoxRarity) => of(rank)),
    saveItem: vi.fn((payload: BlindBoxItemSave) => {
      stored = {
        ...card,
        overrideEffectType: payload.overrideEffectType,
        combineEffects: payload.combineEffects,
      };
      return of(stored);
    }),
    getAdminCollections: vi.fn(() => of([{ id: 3, name: 'Night', items: [stored] }])),
  };
  const injector = Injector.create({
    providers: [
      { provide: OfflineStateService, useValue: {} },
      { provide: BlindBoxService, useValue: api },
      { provide: MessageService, useValue: { add: vi.fn() } },
      { provide: SoundService, useValue: sound },
      ...[ConfirmationService, AdminService, HouseholdService, FileService].map(
        (provide) => ({ provide, useValue: {} })
      ),
    ],
  });
  const admin = runInInjectionContext(injector, () => new BlindBoxAdminComponent());
  vi.spyOn(admin, 'loadAllData').mockImplementation(() => {});
  return { api, admin, sound };
}

it('stages the gallery choice and sends it only on save for ranks and cards', () => {
  const { api, admin } = setupAdmin();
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

it('saves cherry blossoms without sending the rest of the collection and reopens the saved choice', () => {
  const { api, admin } = setupAdmin();
  const collection = {
    id: 3,
    name: 'Night',
    items: [card, { ...card, id: 2, imageUrl: 'large'.repeat(10000) }],
  };
  admin.activeCollection = collection;
  admin.openEditItem(card);
  admin.openEffectsShowcase('item');
  admin.selectShowcaseEffect('CHERRY_BLOSSOM');
  admin.useShowcaseEffect();
  admin.saveItem();
  const [payload] = api.saveItem.mock.calls[0];
  expect(payload).toMatchObject({
    id: card.id,
    collection: { id: 3 },
    rarity: { id: rarity.id },
    overrideEffectType: 'CHERRY_BLOSSOM',
    combineEffects: false,
  });
  expect(payload.collection).toEqual({ id: 3 });
  expect(payload.rarity).toEqual({ id: rarity.id });
  expect(admin.showItemDialog).toBe(false);
  expect(admin.itemSaveError()).toBe('');
  admin.openEditItem(admin.activeCollection!.items![0]);
  expect(admin.editingItem.overrideEffectType).toBe('CHERRY_BLOSSOM');
  admin.editingItem.overrideEffectType = null;
  admin.saveItem();
  expect(api.saveItem.mock.calls[1][0].overrideEffectType).toBeNull();
});

it('shows a failed save inline, preserves the draft and permits a retry', () => {
  const { api, admin } = setupAdmin();
  admin.activeCollection = { id: 3, name: 'Night', items: [card] };
  admin.openEditItem({ ...card, overrideEffectType: 'CHERRY_BLOSSOM' });
  const pending = new Subject<BlindBoxItem>();
  api.saveItem.mockReturnValueOnce(pending);
  admin.saveItem();
  admin.saveItem();
  expect(api.saveItem).toHaveBeenCalledTimes(1);
  expect(admin.savingItem()).toBe(true);
  pending.error({ status: 500, error: { message: 'private server detail' } });
  expect(admin.itemSaveError()).toContain('HTTP 500');
  expect(admin.itemSaveError()).not.toContain('private server detail');
  expect(admin.savingItem()).toBe(false);
  expect(admin.showItemDialog).toBe(true);
  expect(admin.editingItem.overrideEffectType).toBe('CHERRY_BLOSSOM');
  admin.saveItem();
  expect(admin.showItemDialog).toBe(false);
  expect(admin.itemSaveError()).toBe('');
});

it('explains missing card fields and unconfirmed effect saves', () => {
  const { api, admin } = setupAdmin();
  admin.activeCollection = { id: 3, name: 'Night', items: [card] };
  admin.openEditItem({ ...card, name: '', overrideEffectType: 'CHERRY_BLOSSOM' });
  admin.saveItem();
  expect(api.saveItem).not.toHaveBeenCalled();
  expect(admin.itemSaveError()).toContain('nom');
  admin.editingItem.name = card.name;
  api.saveItem.mockReturnValueOnce(of(card));
  admin.saveItem();
  expect(admin.itemSaveError()).toContain('confirmé');
  expect(admin.showItemDialog).toBe(true);
});

it('unlocks the editor if the server never confirms the save', () => {
  vi.useFakeTimers();
  try {
    const { api, admin } = setupAdmin();
    admin.activeCollection = { id: 3, name: 'Night', items: [card] };
    admin.openEditItem({ ...card, overrideEffectType: 'CHERRY_BLOSSOM' });
    api.saveItem.mockReturnValueOnce(new Subject<BlindBoxItem>());
    admin.saveItem();
    vi.advanceTimersByTime(30_000);
    expect(admin.itemSaveError()).toContain('ne répond pas');
    expect(admin.savingItem()).toBe(false);
    expect(admin.showItemDialog).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('auditions sounds in the rarity draft and verifies the saved ID', () => {
  const { admin, api, sound } = setupAdmin();
  admin.openEditRarity(rarity);
  admin.previewSound();
  expect(sound.playRaritySound).toHaveBeenCalledWith('RANK_1', 4, true, expect.any(Function));
  expect(admin.editingRarity.revealSound).toBeUndefined();
  admin.previewSound(1);
  expect(admin.editingRarity.revealSound).toBe('RANK_1');
  expect(api.saveRarity).not.toHaveBeenCalled();
  expect(rarity.revealSound).toBeUndefined();
  admin.previewSound(-1);
  expect(admin.editingRarity.revealSound).toBe('CROWN');
  api.saveRarity.mockReturnValueOnce(of(rarity));
  admin.saveRarity();
  expect(admin.showRarityDialog).toBe(true);
  expect(admin.raritySaveError()).toContain('confirmé');
  admin.saveRarity();
  expect(api.saveRarity).toHaveBeenCalledWith(expect.objectContaining({ revealSound: 'CROWN' }));
  expect(admin.showRarityDialog).toBe(false);
});

it('matches accents and padded card numbers, combines rank filters and resets on collection change', () => {
  const { admin } = setupAdmin();
  const items = [card, { ...card, id: 2, itemNumber: 7, name: 'Étoile', rarity: { ...rarity, id: 20 } }];
  admin.selectCollection({ id: 3, name: 'Night', items });
  expect(admin.filteredActiveItems.map(i => i.itemNumber)).toEqual([7, 12]);
  expect(admin.getEmptyItem().itemNumber).toBe(13);
  admin.itemSearchTerm = 'etoile';
  expect(admin.filteredActiveItems).toEqual([items[1]]);
  admin.itemSearchTerm = '#007';
  expect(admin.filteredActiveItems).toEqual([items[1]]);
  admin.rarityFilter = 10;
  expect(admin.filteredActiveItems).toEqual([]);
  admin.selectCollection({ id: 4, name: 'Day', items: [card] });
  expect(admin.filteredActiveItems).toEqual([card]);
});

it('keeps the saved rank on error and prevents overlapping changes', () => {
  const { admin, api } = setupAdmin();
  const copy = { ...card };
  const newRank = { ...rarity, id: 20 };
  const pending = new Subject<void>();
  api.updateItemRarity.mockReturnValueOnce(pending);
  admin.assignRarity(copy, newRank);
  admin.assignRarity(copy, newRank);
  expect(api.updateItemRarity).toHaveBeenCalledTimes(1);
  pending.error(new Error('offline'));
  expect(copy.rarity).toEqual(rarity);
  admin.assignRarity(copy, newRank);
  expect(copy.rarity).toEqual(newRank);
  expect(admin.changingRank.size).toBe(0);
});

it('keeps key and box identities and validates the gift quantity before sending', () => {
  const { admin, api } = setupAdmin();
  const collection = { id: 3, name: 'Night', items: [card] };
  admin.collections = [collection];
  const key = { id: 6, name: 'Key', blindBox: { id: 8, name: 'Box', collection } };
  admin.keys = [key];
  admin.openEditKey(key);
  admin.editingKey.blindBox.name = 'New';
  expect(key.blindBox.name).toBe('Box');
  admin.saveKey();
  expect(api.saveKey).toHaveBeenCalledWith(expect.objectContaining({
    id: 6, blindBox: expect.objectContaining({ id: 8, name: 'New', collection: { id: 3 } }),
  }));
  admin.householdMembers = [{ id: 7, name: 'Member' }];
  admin.openGrantKeyDialog(6);
  admin.grantQuantity = 1.5;
  admin.submitGrantKey();
  expect(api.grantKey).not.toHaveBeenCalled();
  admin.grantQuantity = 2;
  admin.submitGrantKey();
  expect(api.grantKey).toHaveBeenCalledWith(7, 6, 2);
});
