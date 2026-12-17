import {
  Component,
  ElementRef,
  ViewChild,
  OnDestroy,
  OnInit,
  inject,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import type { HttpErrorResponse } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';

// PrimeNG Modules
import { SharedModule } from '../../shared.module';
import { DialogModule } from 'primeng/dialog';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { InputNumberModule } from 'primeng/inputnumber';
import { SelectModule } from 'primeng/select';
import { ColorPickerModule } from 'primeng/colorpicker';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { ToastModule } from 'primeng/toast';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ConfirmationService, MessageService } from 'primeng/api';

// Services & Models
import { BlindBoxService } from '../../service/blind-box.service';
import { FileService } from '../../service/file-upload.service';
import { HouseholdService } from '../../service/household.service';
import { AdminService } from '../../service/admin.service';
import {
  BlindBoxRarity,
  BlindBoxItem,
  BlindBoxItemSave,
  BlindBoxKey,
  BlindBoxCollection,
  CardEffectType,
} from '../../model/blind-box.model';
import { soundChoices } from '../../blindbox/reveal/sound-library';
import { SoundService } from '../../service/sound.service';
import { canCombineEffects, effectChoices, effectLibrary, previewRevealTier, resolveEffects } from '../../blindbox/reveal/effect-library';
import { RevealFxComponent } from '../../blindbox/reveal/reveal-fx.component';
import type { RevealTier } from '../../utils/blindbox-tier.utils';
import { finalize, Subscription, timeout, TimeoutError } from 'rxjs';

const SAVE_TIMEOUT_MS = 30_000;

export type AdminTab = 'rarities' | 'collections' | 'keys' | 'settings';

@Component({
  selector: 'app-blind-box-admin',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    SharedModule,
    RevealFxComponent,
    DialogModule,
    ButtonModule,
    InputTextModule,
    InputNumberModule,
    SelectModule,
    ColorPickerModule,
    ToggleSwitchModule,
    ToastModule,
    ConfirmDialogModule,
  ],
  templateUrl: './blind-box-admin.component.html',
  styleUrls: ['./blind-box-admin.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService, ConfirmationService],
})
export class BlindBoxAdminComponent implements OnInit, OnDestroy {
  private blindBoxService = inject(BlindBoxService);
  private fileService = inject(FileService);
  private householdService = inject(HouseholdService);
  private adminService = inject(AdminService);
  private soundService = inject(SoundService);
  private messageService = inject(MessageService);
  private confirmationService = inject(ConfirmationService);

  // Active View Tab
  activeTab: AdminTab = 'collections';

  // State Data
  rarities: BlindBoxRarity[] = [];
  collections: BlindBoxCollection[] = [];
  draggedItem: BlindBoxItem | null = null;
  hoveredRarityId: number | null = null;
  keys: BlindBoxKey[] = [];
  householdMembers: { id: number; name: string }[] = [];
  partnerInspectionEnabled = false;
  previewItem: BlindBoxItem | null = null;
  // Collection Drill-down
  activeCollection: BlindBoxCollection | null = null;
  itemSearchTerm: string = '';

  readonly canCombineEffects = canCombineEffects;
  readonly soundOptions = [
    {label:'Automatique',value:null},
    {label:'Silence',value:'SILENT'},
    ...soundChoices,
  ];

  soundLabel(id?:string|null): string {
    return this.soundOptions.find(s=>s.value===id)?.label ?? 'Automatique';
  }

  previewSound(step=0): void {
    if (step) {
      const current = soundChoices.findIndex(s => s.value === this.editingRarity.revealSound);
      const next = current < 0 ? (step > 0 ? 0 : soundChoices.length - 1)
        : (current + step + soundChoices.length) % soundChoices.length;
      this.editingRarity.revealSound = soundChoices[next].value;
    }
    if (!this.soundService.playRaritySound(this.editingRarity.revealSound, 4, true)) {
      this.messageService.add({ severity:'warn', summary:'Audio indisponible',
        detail:'Impossible de lire cet extrait sur cet appareil.' });
    }
  }

  stopPreview(): void {
    this.soundService.stopRaritySound();
  }

  readonly effectOptions = effectChoices;
  readonly library = effectLibrary;
  readonly cardOverrideOptions = [
    { label: 'Hériter du rang', value: null },
    ...effectChoices,
  ];
  readonly previewLevels = [
    { level: 3, label: 'Discret' }, { level: 4, label: 'Intense' }, { level: 5, label: 'Maximal' },
  ] as const;
  showEffectsShowcaseDialog = false;
  galleryTarget: 'gallery' | 'rarity' | 'item' | 'preview' = 'gallery';
  showcaseEffect: CardEffectType = 'FLAMES';
  previewTier: RevealTier = 5;
  previewEffects: CardEffectType[] = [];
  replay = 0;
  demoImage = '';

  openEffectsShowcase(target: 'gallery' | 'rarity' | 'item' = 'gallery') {
    this.galleryTarget = target;
    this.previewTier = 5;
    this.previewItem = target === 'item' ? this.editingItem : null;
    const demo = this.previewItem ?? this.activeCollection?.items?.find(i => i.imageUrl);
    this.demoImage = demo?.imageUrl ?? '';
    const choice = target === 'rarity' ? this.editingRarity.effectType
      : target === 'item' ? this.editingItem.overrideEffectType ?? this.editingItem.rarity?.effectType
      : this.showcaseEffect;
    this.selectShowcaseEffect(choice ?? 'STANDARD');
    this.showEffectsShowcaseDialog = true;
  }

  @ViewChild('choices') private choices?: ElementRef<HTMLElement>;

  scrollToSelectedEffect() {
    const list = this.choices?.nativeElement;
    const selected = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (list && selected) {
      list.scrollLeft = selected.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft - 8;
    }
  }

  selectShowcaseEffect(effect: CardEffectType) {
    this.showcaseEffect = effect;
    this.previewEffects = this.galleryTarget === 'item'
      ? resolveEffects({ ...this.editingItem, overrideEffectType: effect }, this.previewTier)
      : [effect];
  }

  useShowcaseEffect() {
    if (this.galleryTarget === 'rarity') this.editingRarity.effectType = this.showcaseEffect;
    if (this.galleryTarget === 'item') this.editingItem.overrideEffectType = this.showcaseEffect;
    this.showEffectsShowcaseDialog = false;
  }

  get previewAccent(): string {
    const accent = this.galleryTarget === 'rarity' ? this.editingRarity.borderColor : this.previewItem?.rarity?.borderColor;
    if (accent && /^#?[0-9a-f]{6}$/i.test(accent)) return '#' + accent.replace('#', '');
    return effectLibrary[this.showcaseEffect].color;
  }

  // Quick Palette for 1-tap color selection
  colorPalette = [
    '#000000',
    '#88b6f7',
    '#e3efff',
    '#aeff00',
    '#ff00a6',
    '#ff0000',
    '#91c9a7',
    '#94a3b8',
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#8b5cf6',
    '#ec4899',
    '#ef4444',
    '#ffd166',
  ];

  // Modals
  showRarityDialog = false;
  showCollectionDialog = false;
  subscription: Subscription = new Subscription();
  showItemDialog = false;
  showKeyDialog = false;
  showGrantKeyDialog = false;

  // Editing Forms
  editingRarity: BlindBoxRarity = this.getEmptyRarity();
  editingCollection: BlindBoxCollection = this.getEmptyCollection();
  editingItem: BlindBoxItem = this.getEmptyItem();
  editingKey: any = this.getEmptyKey();

  // Key Granting
  grantTargetUserId: number | null = null;
  grantTargetKeyId: number | null = null;
  grantQuantity = 1;

  isUploadingImage = false;
  readonly itemSaveError = signal('');
  readonly raritySaveError = signal('');
  readonly savingItem = signal(false);
  readonly savingRarity = signal(false);

  onItemDragStart(event: DragEvent, item: BlindBoxItem): void {
    this.draggedItem = item;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(item.id));
    }
  }

  openPreview(item: BlindBoxItem, event?: Event): void {
    event?.stopPropagation();
    this.galleryTarget = 'preview';
    this.previewItem = item;
    this.demoImage = item.imageUrl ?? '';
    this.previewTier = previewRevealTier(item, this.activeCollection);
    this.previewEffects = resolveEffects(item, this.previewTier);
    this.showcaseEffect = this.previewEffects[0] ?? 'STANDARD';
    this.showEffectsShowcaseDialog = true;
  }

  ngOnDestroy(): void {
    this.stopPreview();
    this.subscription.unsubscribe();
  }

  onItemDragEnd(): void {
    this.draggedItem = null;
    this.hoveredRarityId = null;
  }

  onRarityDragOver(event: DragEvent, rarity: BlindBoxRarity): void {
    event.preventDefault(); // Nécessaire pour autoriser le drop HTML5
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    this.hoveredRarityId = rarity.id ?? null;
  }

  onRarityDragLeave(rarity: BlindBoxRarity): void {
    if (this.hoveredRarityId === rarity.id) {
      this.hoveredRarityId = null;
    }
  }

  onRarityDrop(event: DragEvent, targetRarity: BlindBoxRarity): void {
    event.preventDefault();
    this.hoveredRarityId = null;

    if (
      !this.draggedItem ||
      !targetRarity.id ||
      this.draggedItem.rarity?.id === targetRarity.id
    ) {
      return;
    }

    const item = this.draggedItem;
    const previousRarity = item.rarity;

    // 1. Mise à jour optimiste (0 latence perçue, la pilule change immédiatement)
    item.rarity = targetRarity;

    // 2. Appel du endpoint Spring Boot existant
    this.blindBoxService.updateItemRarity(item.id!, targetRarity.id).subscribe({
      next: () => {
        this.messageService.add({
          severity: 'success',
          summary: 'Rareté ajustée',
          detail: `${item.name} déplacé en "${targetRarity.name}"`,
          life: 1500,
        });
      },
      error: (err) => {
        // Rollback en cas d'erreur
        item.rarity = previousRarity;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de mettre à jour le rang.',
        });
      },
    });
  }

  ngOnInit(): void {
    this.loadAllData();
  }

  loadAllData(): void {
    this.blindBoxService
      .getRarities()
      .subscribe((data) => (this.rarities = data || []));
    this.blindBoxService
      .getKeys()
      .subscribe((data) => (this.keys = data || []));
    this.blindBoxService
      .isInspectionEnabled()
      .subscribe((enabled) => (this.partnerInspectionEnabled = enabled));
    this.loadCollections();

    this.adminService.getUsers().subscribe({
      next: (users) => {
        this.householdMembers = (users || []).map((u) => ({
          id: u.id,
          name: `${u.name || u.email}${u.householdName ? ' (' + u.householdName + ')' : ''}`,
        }));
      },
      error: () => {
        this.householdService.retrieveHousehold().subscribe((hh) => {
          if (hh?.members) {
            this.householdMembers = hh.members.map((m) => ({
              id: m.id,
              name: m.name || m.email,
            }));
          }
        });
      },
    });
  }

  loadCollections(): void {
    this.blindBoxService.getAdminCollections().subscribe((data) => {
      this.collections = data || [];
      if (this.activeCollection) {
        this.activeCollection =
          this.collections.find((c) => c.id === this.activeCollection!.id) ||
          null;
      }
    });
  }

  // --- FILTERED ITEMS IN ACTIVE COLLECTION ---
  get filteredActiveItems(): BlindBoxItem[] {
    if (!this.activeCollection?.items) return [];
    const term = this.itemSearchTerm.trim().toLowerCase();
    if (!term) return this.activeCollection.items;
    return this.activeCollection.items.filter(
      (i) =>
        i.name.toLowerCase().includes(term) ||
        (i.subtitle && i.subtitle.toLowerCase().includes(term)) ||
        (i.rarity?.name && i.rarity.name.toLowerCase().includes(term))
    );
  }

  // =========================================================
  // 1. RARITIES MANAGEMENT
  // =========================================================
  getEmptyRarity(): BlindBoxRarity {
    return {
      name: '',
      borderColor: '#3b82f6',
      badgeColor: '#1d4ed8',
      effectType: 'STANDARD',
      revealSound: null,
      defaultDropRate: 15.0,
      displayOrder: (this.rarities?.length || 0) + 1,
    };
  }

  openCreateRarity(): void {
    this.editingRarity = this.getEmptyRarity();
    this.raritySaveError.set('');
    this.showRarityDialog = true;
  }

  openEditRarity(rarity: BlindBoxRarity): void {
    this.editingRarity = { ...rarity };
    this.raritySaveError.set('');
    this.showRarityDialog = true;
  }

  saveRarity(): void {
    if (this.savingRarity()) return;
    if (!this.editingRarity.name?.trim()) {
      this.raritySaveError.set('Indiquez le nom du rang.');
      return;
    }

    if (!this.editingRarity.borderColor.startsWith('#')) {
      this.editingRarity.borderColor = '#' + this.editingRarity.borderColor;
    }
    if (!this.editingRarity.badgeColor.startsWith('#')) {
      this.editingRarity.badgeColor = '#' + this.editingRarity.badgeColor;
    }

    this.raritySaveError.set('');
    this.savingRarity.set(true);
    this.blindBoxService.saveRarity(this.editingRarity).pipe(
      timeout(SAVE_TIMEOUT_MS),
      finalize(() => this.savingRarity.set(false))
    ).subscribe({
      next: (saved) => {
        if ((saved?.revealSound ?? null) !== (this.editingRarity.revealSound ?? null)) {
          this.raritySaveError.set('Le serveur n’a pas confirmé le son choisi. Vérifiez la version du serveur.');
          return;
        }
        this.showRarityDialog = false;
        this.loadAllData();
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Rareté enregistrée.',
        });
      },
      error: (err) => this.raritySaveError.set(this.saveErrorMessage(err)),
    });
  }

  confirmDeleteRarity(event: Event, rarity: BlindBoxRarity): void {
    event.stopPropagation();
    this.confirmationService.confirm({
      target: event.target as EventTarget,
      message: `Supprimer la rareté "${rarity.name}" ?`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger p-button-sm font-bold',
      accept: () => {
        if (!rarity.id) return;
        this.blindBoxService.deleteRarity(rarity.id).subscribe({
          next: () => {
            this.loadAllData();
            this.messageService.add({
              severity: 'success',
              summary: 'Supprimée',
              detail: 'Rareté retirée.',
            });
          },
        });
      },
    });
  }

  // =========================================================
  // 2. COLLECTIONS MANAGEMENT
  // =========================================================
  getEmptyCollection(): BlindBoxCollection {
    return {
      name: '',
      description: '',
      bannerUrl: '',
      active: true,
      displayOrder: (this.collections?.length || 0) + 1,
    };
  }

  openCreateCollection(): void {
    this.editingCollection = this.getEmptyCollection();
    this.showCollectionDialog = true;
  }

  openEditCollection(col: BlindBoxCollection, event?: Event): void {
    if (event) event.stopPropagation();
    this.editingCollection = { ...col };
    this.showCollectionDialog = true;
  }

  saveCollection(): void {
    if (!this.editingCollection.name.trim()) return;

    this.blindBoxService.saveCollection(this.editingCollection).subscribe({
      next: () => {
        this.showCollectionDialog = false;
        this.loadCollections();
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Collection enregistrée.',
        });
      },
      error: () =>
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Échec de la sauvegarde.',
        }),
    });
  }

  confirmDeleteCollection(event: Event, col: BlindBoxCollection): void {
    event.stopPropagation();
    this.confirmationService.confirm({
      target: event.target as EventTarget,
      message: `Supprimer la collection "${col.name}" et toutes ses cartes ?`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger p-button-sm font-bold',
      accept: () => {
        if (!col.id) return;
        this.blindBoxService.deleteCollection(col.id).subscribe({
          next: () => {
            if (this.activeCollection?.id === col.id) {
              this.activeCollection = null;
            }
            this.loadCollections();
            this.messageService.add({
              severity: 'success',
              summary: 'Supprimée',
              detail: 'Collection supprimée.',
            });
          },
        });
      },
    });
  }

  onUploadCollectionBanner(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;

    this.isUploadingImage = true;
    this.fileService.postFile(file).subscribe({
      next: (res: any) => {
        this.isUploadingImage = false;
        this.editingCollection.bannerUrl = res.url || `${res.fileName}`;
        this.messageService.add({
          severity: 'success',
          summary: 'Bannière téléversée',
          detail: 'Image prête.',
        });
      },
      error: () => {
        this.isUploadingImage = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Échec du téléversement.',
        });
      },
    });
  }

  // =========================================================
  // 3. ITEMS / CARDS MANAGEMENT
  // =========================================================
  getEmptyItem(): BlindBoxItem {
    return {
      collectionId: this.activeCollection?.id,
      itemNumber: (this.activeCollection?.items?.length || 0) + 1,
      name: '',
      subtitle: '',
      description: '',
      imageUrl: '',
      rarity: this.rarities[0] || null!,
    };
  }

  openCreateItem(): void {
    if (!this.activeCollection) return;
    this.editingItem = this.getEmptyItem();
    this.itemSaveError.set('');
    this.showItemDialog = true;
  }

  openEditItem(item: BlindBoxItem, event?: Event): void {
    if (event) event.stopPropagation();
    this.editingItem = { ...item, collectionId: this.activeCollection?.id };
    this.itemSaveError.set('');
    this.showItemDialog = true;
  }

  saveItem(): void {
    if (this.savingItem()) return;
    const { id, itemNumber, name, subtitle, description, imageUrl, rarity, overrideEffectType } =
      this.editingItem;
    const collectionId = this.activeCollection?.id;
    if (!name?.trim() || !Number.isInteger(itemNumber) || itemNumber < 1 || rarity?.id == null) {
      this.itemSaveError.set('Indiquez le nom, un numéro positif et le rang de la carte.');
      return;
    }
    if (collectionId == null) {
      this.itemSaveError.set('Collection introuvable. Rouvrez la collection puis réessayez.');
      return;
    }

    // The server looks up both references by ID. Never resend the collection, its
    // artwork or a second (stale) copy of the card being edited.
    const payload: BlindBoxItemSave = {
      id, itemNumber, name, subtitle, description, imageUrl,
      collection: { id: collectionId },
      rarity: { id: rarity.id },
      overrideEffectType: overrideEffectType ?? null,
      combineEffects: canCombineEffects(this.editingItem) && !!this.editingItem.combineEffects,
    };
    this.itemSaveError.set('');
    this.savingItem.set(true);
    this.blindBoxService.saveItem(payload)
      .pipe(timeout(SAVE_TIMEOUT_MS), finalize(() => this.savingItem.set(false)))
      .subscribe({
        next: (saved) => {
          if (!saved || (saved.overrideEffectType ?? null) !== payload.overrideEffectType ||
              !!saved.combineEffects !== payload.combineEffects) {
            this.itemSaveError.set('Le serveur n’a pas confirmé l’effet choisi. Vérifiez la carte avant de réessayer.');
            return;
          }
          this.showItemDialog = false;
          this.loadCollections();
          const effect = saved.overrideEffectType;
          this.messageService.add({
            severity: 'success',
            summary: 'Carte enregistrée',
            detail: effect ? effectLibrary[effect].label : 'Effet hérité du rang.',
          });
        },
        error: (err) => this.itemSaveError.set(this.saveErrorMessage(err)),
      });
  }

  private saveErrorMessage(error: HttpErrorResponse | TimeoutError): string {
    if (error instanceof TimeoutError) {
      return 'Le serveur ne répond pas. Vérifiez la sauvegarde avant de réessayer.';
    }
    switch (error.status) {
      case 0:
        return 'Serveur inaccessible. Vérifiez votre connexion puis réessayez.';
      case 401:
      case 403:
        return 'Accès refusé. Vérifiez votre session administrateur.';
      case 413:
        return 'Envoi trop volumineux (HTTP 413). Vérifiez la taille de l’image.';
      default:
        // Keep raw database and proxy responses out of the UI.
        return 'Sauvegarde impossible' + (error.status ? ' (HTTP ' + error.status + ')' : '') +
          '. Vos modifications restent dans cet éditeur.';
    }
  }

  confirmDeleteItem(event: Event, item: BlindBoxItem): void {
    event.stopPropagation();
    this.confirmationService.confirm({
      target: event.target as EventTarget,
      message: `Supprimer la carte "${item.name}" ?`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Supprimer',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger p-button-sm font-bold',
      accept: () => {
        if (!item.id) return;
        this.blindBoxService.deleteItem(item.id).subscribe({
          next: () => {
            this.loadCollections();
            this.messageService.add({
              severity: 'success',
              summary: 'Supprimée',
              detail: 'Carte retirée.',
            });
          },
        });
      },
    });
  }

  onUploadItemArtwork(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;

    this.isUploadingImage = true;
    this.fileService.postFile(file).subscribe({
      next: (res: any) => {
        this.isUploadingImage = false;
        this.editingItem.imageUrl = res.url || res.fileName;
        this.messageService.add({
          severity: 'success',
          summary: 'Artwork téléversé',
          detail: 'Image prête.',
        });
      },
      error: () => {
        this.isUploadingImage = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Échec du téléversement.',
        });
      },
    });
  }

  // =========================================================
  // 4. KEYS & BOXES MANAGEMENT
  // =========================================================
  getEmptyKey(): any {
    return {
      name: '',
      description: '',
      icon: 'pi pi-key',
      activated: true,
      color: '#f97316',
      blindBox: {
        name: '',
        description: '',
        collection: this.collections[0] || null,
      },
    };
  }

  openCreateKey(): void {
    if (this.collections.length === 0) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Attention',
        detail: "Créez d'abord une collection avant de configurer une clé.",
      });
      return;
    }
    this.editingKey = this.getEmptyKey();
    this.showKeyDialog = true;
  }

  saveKey(): void {
    if (
      !this.editingKey.name?.trim() ||
      !this.editingKey.blindBox?.name?.trim()
    ) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Validation',
        detail: 'Nom de la clé et du coffre requis.',
      });
      return;
    }

    if (!this.editingKey.blindBox?.collection?.id) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Validation',
        detail: 'Sélectionnez une collection cible.',
      });
      return;
    }

    if (!this.editingKey.color.startsWith('#')) {
      this.editingKey.color = '#' + this.editingKey.color;
    }

    this.blindBoxService.saveKey(this.editingKey).subscribe({
      next: () => {
        this.showKeyDialog = false;
        this.loadAllData();
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Clé et coffre configurés.',
        });
      },
      error: () =>
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Échec de la sauvegarde.',
        }),
    });
  }

  openGrantKeyDialog(keyId?: number): void {
    this.grantTargetUserId = this.householdMembers[0]?.id || null;
    this.grantTargetKeyId = keyId || this.keys[0]?.id || null;
    this.grantQuantity = 1;
    this.showGrantKeyDialog = true;
  }

  submitGrantKey(): void {
    if (
      !this.grantTargetUserId ||
      !this.grantTargetKeyId ||
      this.grantQuantity < 1
    )
      return;

    this.blindBoxService
      .grantKey(
        this.grantTargetUserId,
        this.grantTargetKeyId,
        this.grantQuantity
      )
      .subscribe({
        next: () => {
          this.showGrantKeyDialog = false;
          this.soundService.playKeyAdded();
          this.messageService.add({
            severity: 'success',
            summary: 'Clés envoyées',
            detail: `${this.grantQuantity} clé(s) attribuée(s) avec succès.`,
          });
        },
        error: () =>
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: "Échec de l'envoi des clés.",
          }),
      });
  }

  onToggleInspection(event: any): void {
    this.blindBoxService.toggleInspection(event.checked).subscribe({
      next: () => {
        this.messageService.add({
          severity: 'success',
          summary: 'Paramètre mis à jour',
          detail: `Inspection ${event.checked ? 'activée' : 'désactivée'}.`,
        });
      },
      error: () => {
        this.partnerInspectionEnabled = !event.checked;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de mettre à jour le paramètre.',
        });
      },
    });
  }

  changeActivationStatus(id: any) {
    if (!id) return;
    this.subscription.add(
      this.blindBoxService.changeActivationKeyStatus(id).subscribe()
    );
  }
}
