import {
  Component,
  OnDestroy,
  OnInit,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SharedModule } from '../../shared.module';
import { BlindBoxService } from '../../service/blind-box.service';
import { HouseholdService } from '../../service/household.service';
import { SoundService } from '../../service/sound.service';
import { HapticService } from '../../service/haptic.service';
import {
  getRevealTierMeta,
  resolveRevealTier,
  RevealTier,
  RevealTierMeta,
} from '../../utils/blindbox-tier.utils';
import {
  CollectionProgress,
  PokedexCard,
  UserKeyInventory,
  BlindBoxKey,
  UnboxResult,
  BlindBoxRarity,
  CardEffectType,
} from '../../model/blind-box.model';
import { MessageService } from 'primeng/api';
import confetti from 'canvas-confetti';

export type CardStatusFilter = 'ALL' | 'UNLOCKED' | 'LOCKED';

export interface CollectionBannerTheme {
  slug: string;
  accentColor: string;
  gradient: string;
  motifType:
    | 'sharingan'
    | 'menos_grande'
    | 'straw_hat'
    | 'triforce'
    | 'default';
  rotationDuration: string;
}

export const COLLECTION_THEMES: Record<string, CollectionBannerTheme> = {
  naruto: {
    slug: 'naruto',
    accentColor: '#ff2a2a',
    gradient:
      'radial-gradient(ellipse at 85% 50%, rgba(239, 68, 68, 0.35), rgba(185, 28, 28, 0.12) 45%, transparent 70%)',
    motifType: 'sharingan',
    rotationDuration: '28s',
  },
  bleach: {
    slug: 'bleach',
    accentColor: '#c084fc',
    gradient:
      'radial-gradient(ellipse at 85% 50%, rgba(147, 51, 234, 0.38), rgba(255, 0, 85, 0.15) 45%, transparent 70%)',
    motifType: 'menos_grande',
    rotationDuration: '36s',
  },
  one_piece: {
    slug: 'one_piece',
    accentColor: '#f59e0b',
    gradient:
      'radial-gradient(ellipse at 85% 50%, rgba(245, 158, 11, 0.32), rgba(220, 38, 38, 0.12) 45%, transparent 70%)',
    motifType: 'straw_hat',
    rotationDuration: '32s',
  },
  zelda: {
    slug: 'zelda',
    accentColor: '#eab308',
    gradient:
      'radial-gradient(ellipse at 85% 50%, rgba(234, 179, 8, 0.30), rgba(161, 98, 7, 0.10) 45%, transparent 70%)',
    motifType: 'triforce',
    rotationDuration: '26s',
  },
  default: {
    slug: 'default',
    accentColor: '#ffd166',
    gradient:
      'radial-gradient(ellipse at 85% 50%, rgba(255, 209, 102, 0.20), rgba(255, 209, 102, 0.05) 45%, transparent 70%)',
    motifType: 'default',
    rotationDuration: '32s',
  },
};

export interface RarityFilterOption {
  id: number | null;
  name: string;
  borderColor: string;
  badgeColor: string;
  count: number;
}

@Component({
  selector: 'app-pokedex',
  standalone: true,
  imports: [CommonModule, FormsModule, SharedModule],
  templateUrl: './pokedex.component.html',
  styleUrls: ['./pokedex.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class PokedexComponent implements OnInit, OnDestroy {
  private blindBoxService = inject(BlindBoxService);
  private householdService = inject(HouseholdService);
  private messageService = inject(MessageService);
  public soundService = inject(SoundService);
  public hapticService = inject(HapticService);

  collections: CollectionProgress[] = [];
  selectedCollectionId: number | null = null;
  cards: PokedexCard[] = [];
  filteredCards: PokedexCard[] = [];
  isLoadingCards = true;

  userKeys: UserKeyInventory[] = [];
  canInspectPartner = false;
  householdMembers: any[] = [];
  viewingUserId: number | null = null;
  currentUserId: number | null = null;

  // --- FILTRES ---
  searchQuery: string = '';
  selectedRarityId: number | null = null;
  statusFilter: CardStatusFilter = 'ALL';
  availableRarities: RarityFilterOption[] = [];

  // --- 1.B: UNBOXING ---
  showUnboxingDialog = false;
  activeKeyToOpen: BlindBoxKey | null = null;
  isUnboxingRunning = false;
  isShaking = false;
  isBursting = false;

  isCardFlipped = false;
  revealResult: UnboxResult | null = null;
  forgeKeyOptions: { label: string; value: number }[] = [];
  allAvailableKeys: BlindBoxKey[] = [];

  // --- 1.D: FORGE / RECYCLAGE DES DOUBLONS ---
  showForgeDialog = false;
  selectedDuplicateIds: number[] = [];
  forgeTargetKeyId: number | null = null;
  isForging = false;
  cardTiltX = 0;
  cardTiltY = 0;
  cardGlareX = 50;
  cardGlareY = 50;
  packTiltX = 0;
  packTiltY = 0;
  packGlareX = 50;
  packGlareY = 50;

  packStage: 'IDLE' | 'TEARING' | 'EXTRACTING' | 'SUSPENSE' | 'REVEALED' =
    'IDLE';
  tearProgress = 0;
  tearDirection: 'ltr' | 'rtl' = 'ltr';
  isTearing = false;
  tearStartX = 0;
  showFlashBurst = false;
  isHoveringSuspenseCard = false;
  arenaShakeLevel: 'none' | 'medium' | 'heavy' | 'mythic' = 'none';
  ambientParticles: { left: number; delay: number; duration: number; size: number; drift: number }[] = [];
  private activeBoxRarities: BlindBoxRarity[] = [];
  private lastTearTickBucket = -1;
  private unboxingTimers: ReturnType<typeof setTimeout>[] = [];

  // --- DETAIL MODAL ---
  showDetailDialog = false;
  inspectedCard: PokedexCard | null = null;

  get currentCollection(): CollectionProgress | undefined {
    return this.collections.find((c) => c.id === this.selectedCollectionId);
  }

  get activeTheme(): CollectionBannerTheme {
    const rawName = (this.currentCollection?.name || '').toLowerCase();
    if (rawName.includes('naruto')) return COLLECTION_THEMES['naruto'];
    if (rawName.includes('bleach')) return COLLECTION_THEMES['bleach'];
    if (rawName.includes('piece')) return COLLECTION_THEMES['one_piece'];
    if (rawName.includes('zelda')) return COLLECTION_THEMES['zelda'];
    return COLLECTION_THEMES['default'];
  }

  get isCollectionCompleted(): boolean {
    const col = this.currentCollection;
    return (
      !!col &&
      col.totalItemsCount > 0 &&
      col.ownedItemsCount >= col.totalItemsCount
    );
  }

  get unlockedCardsCount(): number {
    return this.cards.filter((c) => c.unlocked).length;
  }

  get missingCardsCount(): number {
    return this.cards.filter((c) => !c.unlocked).length;
  }

  get duplicateCards(): PokedexCard[] {
    return this.cards.filter((c) => c.unlocked && c.count > 1);
  }

  get totalDuplicatesCount(): number {
    return this.cards.reduce(
      (sum, c) => sum + (c.unlocked && c.count > 1 ? c.count - 1 : 0),
      0
    );
  }

  ngOnInit(): void {
    this.loadInitialData();
  }

  ngOnDestroy(): void {
    this.clearUnboxingTimers();
  }

  get activeKeyRemainingCount(): number {
    if (this.revealResult) return this.revealResult.remainingKeys;
    if (!this.activeKeyToOpen) return 0;
    const inv = this.userKeys.find((k) => k.key?.id === this.activeKeyToOpen?.id);
    return inv?.quantity ?? 0;
  }

  get activeStageGlow(): string {
    if (
      (this.packStage === 'SUSPENSE' || this.packStage === 'REVEALED') &&
      this.revealResult?.item?.rarity?.borderColor
    ) {
      return this.revealResult.item.rarity.borderColor;
    }
    return this.activeKeyToOpen?.color || '#ffd166';
  }

  get collectionRarities(): BlindBoxRarity[] {
    if (this.activeBoxRarities.length > 0) {
      return this.activeBoxRarities;
    }
    return this.cards
      .map((c) => c.rarity)
      .filter((r): r is BlindBoxRarity => !!r);
  }

  get revealTier(): RevealTier {
    return resolveRevealTier(this.revealResult?.item, this.collectionRarities);
  }

  get revealTierMeta(): RevealTierMeta {
    return getRevealTierMeta(this.revealTier);
  }

  get isHighTierReveal(): boolean {
    return this.revealTier >= 3;
  }

  // --- 1. LISTE DES 20 EFFETS POUR LA GALERIE SHOWCASE ---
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

  // --- 2. OPTIONS DU DROPDOWN DE SURCHARGE DE CARTE ---
  cardOverrideOptions = [
    { label: '🛡️ Hériter de la Rareté (Par défaut)', value: null },
    ...this.allEffectsList.map((e) => ({
      label: `${e.label}`,
      value: e.value,
    })),
  ];

  // --- 3. VARIABLES ET MÉTHODE DE LA GALERIE SHOWCASE ---
  showEffectsShowcaseDialog: boolean = false;
  showcaseEffect: CardEffectType = 'FLAMES';

  openEffectsShowcase(): void {
    this.showEffectsShowcaseDialog = true;
  }

  // --- 4. RÉSOLUTION UNIVERSELLE DES EFFETS (SURCHARGE A, RARETÉ B OU COMBINÉ) ---
  getCardEffectClasses(
    card:
      | {
          rarity?: BlindBoxRarity;
          overrideEffectType?: CardEffectType | null;
          combineEffects?: boolean;
        }
      | null
      | undefined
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

  loadInitialData(): void {
    this.blindBoxService.getMyKeys().subscribe((keys) => {
      this.userKeys = keys;
      this.buildForgeKeyOptions();
    });

    this.blindBoxService.getKeys().subscribe({
      next: (allKeys) => {
        this.allAvailableKeys = allKeys || [];
        this.buildForgeKeyOptions();
      },
      error: () => this.buildForgeKeyOptions(),
    });

    this.blindBoxService
      .isInspectionEnabled()
      .subscribe((enabled) => (this.canInspectPartner = enabled));

    this.householdService.retrieveHousehold().subscribe((hh) => {
      if (hh?.members) {
        this.householdMembers = hh.members;
        this.currentUserId = hh.currentUser?.id || null;
        if (!this.viewingUserId) {
          this.viewingUserId = this.currentUserId;
        }
        this.loadCollections();
      }
    });
  }

  loadCollections(): void {
    this.blindBoxService
      .getCollections(this.viewingUserId || undefined)
      .subscribe((cols) => {
        this.collections = cols;
        if (cols.length > 0 && !this.selectedCollectionId) {
          this.selectCollection(cols[0].id);
        }
      });
  }

  buildForgeKeyOptions(): void {
    const keyMap = new Map<number, string>();

    if (this.allAvailableKeys && this.allAvailableKeys.length > 0) {
      this.allAvailableKeys.forEach((k) => {
        if (k.id) keyMap.set(k.id, k.name);
      });
    }

    if (this.userKeys && this.userKeys.length > 0) {
      this.userKeys.forEach((inv) => {
        if (inv.key?.id) keyMap.set(inv.key.id, inv.key.name);
      });
    }

    this.forgeKeyOptions = Array.from(keyMap.entries()).map(([id, name]) => ({
      label: name,
      value: id,
    }));

    if (!this.forgeTargetKeyId && this.forgeKeyOptions.length > 0) {
      this.forgeTargetKeyId = this.forgeKeyOptions[0].value;
    }
  }

  selectCollection(id: number): void {
    this.selectedCollectionId = id;
    this.selectedRarityId = null;
    this.statusFilter = 'ALL';
    this.loadPokedex();
  }

  switchMemberView(userId: number): void {
    if (this.viewingUserId === userId) return;
    this.hapticService.light();
    this.viewingUserId = userId;
    this.loadCollections();
    this.loadPokedex();
  }

  isCurrentMember(userId: number): boolean {
    return this.currentUserId === userId;
  }

  loadPokedex(): void {
    if (!this.selectedCollectionId) return;
    this.isLoadingCards = true;
    this.blindBoxService
      .getPokedex(this.selectedCollectionId, this.viewingUserId || undefined)
      .subscribe({
        next: (cards) => {
          this.cards = cards.map((c) => ({
            ...c,
            unlocked: c.unlocked ?? (c as any).isUnlocked ?? c.count > 0,
          }));
          this.updateAvailableRarities();
          this.applyFilters();
          this.isLoadingCards = false;
        },
        error: () => (this.isLoadingCards = false),
      });
  }

  updateAvailableRarities(): void {
    const rarityMap = new Map<
      number,
      { option: RarityFilterOption; order: number }
    >();
    for (const card of this.cards) {
      if (card.rarity && card.rarity.id != null) {
        if (!rarityMap.has(card.rarity.id)) {
          rarityMap.set(card.rarity.id, {
            option: {
              id: card.rarity.id,
              name: card.rarity.name,
              borderColor: card.rarity.borderColor,
              badgeColor: card.rarity.badgeColor,
              count: 0,
            },
            order: card.rarity.displayOrder ?? 0,
          });
        }
        rarityMap.get(card.rarity.id)!.option.count++;
      }
    }
    this.availableRarities = Array.from(rarityMap.values())
      .sort((a, b) => a.order - b.order)
      .map((entry) => entry.option);
  }

  setStatusFilter(status: CardStatusFilter): void {
    this.hapticService.light();
    this.statusFilter = status;
    this.applyFilters();
  }

  selectRarity(rarityId: number | null): void {
    this.hapticService.light();
    this.selectedRarityId = rarityId;
    this.applyFilters();
  }

  applyFilters(): void {
    const term = this.searchQuery.trim().toLowerCase();

    this.filteredCards = this.cards.filter((card) => {
      if (this.statusFilter === 'UNLOCKED' && !card.unlocked) return false;
      if (this.statusFilter === 'LOCKED' && card.unlocked) return false;

      if (
        this.selectedRarityId !== null &&
        card.rarity?.id !== this.selectedRarityId
      ) {
        return false;
      }

      if (term) {
        if (card.unlocked) {
          const matchesName =
            card.name && card.name.toLowerCase().includes(term);
          const matchesSubtitle =
            card.subtitle && card.subtitle.toLowerCase().includes(term);
          const numStr = String(card.itemNumber);
          const matchesNum =
            numStr.includes(term) || numStr.padStart(3, '0').includes(term);
          const matchesRarity =
            card.rarity?.name && card.rarity.name.toLowerCase().includes(term);
          return matchesName || matchesSubtitle || matchesNum || matchesRarity;
        } else {
          const cleanTerm = term.replace(/^n[°o\s#]*/i, '').trim();
          const isNumeric = /^\d+$/.test(cleanTerm);
          if (!isNumeric) return false;
          const numStr = String(card.itemNumber);
          return numStr === cleanTerm || numStr.padStart(3, '0') === cleanTerm;
        }
      }

      return true;
    });
  }

  clearSearch(): void {
    this.searchQuery = '';
    this.applyFilters();
  }

  clearFilters(): void {
    this.searchQuery = '';
    this.selectedRarityId = null;
    this.statusFilter = 'ALL';
    this.applyFilters();
  }

  openPack(): void {
    if (!this.activeKeyToOpen?.blindBox?.id || this.isUnboxingRunning) return;
    this.isUnboxingRunning = true;
    this.isShaking = true;
    this.soundService.playKeyClick();
    this.hapticService.light();

    setTimeout(() => this.hapticService.light(), 200);
    setTimeout(() => this.hapticService.medium(), 420);

    setTimeout(() => {
      this.isShaking = false;
      this.isBursting = true;
      this.soundService.playSealBreak();
      this.hapticService.heavy();

      confetti({
        particleCount: 55,
        spread: 100,
        startVelocity: 42,
        ticks: 60,
        origin: { y: 0.45 },
        colors: ['#ffffff', '#ffd166', '#fff4d6'],
      });

      this.blindBoxService
        .openBox(this.activeKeyToOpen!.blindBox.id!)
        .subscribe({
          next: (res) => {
            this.revealResult = res;
            this.isUnboxingRunning = false;
            this.isBursting = false;
            this.loadInitialData();
            this.loadCollections();
            this.loadPokedex();

            setTimeout(() => {
              this.flipRevealedCard();
            }, 550);
          },
          error: (err) => {
            this.isUnboxingRunning = false;
            this.isBursting = false;
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: err?.error?.message || "Impossible d'ouvrir le coffre",
            });
          },
        });
    }, 650);
  }

  onPackMouseMove(event: MouseEvent, packEl: HTMLElement): void {
    if (this.packStage !== 'IDLE') return;
    const rect = packEl.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    this.packTiltX = ((y - rect.height / 2) / (rect.height / 2)) * -12;
    this.packTiltY = ((x - rect.width / 2) / (rect.width / 2)) * 12;
    this.packGlareX = Math.min(100, Math.max(0, (x / rect.width) * 100));
    this.packGlareY = Math.min(100, Math.max(0, (y / rect.height) * 100));
  }

  onPackMouseLeave(): void {
    this.packTiltX = 0;
    this.packTiltY = 0;
    this.packGlareX = 50;
    this.packGlareY = 50;
  }

  onCardHoverEnter(): void {
    if (this.packStage !== 'SUSPENSE') return;
    if (!this.isHoveringSuspenseCard) {
      this.isHoveringSuspenseCard = true;
      this.soundService.playTierHoverHum(this.revealTier);
      if (this.revealTier >= 3) {
        this.hapticService.light();
      }
    }
  }

  onCardMouseMove(event: MouseEvent | TouchEvent, cardEl: HTMLElement): void {
    if (this.packStage !== 'SUSPENSE' && this.packStage !== 'REVEALED') return;
    if (this.packStage === 'SUSPENSE') {
      this.onCardHoverEnter();
    }
    const rect = cardEl.getBoundingClientRect();
    const clientX =
      'touches' in event ? event.touches[0].clientX : event.clientX;
    const clientY =
      'touches' in event ? event.touches[0].clientY : event.clientY;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    this.cardTiltX = ((y - centerY) / centerY) * -16;
    this.cardTiltY = ((x - centerX) / centerX) * 16;
    this.cardGlareX = Math.min(100, Math.max(0, (x / rect.width) * 100));
    this.cardGlareY = Math.min(100, Math.max(0, (y / rect.height) * 100));
  }

  onCardMouseLeave(): void {
    this.isHoveringSuspenseCard = false;
    this.cardTiltX = 0;
    this.cardTiltY = 0;
    this.cardGlareX = 50;
    this.cardGlareY = 50;
  }

  flipRevealedCard(): void {
    if (this.packStage !== 'SUSPENSE' || !this.revealResult) return;
    const tier = this.revealTier;
    this.packStage = 'REVEALED';
    this.isCardFlipped = true;
    this.isHoveringSuspenseCard = false;
    this.cardTiltX = 0;
    this.cardTiltY = 0;
    this.triggerFlashBurst();

    if (tier >= 5) {
      this.triggerArenaShake('mythic');
    } else if (tier === 4) {
      this.triggerArenaShake('heavy');
    } else if (tier === 3) {
      this.triggerArenaShake('medium');
    }

    this.hapticService.heavy();
    this.soundService.playCardFlip();
    const revealEffect =
      this.revealResult?.item?.overrideEffectType ||
      this.revealResult?.item?.rarity?.effectType ||
      'STANDARD';
    this.soundService.playRevealSound(revealEffect);
    this.soundService.playRarityFanfare(tier >= 3, tier);

    const rarityColor =
      this.revealResult?.item?.rarity?.borderColor || '#ffd166';
    const colors =
      tier >= 5
        ? [rarityColor, '#ffd166', '#3fd9ff', '#ff4b3e', '#ffffff']
        : tier === 4
          ? [rarityColor, '#ffd166', '#ff9f1c', '#ffffff']
          : [rarityColor, '#ffd166', '#ffffff'];

    confetti({
      particleCount: tier >= 4 ? 115 : tier === 3 ? 80 : tier === 2 ? 65 : 45,
      spread: 80 + tier * 6,
      startVelocity: 38 + tier * 4,
      origin: { y: 0.55 },
      colors,
    });

    if (tier >= 3) {
      this.scheduleTimer(() => {
        confetti({
          particleCount: tier >= 4 ? 60 : 35,
          angle: 60,
          spread: 60,
          origin: { x: 0.08, y: 0.65 },
          colors,
        });
        confetti({
          particleCount: tier >= 4 ? 60 : 35,
          angle: 120,
          spread: 60,
          origin: { x: 0.92, y: 0.65 },
          colors,
        });
      }, 160);
    }

    if (tier >= 5) {
      this.scheduleTimer(() => {
        confetti({
          particleCount: 85,
          spread: 130,
          startVelocity: 28,
          origin: { x: 0.5, y: 0.12 },
          colors,
        });
      }, 420);
    }
  }

  openAnother(): void {
    this.clearUnboxingTimers();
    this.revealResult = null;
    this.packStage = 'IDLE';
    this.tearProgress = 0;
    this.tearDirection = 'ltr';
    this.lastTearTickBucket = -1;
    this.isCardFlipped = false;
    this.showFlashBurst = false;
    this.arenaShakeLevel = 'none';
    this.ambientParticles = [];
    this.onCardMouseLeave();
    this.onPackMouseLeave();
  }

  openUnboxingModal(key: BlindBoxKey): void {
    this.clearUnboxingTimers();
    this.soundService.playKeyClick();
    this.hapticService.light();
    this.activeKeyToOpen = key;
    this.activeBoxRarities = [];
    const targetCollectionId = key?.blindBox?.collection?.id ?? key?.blindBox?.collectionId;
    if (targetCollectionId && targetCollectionId !== this.selectedCollectionId) {
      this.blindBoxService
        .getPokedex(targetCollectionId, this.currentUserId || undefined)
        .subscribe({
          next: (cards) => {
            this.activeBoxRarities = (cards || [])
              .map((c) => c.rarity)
              .filter((r): r is BlindBoxRarity => !!r);
          },
          error: () => {},
        });
    }
    this.revealResult = null;
    this.packStage = 'IDLE';
    this.tearProgress = 0;
    this.tearDirection = 'ltr';
    this.lastTearTickBucket = -1;
    this.isTearing = false;
    this.isCardFlipped = false;
    this.showFlashBurst = false;
    this.arenaShakeLevel = 'none';
    this.ambientParticles = [];
    this.onCardMouseLeave();
    this.onPackMouseLeave();
    this.showUnboxingDialog = true;
  }

  closeUnboxing(): void {
    this.clearUnboxingTimers();
    this.showUnboxingDialog = false;
    this.revealResult = null;
    this.packStage = 'IDLE';
    this.tearProgress = 0;
    this.isTearing = false;
    this.isCardFlipped = false;
    this.showFlashBurst = false;
    this.arenaShakeLevel = 'none';
    this.ambientParticles = [];
  }

  inspectCard(card: PokedexCard): void {
    if (!card.unlocked) return;
    this.soundService.playCardFlip();
    this.hapticService.light();
    this.inspectedCard = card;
    this.showDetailDialog = true;
  }

  startTear(event: MouseEvent | TouchEvent, _packEl: HTMLElement): void {
    if (this.packStage !== 'IDLE') return;
    if ('touches' in event) event.preventDefault();
    this.isTearing = true;
    this.packStage = 'TEARING';
    this.lastTearTickBucket = -1;
    this.tearStartX =
      'touches' in event ? event.touches[0].clientX : event.clientX;
    this.soundService.playTearTick(0);
    this.hapticService.light();
  }

  openForge(): void {
    this.soundService.playKeyClick();
    this.hapticService.light();
    this.selectedDuplicateIds = [];
    this.buildForgeKeyOptions();
    if (!this.forgeTargetKeyId && this.forgeKeyOptions.length > 0) {
      this.forgeTargetKeyId = this.forgeKeyOptions[0].value;
    }
    this.showForgeDialog = true;
  }

  moveTear(event: MouseEvent | TouchEvent, packEl: HTMLElement): void {
    if (!this.isTearing || this.packStage !== 'TEARING') return;
    if ('touches' in event) event.preventDefault();
    const currentX =
      'touches' in event ? event.touches[0].clientX : event.clientX;
    const rect = packEl.getBoundingClientRect();

    const deltaX = currentX - this.tearStartX;
    this.tearDirection = deltaX < 0 ? 'rtl' : 'ltr';
    const distanceTorn = Math.abs(deltaX);
    const tearWidth = rect.width * 0.78;
    const progress = Math.min(
      100,
      Math.max(0, (distanceTorn / tearWidth) * 100)
    );

    this.tearProgress = progress;
    const bucket = Math.floor(progress / 15);
    if (bucket > this.lastTearTickBucket) {
      this.lastTearTickBucket = bucket;
      this.soundService.playTearTick(progress);
      this.hapticService.light();
    }

    if (this.tearProgress >= 92) {
      this.isTearing = false;
      this.tearProgress = 100;
      this.finalizeRipping();
    }
  }

  endTear(): void {
    if (!this.isTearing) return;
    this.isTearing = false;
    if (this.tearProgress >= 65) {
      this.tearProgress = 100;
      this.finalizeRipping();
    } else {
      this.tearProgress = 0;
      this.lastTearTickBucket = -1;
      this.packStage = 'IDLE';
    }
  }

  quickRip(): void {
    if (this.packStage !== 'IDLE' && this.packStage !== 'TEARING') return;
    this.isTearing = false;
    this.tearDirection = 'ltr';
    this.tearProgress = 100;
    this.finalizeRipping();
  }

  private finalizeRipping(): void {
    if (!this.activeKeyToOpen?.blindBox?.id) return;
    this.packStage = 'EXTRACTING';
    const startedAt = Date.now();

    this.soundService.playSealBreak();
    this.soundService.playChargingRumble();
    this.hapticService.heavy();

    this.blindBoxService.openBox(this.activeKeyToOpen.blindBox.id).subscribe({
      next: (res) => {
        this.revealResult = res;
        this.ambientParticles = this.buildAmbientParticles(
          getRevealTierMeta(
            resolveRevealTier(res?.item, this.collectionRarities)
          ).particleCount
        );
        const elapsed = Date.now() - startedAt;
        const remainingChargeMs = Math.max(0, 1050 - elapsed);

        this.scheduleTimer(() => {
          this.triggerFlashBurst();
          this.triggerArenaShake('medium');
          this.soundService.playBurstExplosion();
          this.hapticService.heavy();

          const glowColor = res?.item?.rarity?.borderColor || '#ffd166';
          confetti({
            particleCount: 75,
            spread: 115,
            startVelocity: 46,
            origin: { y: 0.48 },
            colors: [glowColor, '#ffd166', '#ffffff'],
          });

          this.packStage = 'SUSPENSE';
          this.loadInitialData();
          this.loadCollections();
          this.loadPokedex();
        }, remainingChargeMs);
      },
      error: (err) => {
        this.packStage = 'IDLE';
        this.tearProgress = 0;
        this.lastTearTickBucket = -1;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: err?.error?.message || "Impossible d'ouvrir le coffre",
        });
      },
    });
  }

  private buildAmbientParticles(count: number) {
    return Array.from({ length: count }, (_, idx) => ({
      left: Math.round(((idx * 37) % 92) + 4),
      delay: Number((((idx * 0.27) % 2.4)).toFixed(2)),
      duration: Number((2.2 + ((idx * 0.43) % 2.1)).toFixed(2)),
      size: 4 + (idx % 5) * 2,
      drift: ((idx % 2 === 0 ? 1 : -1) * (12 + (idx % 4) * 8)),
    }));
  }

  private triggerArenaShake(level: 'medium' | 'heavy' | 'mythic'): void {
    this.arenaShakeLevel = 'none';
    this.scheduleTimer(() => {
      this.arenaShakeLevel = level;
      this.scheduleTimer(() => {
        this.arenaShakeLevel = 'none';
      }, level === 'mythic' ? 750 : 550);
    }, 10);
  }

  private triggerFlashBurst(): void {
    this.showFlashBurst = false;
    this.scheduleTimer(() => {
      this.showFlashBurst = true;
      this.scheduleTimer(() => {
        this.showFlashBurst = false;
      }, 550);
    }, 10);
  }

  private scheduleTimer(fn: () => void, ms: number): void {
    const id = setTimeout(fn, ms);
    this.unboxingTimers.push(id);
  }

  private clearUnboxingTimers(): void {
    for (const id of this.unboxingTimers) {
      clearTimeout(id);
    }
    this.unboxingTimers = [];
  }

  toggleSelectDuplicate(card: PokedexCard): void {
    this.hapticService.light();
    const idx = this.selectedDuplicateIds.indexOf(card.id);
    if (idx > -1) {
      this.selectedDuplicateIds.splice(idx, 1);
    } else {
      if (this.selectedDuplicateIds.length < 3) {
        this.selectedDuplicateIds.push(card.id);
      }
    }
  }

  confirmRecycle(): void {
    if (this.selectedDuplicateIds.length !== 3 || !this.forgeTargetKeyId)
      return;
    this.isForging = true;
    this.soundService.playForgeAudio();
    this.hapticService.heavy();

    this.blindBoxService
      .recycleDuplicates(this.selectedDuplicateIds, this.forgeTargetKeyId)
      .subscribe({
        next: () => {
          this.isForging = false;
          this.showForgeDialog = false;
          this.loadInitialData();
          this.loadCollections();
          this.loadPokedex();
          this.soundService.playKeyAdded();
          this.messageService.add({
            severity: 'success',
            summary: 'Transmutation réussie !',
            detail: '3 doublons ont été forgés en 1 nouvelle clé !',
          });
        },
        error: (err) => {
          this.isForging = false;
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: err?.error?.message || 'Échec de la transmutation.',
          });
        },
      });
  }
}
