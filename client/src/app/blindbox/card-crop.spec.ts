import '@angular/compiler';
import { OfflineStateService } from '../service/offline-state.service';
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { BlindBoxAdminComponent } from '../admin/blind-box-admin/blind-box-admin.component';
import { AdminService } from '../service/admin.service';
import { BlindBoxService } from '../service/blind-box.service';
import { FileService } from '../service/file-upload.service';
import { HouseholdService } from '../service/household.service';
import { SoundService } from '../service/sound.service';
import { BlindBoxItem, BlindBoxRarity } from '../model/blind-box.model';
import { CardCropDirective, CropControlsComponent, DEFAULT_CROP, draggedOffset, sameCrop } from './card-crop';

describe('Card framing', () => {
  it('keeps unedited images top-aligned and removes zoom when a view is reused', () => {
    const image = new CardCropDirective();
    image.cardCrop = { zoom: 1.8, offsetX: 70, offsetY: 20 };
    expect(image.anchor).toBe('70% 20%');
    expect(image.zoom).toBe(1.8);
    image.cardCrop = null;
    expect(image.anchor).toBe('50% 0%');
    expect(image.zoom).toBeNull();
  });

  it('fits the full source, preserves the mode when zooming and resets to the top', () => {
    const controls = new CropControlsComponent();
    controls.crop = DEFAULT_CROP;
    controls.cropChange.subscribe(frame => controls.crop = frame);
    controls.fitImage();
    expect(controls.crop).toEqual({ zoom: 1, offsetX: 50, offsetY: 50, fit: true });
    expect(sameCrop(controls.crop, { ...controls.crop, fit: false })).toBe(false);
    controls.update('zoom', 135);
    expect(controls.crop).toMatchObject({ zoom: 1.35, fit: true });
    controls.reset();
    expect(controls.crop).toEqual(DEFAULT_CROP);
    expect(sameCrop(null, { ...controls.crop, fit: false })).toBe(true);
  });

  it('focuses the touched slider without scrolling any parent', () => {
    const focus = vi.fn();
    new CropControlsComponent().focusSlider({ focus } as unknown as HTMLInputElement);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('uses actual overflow for dragging and clamps edges', () => {
    expect(draggedOffset(50, -40, 200)).toBe(70);
    expect(draggedOffset(50, 120, 200)).toBe(0);
    expect(draggedOffset(50, -120, 200)).toBe(100);
    expect(draggedOffset(50, 20, 0)).toBe(50);
    expect(draggedOffset(50, 20, -100)).toBe(70);
  });

  it('edits an existing image without changing the original or uploading a file', () => {
    const postFile = vi.fn();
    const saveItem = vi.fn(payload => of(payload));
    const injector = Injector.create({providers: [
      { provide: FileService, useValue: { postFile } },
      { provide: BlindBoxService, useValue: { saveItem, getAdminCollections: () => of([]) } },
      ...[OfflineStateService, AdminService, HouseholdService, SoundService, ConfirmationService].map(provide => ({ provide, useValue: {} })),
      { provide: MessageService, useValue: { add: vi.fn() } },
    ]});
    const editor = runInInjectionContext(injector, () => new BlindBoxAdminComponent());
    const item: BlindBoxItem = { id: 42, name: 'Lake', imageUrl: 'lake.webp', itemNumber: 1,
      rarity: { id: 3 } as BlindBoxRarity, crop: { zoom: 1.2, offsetX: 70, offsetY: 15 } };
    editor.activeCollection = { id: 1, name: 'Nature', items: [item] };
    editor.openEditItem(item);
    const controls = new CropControlsComponent();
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    try {
      editor.beginCrop();
      editor.cropDraft = { ...DEFAULT_CROP };
      editor.finishCrop(false);
      expect(editor.editingItem.crop).toEqual(item.crop);
      editor.beginCrop();
      controls.crop = editor.cropDraft!;
      controls.cropChange.subscribe(crop => editor.cropDraft = crop);
      controls.update('zoom', 155);
      expect(editor.editingItem.crop?.zoom).toBe(1.2);
      editor.finishCrop(true);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(item.crop?.zoom).toBe(1.2);
    editor.saveItem();
    expect(saveItem).toHaveBeenCalledWith(expect.objectContaining({
      id: 42, imageUrl: 'lake.webp', crop: { zoom: 1.55, offsetX: 70, offsetY: 15 },
    }));
    expect(postFile).not.toHaveBeenCalled();
    expect(editor.showItemDialog).toBe(false);
    expect(editor.cropDraft).toBeNull();
    editor.setItemImage('new.webp');
    expect(editor.editingItem.crop).toBeNull();
  });
});
