import { OfflineStateService } from '../../service/offline-state.service';
import { CardCropDirective, CropControlsComponent, CropSurfaceDirective, DEFAULT_CROP, sameCrop } from '../../blindbox/card-crop';
import { ImportStudioComponent } from './import/import-studio.component';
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
  CardCrop,
  BlindBoxItemSave,
  BlindBoxKey,
  BlindBoxCollection,
  CardEffectType,
} from '../../model/blind-box.model';
import { soundChoices, soundForRank } from '../../blindbox/reveal/sound-library';
import { SoundService } from '../../service/sound.service';
import { canCombineEffects, effectChoices, effectLibrary, previewRevealTier, resolveEffects } from '../../blindbox/reveal/effect-library';
import { RevealFxComponent } from '../../blindbox/reveal/reveal-fx.component';
import type { RevealTier } from '../../utils/blindbox-tier.utils';
import { type Observable, finalize, Subscription, timeout, TimeoutError } from 'rxjs';

const SAVE_TIMEOUT_MS = 30_000;

export type AdminTab = 'rarities' | 'collections' | 'keys' | 'settings';

@Component({
  selector: 'app-blind-box-admin',
  standalone: true,
  imports: [
    CardCropDirective, CropControlsComponent, CropSurfaceDirective,
    ImportStudioComponent,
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
  private offlineState = inject(OfflineStateService);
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
  importing = false;

  finishImport(count: number) {
    this.importing = false;
    if (!count) return;
    this.itemSearchTerm = '';
    this.rarityFilter = null;
    this.loadCollections();
    this.messageService.add({severity:'success',summary:'Importation terminée',detail:count+' carte(s) ajoutée(s).'});
  }
  itemSearchTerm: string = '';

  readonly canCombineEffects = canCombineEffects;
  readonly soundCount = soundChoices.length;
  readonly soundOptions = [
    {label:'Automatique',value:null},
    {label:'Silence',value:'SILENT'},
    ...soundChoices,
  ];

  soundLabel(id?:string|null): string {
    return this.soundOptions.find(s=>s.value===id)?.label ?? 'Automatique';
  }

  automaticSound(rank: BlindBoxRarity): string {
    return this.soundLabel(soundForRank(null, 4, rank.displayOrder));
  }

  soundButtonLabel(rank: BlindBoxRarity): string {
    const label = rank.revealSound ? this.soundLabel(rank.revealSound) : this.automaticSound(rank);
    const name = label.split(' · ').at(-1);
    return rank.revealSound ? name! : 'Auto · ' + name;
  }

  previewSound(step=0): void {
    if (step) {
      const current = soundChoices.findIndex(s => s.value === this.editingRarity.revealSound);
      const next = current < 0 ? (step > 0 ? 0 : soundChoices.length - 1)
        : (current + step + soundChoices.length) % soundChoices.length;
      this.editingRarity.revealSound = soundChoices[next].value;
    }
    this.audition(this.editingRarity);
  }

  audition(rank: BlindBoxRarity) {
    const key = soundForRank(rank.revealSound, 4, rank.displayOrder);
    if (!key) return;
    const unavailable = () => this.messageService.add({
      severity: 'warn', summary: 'Audio indisponible',
      detail: 'Impossible de lire cet extrait sur cet appareil.',
    });
    if (!this.soundService.playRaritySound(key, 4, true, unavailable)) unavailable();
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
  demoCrop: BlindBoxItem['crop'];
  cropDraft: CardCrop | null = null;
  private formScroll = 0;
  @ViewChild('cropButton') private cropButton?: ElementRef<HTMLButtonElement>;

  openEffectsShowcase(target: 'gallery' | 'rarity' | 'item' = 'gallery') {
    this.galleryTarget = target;
    this.previewTier = 5;
    this.previewItem = target === 'item' ? this.editingItem : null;
    const demo = this.previewItem ?? this.activeCollection?.items?.find(i => i.imageUrl);
    this.demoImage = demo?.imageUrl ?? '';
    this.demoCrop = demo?.crop;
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
  editingKey: BlindBoxKey = this.getEmptyKey();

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
    this.demoCrop = item.crop;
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
    const item = this.draggedItem;
    this.onItemDragEnd();
    if (item) this.assignRarity(item, targetRarity);
  }

  ngOnInit(): void {
    this.subscription.add(this.offlineState.online$.subscribe(() => this.loadAllData()));
    this.loadAllData();
  }

  loadAllData(): void {
    this.load('rarities', this.blindBoxService.getRarities(), data => {
      this.rarities = data || [];
      if (!this.rarities.some(r => r.id === this.rarityFilter)) this.rarityFilter = null;
    });
    this.load('keys', this.blindBoxService.getKeys(), data => this.keys = data || []);
    this.load('settings', this.blindBoxService.isInspectionEnabled(), enabled => this.partnerInspectionEnabled = enabled);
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
    this.load('collections', this.blindBoxService.getAdminCollections(), data => {
      this.collections = data || [];
      if (this.activeCollection) {
        this.activeCollection =
          this.collections.find((c) => c.id === this.activeCollection!.id) ||
          null;
      }
    });
  }

  readonly tabs = [
    { id: 'collections', icon: 'pi pi-clone', label: 'Collections' },
    { id: 'rarities', icon: 'pi pi-sparkles', label: 'Raretés' },
    { id: 'keys', icon: 'pi pi-key', label: 'Clés' },
    { id: 'settings', icon: 'pi pi-cog', label: 'Réglages' },
  ] as const;
  collectionSearch = '';
  statusFilter = 'all';
  rarityFilter: number | null = null;
  readonly changingRank = new Set<number>();
  readonly savingCollection = signal(false);
  readonly collectionError = signal('');
  readonly loading = new Set<AdminTab>();
  readonly failed = new Set<AdminTab>();
  private readonly requests = new Map<AdminTab, Subscription>();

  private load<T>(tab: AdminTab, request: Observable<T>, apply: (data: T) => void) {
    this.requests.get(tab)?.unsubscribe();
    this.loading.add(tab);
    this.failed.delete(tab);
    const sub = request.pipe(timeout(SAVE_TIMEOUT_MS), finalize(() => this.loading.delete(tab))).subscribe({
      next: apply,
      error: () => this.failed.add(tab),
    });
    this.requests.set(tab, sub);
    this.subscription.add(sub);
  }

  selectCollection(collection: BlindBoxCollection | null) {
    this.activeCollection = collection;
    this.itemSearchTerm = '';
    this.rarityFilter = null;
  }

  private normalize(text?: string) {
    return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  }

  get visibleCollections() {
    const query = this.normalize(this.collectionSearch);
    return this.collections.filter(c =>
      (this.statusFilter === 'all' || !!c.active === (this.statusFilter === 'active')) &&
      (!query || this.normalize(c.name + ' ' + (c.description ?? '')).includes(query)));
  }

  get filteredActiveItems(): BlindBoxItem[] {
    const query = this.normalize(this.itemSearchTerm);
    const number = query.match(/^#?(\d+)$/);
    return (this.activeCollection?.items ?? []).filter(item =>
      (this.rarityFilter == null || item.rarity?.id === this.rarityFilter) &&
      (!query || (number && item.itemNumber === Number(number[1])) ||
        [item.name, item.subtitle, item.rarity?.name].some(s => this.normalize(s).includes(query))))
      .sort((a, b) => a.itemNumber - b.itemNumber);
  }

  get rankCounts() {
    const counts = new Map<number, number>();
    for (const card of this.activeCollection?.items ?? []) {
      const id = card.rarity?.id;
      if (id != null) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }

  assignRarity(item: BlindBoxItem, rank: BlindBoxRarity) {
    const id = item.id;
    if (!id || !rank?.id || rank.id === item.rarity?.id || this.changingRank.has(id)) return;
    this.changingRank.add(id);
    this.subscription.add(this.blindBoxService.updateItemRarity(id, rank.id)
      .pipe(timeout(SAVE_TIMEOUT_MS), finalize(() => this.changingRank.delete(id)))
      .subscribe({
        next: () => {
          item.rarity = rank;
          item.rarityId = rank.id;
          this.messageService.add({ severity: 'success', summary: item.name, detail: rank.name, life: 1600 });
        },
        error: () => this.messageService.add({ severity: 'error', summary: 'Modification impossible',
          detail: 'La rareté de cette carte n’a pas pu être confirmée.' }),
      }));
  }

  assignById(item: BlindBoxItem, select: HTMLSelectElement) {
    const rank = this.rarities.find(r => r.id === Number(select.value));
    select.value = String(item.rarity?.id ?? '');
    if (rank) this.assignRarity(item, rank);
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
    this.collectionError.set('');
    this.showCollectionDialog = true;
  }

  openEditCollection(col: BlindBoxCollection, event?: Event): void {
    if (event) event.stopPropagation();
    this.editingCollection = { ...col };
    this.collectionError.set('');
    this.showCollectionDialog = true;
  }

  saveCollection(): void {
    if (this.savingCollection() || this.isUploadingImage) return;
    const name = this.editingCollection.name.trim();
    if (!name) return this.collectionError.set('Indiquez le nom de la collection.');
    this.collectionError.set('');
    this.savingCollection.set(true);
    this.blindBoxService.saveCollection({ ...this.editingCollection, name })
      .pipe(timeout(SAVE_TIMEOUT_MS), finalize(() => this.savingCollection.set(false))).subscribe({
      next: () => {
        if (!this.editingCollection.id) {
          this.collectionSearch = '';
          this.statusFilter = 'all';
        }
        this.showCollectionDialog = false;
        this.loadCollections();
        this.load('keys', this.blindBoxService.getKeys(), data => this.keys = data || []);
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Collection enregistrée.',
        });
      },
      error: () => this.collectionError.set('Enregistrement non confirmé. Vérifiez la collection avant de réessayer.'),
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
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isUploadingImage = true;
    this.fileService.postFile(file, true).subscribe({
      next: (res: any) => {
        this.isUploadingImage = false;
        this.editingCollection.bannerUrl = res.url || `${res.fileName}`;
        this.messageService.add({
          severity: 'success',
          summary: 'Bannière téléversée',
          detail: 'Image prête.',
        });
      },
      error: (err: HttpErrorResponse) => {
        this.isUploadingImage = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: err?.error?.message || 'Échec du téléversement.',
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
      itemNumber: (this.activeCollection?.items ?? []).reduce((max, i) => Math.max(max, i.itemNumber), 0) + 1,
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
    this.cropDraft = null;
    this.showItemDialog = true;
  }

  openEditItem(item: BlindBoxItem, event?: Event): void {
    if (event) event.stopPropagation();
    this.cropDraft = null;
    this.editingItem = { ...item, collectionId: this.activeCollection?.id };
    this.itemSaveError.set('');
    this.showItemDialog = true;
  }

  beginCrop(): void {
    const content = this.cropButton?.nativeElement.closest('.p-dialog-content');
    this.formScroll = content?.scrollTop ?? 0;
    this.cropDraft = { ...(this.editingItem.crop ?? DEFAULT_CROP) };
    if (content) content.scrollTop = 0;
  }

  finishCrop(apply: boolean): void {
    if (apply && this.cropDraft) this.editingItem.crop = this.cropDraft;
    this.cropDraft = null;
    requestAnimationFrame(() => {
      const button = this.cropButton?.nativeElement;
      const content = button?.closest('.p-dialog-content');
      if (!content || !this.showItemDialog || this.cropDraft) return;
      content.scrollTop = this.formScroll;
      button?.focus({ preventScroll: true });
    });
  }

  setItemImage(url: string): void {
    if (url === this.editingItem.imageUrl) return;
    this.editingItem.imageUrl = url;
    this.editingItem.crop = null;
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
      crop: imageUrl ? this.editingItem.crop ?? null : null,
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
          if (saved && !sameCrop(saved.crop, payload.crop)) {
            this.editingItem.id = saved.id;
            this.itemSaveError.set('Carte enregistrée, mais le serveur n’a pas confirmé le cadrage. Vérifiez la version du serveur.');
            return;
          }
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
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isUploadingImage = true;
    const target = this.editingItem;
    this.fileService.postFile(file, true).subscribe({
      next: (res: any) => {
        this.isUploadingImage = false;
        if (target !== this.editingItem) return;
        this.setItemImage(res.url || res.fileName);
        this.messageService.add({
          severity: 'success',
          summary: 'Artwork téléversé',
          detail: 'Image prête.',
        });
      },
      error: (err: HttpErrorResponse) => {
        this.isUploadingImage = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: err?.error?.message || 'Échec du téléversement.',
        });
      },
    });
  }

  // =========================================================
  // 4. KEYS & BOXES MANAGEMENT
  // =========================================================
  readonly keySaveError = signal('');
  readonly savingKey = signal(false);
  readonly grantKeyError = signal('');
  readonly grantingKey = signal(false);
  private readonly activatingKeyIds = signal<ReadonlySet<number>>(new Set());
  keyCollectionId: number | null = null;

  getEmptyKey(): BlindBoxKey {
    return {
      name: '',
      description: '',
      icon: 'pi pi-key',
      activated: true,
      color: '#f97316',
      blindBox: { name: '', description: '' },
    };
  }

  openCreateKey(): void {
    if (this.savingKey()) return;
    if (this.collections.length === 0) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Collection requise',
        detail: "Créez d’abord une collection avant de configurer une clé.",
      });
      return;
    }
    this.editingKey = this.getEmptyKey();
    this.keyCollectionId = this.collections[0].id ?? null;
    this.keySaveError.set('');
    this.showKeyDialog = true;
  }

  openEditKey(key: BlindBoxKey): void {
    if (this.savingKey() || this.activatingKey(key.id)) return;
    this.editingKey = {
      ...key,
      blindBox: { ...(key.blindBox ?? this.getEmptyKey().blindBox) },
    };
    this.keyCollectionId = key.blindBox?.collection?.id ?? key.blindBox?.collectionId ?? null;
    this.keySaveError.set('');
    this.showKeyDialog = true;
  }

  saveKey(): void {
    const key = this.editingKey;
    if (this.savingKey() || this.activatingKey(key.id)) return;
    const name = key.name?.trim();
    const boxName = key.blindBox.name?.trim();
    const collectionId = this.keyCollectionId;
    const color = '#' + (key.color?.trim() || '#f97316').replace(/^#/, '');
    if (!name || !boxName) {
      this.keySaveError.set('Indiquez le nom de la clé et celui du coffre.');
      return;
    }
    if (collectionId == null || !this.collections.some(c => c.id === collectionId)) {
      this.keySaveError.set('Sélectionnez une collection cible.');
      return;
    }
    if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)) {
      this.keySaveError.set('Saisissez une couleur hexadécimale valide.');
      return;
    }

    // The key endpoint resolves the collection by ID.
    const payload = {
      id: key.id,
      name,
      description: key.description,
      icon: key.icon?.trim() || 'pi pi-key',
      color,
      activated: !!key.activated,
      blindBox: {
        id: key.blindBox.id,
        name: boxName,
        description: key.blindBox.description,
        collection: { id: collectionId },
      },
    };
    this.keySaveError.set('');
    this.savingKey.set(true);
    this.subscription.add(this.blindBoxService.saveKey(payload as BlindBoxKey)
      .pipe(timeout(SAVE_TIMEOUT_MS), finalize(() => this.savingKey.set(false)))
      .subscribe({
        next: (saved) => {
          if (!saved?.id) {
            this.keySaveError.set('Le serveur n’a pas confirmé la sauvegarde de la clé.');
            return;
          }
          this.keys = this.keys.some(k => k.id === saved.id)
            ? this.keys.map(k => k.id === saved.id ? saved : k)
            : [...this.keys, saved];
          this.showKeyDialog = false;
          this.messageService.add({ severity: 'success', summary: 'Clé et coffre enregistrés' });
        },
        error: (err) => this.keySaveError.set(this.saveErrorMessage(err)),
      }));
  }

  openGrantKeyDialog(keyId?: number): void {
    if (this.grantingKey()) return;
    this.grantTargetUserId = this.householdMembers[0]?.id ?? null;
    this.grantTargetKeyId = keyId ?? this.keys[0]?.id ?? null;
    this.grantQuantity = 1;
    this.grantKeyError.set('');
    this.showGrantKeyDialog = true;
  }

  submitGrantKey(): void {
    if (this.grantingKey()) return;
    const userId = this.grantTargetUserId;
    const keyId = this.grantTargetKeyId;
    const quantity = this.grantQuantity;
    if (userId == null || keyId == null ||
        !this.householdMembers.some(member => member.id === userId) ||
        !this.keys.some(key => key.id === keyId)) {
      this.grantKeyError.set('Sélectionnez un destinataire et une clé.');
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2_147_483_647) {
      this.grantKeyError.set('Indiquez un nombre entier de clés entre 1 et 2 147 483 647.');
      return;
    }

    this.grantKeyError.set('');
    this.grantingKey.set(true);
    this.subscription.add(this.blindBoxService.grantKey(userId, keyId, quantity)
      .pipe(timeout(SAVE_TIMEOUT_MS), finalize(() => this.grantingKey.set(false)))
      .subscribe({
        next: () => {
          this.showGrantKeyDialog = false;
          this.messageService.add({
            severity: 'success',
            summary: 'Clés envoyées',
            detail: quantity === 1 ? '1 clé attribuée.' : `${quantity} clés attribuées.`,
          });
          this.soundService.playKeyAdded();
        },
        error: () => this.grantKeyError.set(
          'L’envoi n’a pas été confirmé. Vérifiez le solde du destinataire avant de réessayer.',
        ),
      }));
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

  activatingKey(id?: number): boolean {
    return id != null && this.activatingKeyIds().has(id);
  }

  changeActivationStatus(id?: number): void {
    if (id == null || this.activatingKey(id) ||
        (this.showKeyDialog && this.editingKey.id === id)) return;
    const key = this.keys.find(candidate => candidate.id === id);
    if (!key) return;

    this.activatingKeyIds.update(ids => new Set([...ids, id]));
    const done = () => this.activatingKeyIds.update(ids => {
      const remaining = new Set(ids);
      remaining.delete(id);
      return remaining;
    });
    this.subscription.add(this.blindBoxService.changeActivationKeyStatus(String(id))
      .pipe(timeout(SAVE_TIMEOUT_MS))
      .subscribe({
        next: () => {
          this.keys = this.keys.map(candidate =>
            candidate.id === id ? { ...candidate, activated: !key.activated } : candidate,
          );
          this.messageService.add({ severity: 'success', summary: 'Activation de la clé mise à jour' });
          this.subscription.add(this.blindBoxService.getKeys()
            .pipe(timeout(SAVE_TIMEOUT_MS), finalize(done))
            .subscribe({
              next: (keys) => {
                const updated = keys?.find(candidate => candidate.id === id);
                if (updated) this.keys = this.keys.map(candidate => candidate.id === id ? updated : candidate);
              },
              error: () => this.messageService.add({
                severity: 'warn',
                summary: 'Actualisation indisponible',
                detail: 'Rechargez la page pour vérifier le statut de la clé.',
              }),
            }));
        },
        error: () => {
          done();
          this.messageService.add({
            severity: 'error',
            summary: 'Activation non confirmée',
            detail: 'Rechargez la page pour vérifier le statut de la clé.',
          });
        },
      }));
  }
}
