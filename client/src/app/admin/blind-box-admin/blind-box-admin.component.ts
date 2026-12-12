import {
  Component,
  OnDestroy,
  OnInit,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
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
  BlindBoxKey,
  BlindBoxCollection,
  CardEffectType,
} from '../../model/blind-box.model';
import { SoundService } from '../../service/sound.service';
import { Subscription } from 'rxjs';

export type AdminTab = 'rarities' | 'collections' | 'keys' | 'settings';

@Component({
  selector: 'app-blind-box-admin',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    SharedModule,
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
  showPreviewDialog = false;
  previewItem: BlindBoxItem | null = null;
  // Collection Drill-down
  activeCollection: BlindBoxCollection | null = null;
  itemSearchTerm: string = '';

  // Effect Options
  effectOptions: { label: string; value: CardEffectType }[] = [
    { label: 'Standard (Neutre)', value: 'STANDARD' },
    { label: 'Foil (Brillant métallique)', value: 'FOIL' },
    { label: 'Holographique (Prismatique Arc-en-ciel)', value: 'HOLOGRAPHIC' },
    {
      label: 'Rainbow Shimmer (Paillettes & Étoiles)',
      value: 'RAINBOW_SHIMMER',
    },
    { label: 'Lightning (Éclairs électriques & Aura)', value: 'LIGHTNING' },
  ];

  // Liste exhaustive des 20 effets avec libellés et émojis
  allEffectsList: {
    label: string;
    value: CardEffectType;
    icon: string;
    category: string;
  }[] = [
    {
      label: 'Standard (Neutre)',
      value: 'STANDARD',
      icon: 'pi pi-circle',
      category: 'Classique',
    },
    {
      label: 'Foil (Brillant métallique)',
      value: 'FOIL',
      icon: 'pi pi-sparkles',
      category: 'Classique',
    },
    {
      label: 'Holographique (Prisme Arc-en-ciel)',
      value: 'HOLOGRAPHIC',
      icon: 'pi pi-sun',
      category: 'Classique',
    },
    {
      label: "Rainbow Shimmer (Poussière d'étoiles)",
      value: 'RAINBOW_SHIMMER',
      icon: 'pi pi-star',
      category: 'Cosmique',
    },
    {
      label: 'Lightning (Éclairs électriques)',
      value: 'LIGHTNING',
      icon: 'pi pi-bolt',
      category: 'Élémentaire',
    },
    {
      label: 'Flames (Flammes ardentes & Chaleur)',
      value: 'FLAMES',
      icon: 'fa-solid fa-fire',
      category: 'Élémentaire',
    },
    {
      label: 'Frost Ice (Givre cristallin)',
      value: 'FROST_ICE',
      icon: 'fa-solid fa-snowflake',
      category: 'Élémentaire',
    },
    {
      label: 'Cosmic Void (Nébuleuse & Trou Noir)',
      value: 'COSMIC_VOID',
      icon: 'fa-solid fa-meteor',
      category: 'Cosmique',
    },
    {
      label: 'Cherry Blossom (Pétales de Sakura)',
      value: 'CHERRY_BLOSSOM',
      icon: 'fa-solid fa-leaf',
      category: 'Nature',
    },
    {
      label: 'Golden Luxury (Or Pur 24k)',
      value: 'GOLDEN_LUXURY',
      icon: 'fa-solid fa-coins',
      category: 'Légende',
    },
    {
      label: 'Shadow Smoke (Fumée Noire Maudite)',
      value: 'SHADOW_SMOKE',
      icon: 'fa-solid fa-smog',
      category: 'Sombre',
    },
    {
      label: 'Blood Moon (Lune de Sang)',
      value: 'BLOOD_MOON',
      icon: 'fa-solid fa-moon',
      category: 'Sombre',
    },
    {
      label: 'Neon Cyberpunk (Grille Synthwave)',
      value: 'NEON_CYBERPUNK',
      icon: 'fa-solid fa-vr-cardboard',
      category: 'Cyber',
    },
    {
      label: 'Poison Toxic (Vert Acide)',
      value: 'POISON_TOXIC',
      icon: 'fa-solid fa-skull-crossbones',
      category: 'Élémentaire',
    },
    {
      label: 'Divine Aura (Lumière Sainte)',
      value: 'DIVINE_AURA',
      icon: 'fa-solid fa-dove',
      category: 'Légende',
    },
    {
      label: 'Earthquake (Failles de Lave)',
      value: 'EARTH_QUAKE',
      icon: 'fa-solid fa-volcano',
      category: 'Élémentaire',
    },
    {
      label: 'Wind Vortex (Lames de Vent)',
      value: 'WIND_VORTEX',
      icon: 'fa-solid fa-wind',
      category: 'Élémentaire',
    },
    {
      label: 'Bubble Ocean (Bulles Marines)',
      value: 'BUBBLE_OCEAN',
      icon: 'fa-solid fa-water',
      category: 'Nature',
    },
    {
      label: 'Amethyst Crystal (Prismes Violets)',
      value: 'AMETHYST_CRYSTAL',
      icon: 'fa-solid fa-gem',
      category: 'Magie',
    },
    {
      label: 'Matrix Glitch (Pluie Numérique)',
      value: 'MATRIX_GLITCH',
      icon: 'fa-solid fa-code',
      category: 'Cyber',
    },
  ];

  // Options pour le dropdown de surcharge de la carte (avec option d'héritage)
  cardOverrideOptions = [
    { label: '🛡️ Hériter de la Rareté (Par défaut)', value: null },
    ...this.allEffectsList.map((e) => ({
      label: `${e.label}`,
      value: e.value,
    })),
  ];

  // Modal Showcase / Galerie des Effets
  showEffectsShowcaseDialog = false;
  showcaseEffect: CardEffectType = 'FLAMES';

  openEffectsShowcase(): void {
    this.showEffectsShowcaseDialog = true;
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

  onItemDragStart(event: DragEvent, item: BlindBoxItem): void {
    this.draggedItem = item;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(item.id));
    }
  }

  openPreview(item: BlindBoxItem, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    this.previewItem = item;
    this.showPreviewDialog = true;
  }

  ngOnDestroy(): void {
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
      defaultDropRate: 15.0,
      displayOrder: (this.rarities?.length || 0) + 1,
    };
  }

  openCreateRarity(): void {
    this.editingRarity = this.getEmptyRarity();
    this.showRarityDialog = true;
  }

  openEditRarity(rarity: BlindBoxRarity): void {
    this.editingRarity = { ...rarity };
    this.showRarityDialog = true;
  }

  saveRarity(): void {
    if (!this.editingRarity.name.trim()) return;

    if (!this.editingRarity.borderColor.startsWith('#')) {
      this.editingRarity.borderColor = '#' + this.editingRarity.borderColor;
    }
    if (!this.editingRarity.badgeColor.startsWith('#')) {
      this.editingRarity.badgeColor = '#' + this.editingRarity.badgeColor;
    }

    this.blindBoxService.saveRarity(this.editingRarity).subscribe({
      next: () => {
        this.showRarityDialog = false;
        this.loadAllData();
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Rareté enregistrée.',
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
    this.showItemDialog = true;
  }

  openEditItem(item: BlindBoxItem, event?: Event): void {
    if (event) event.stopPropagation();
    this.editingItem = { ...item, collectionId: this.activeCollection?.id };
    this.showItemDialog = true;
  }

  saveItem(): void {
    if (!this.editingItem.name.trim() || !this.editingItem.rarity) return;

    const payload: any = {
      ...this.editingItem,
      collection: this.activeCollection,
    };

    this.blindBoxService.saveItem(payload).subscribe({
      next: () => {
        this.showItemDialog = false;
        this.loadCollections();
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Personnage sauvegardé.',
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

  selectShowcaseEffect(eff: CardEffectType): void {
    this.showcaseEffect = eff;
  }

  getDemoImageUrl(): string {
    if (
      this.activeCollection?.items &&
      this.activeCollection.items.length > 0
    ) {
      const itemWithImg = this.activeCollection.items.find((i) => i.imageUrl);
      if (itemWithImg?.imageUrl) return itemWithImg.imageUrl;
    }
    return 'assets/placeholder.jpg';
  }

  changeActivationStatus(id: any) {
    if (!id) return;
    this.subscription.add(
      this.blindBoxService.changeActivationKeyStatus(id).subscribe()
    );
  }

  // Résout la liste des classes CSS d'effets à appliquer sur la carte
  getCardEffectClasses(
    card?:
      | BlindBoxItem
      | {
          rarity?: BlindBoxRarity;
          overrideEffectType?: CardEffectType | null;
          combineEffects?: boolean;
        }
      | null
  ): string {
    if (!card) return '';
    const rarityEffect = card.rarity?.effectType || 'STANDARD';
    const override = card.overrideEffectType;
    const combine = card.combineEffects ?? false;

    // Cas B : Pas de surcharge -> Effet de la rareté
    if (!override || override === 'STANDARD') {
      return rarityEffect !== 'STANDARD'
        ? `effect-${rarityEffect.toLowerCase()}`
        : '';
    }

    // Cas Combiné : Rareté + Surcharge personnalisée
    if (combine) {
      const classes = new Set<string>();
      if (rarityEffect !== 'STANDARD') {
        classes.add(`effect-${rarityEffect.toLowerCase()}`);
      }
      classes.add(`effect-${override.toLowerCase()}`);
      return Array.from(classes).join(' ');
    }

    // Cas A : La carte surcharge complètement la rareté
    return `effect-${override.toLowerCase()}`;
  }
}
