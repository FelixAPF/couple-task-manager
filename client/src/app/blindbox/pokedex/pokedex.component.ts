import { OfflineStateService } from '../../service/offline-state.service';
import { CardCropDirective } from '../card-crop';
import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { map, timeout } from 'rxjs';
import { TenPackComponent } from './ten-pack.component';
import { isRankSound, rankClips, soundForRank } from '../reveal/sound-library';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SharedModule } from '../../shared.module';
import { BlindBoxService } from '../../service/blind-box.service';
import { HouseholdService } from '../../service/household.service';
import { SoundService } from '../../service/sound.service';
import { HapticService } from '../../service/haptic.service';
import { RevealFxComponent } from '../reveal/reveal-fx.component';
import { durationMs, effectLibrary, resolveEffects } from '../reveal/effect-library';
import { resolveRevealTier, RevealTier } from '../../utils/blindbox-tier.utils';
import {
  CollectionProgress,
  PokedexCard,
  UserKeyInventory,
  BlindBoxKey,
  UnboxResult,
  CardEffectType,
} from '../../model/blind-box.model';
import { MessageService } from 'primeng/api';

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
  imports: [CardCropDirective, CommonModule, FormsModule, SharedModule, RevealFxComponent, TenPackComponent],
  templateUrl: './pokedex.component.html',
  styleUrls: ['./pokedex.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class PokedexComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly offlineState = inject(OfflineStateService);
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
  confirmTen = false;
  openingTen = false;
  openError = '';
  tenResults: UnboxResult[] = [];

  get canClosePack(): boolean {
    return this.packStage === 'IDLE' || this.packStage === 'REVEALED' || this.packStage === 'BATCH';
  }
  activeKeyToOpen: BlindBoxKey | null = null;
  revealTier: RevealTier = 1;
  showRevealEffects = false;
  readonly motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  quietMode = this.readQuietMode();
  revealEffects: CardEffectType[] = [];

  revealResult: UnboxResult | null = null;
  forgeKeyOptions: { label: string; value: number }[] = [];
  forgeKeysLoading = false;
  forgeKeysError = false;

  // --- 1.D: FORGE / RECYCLAGE DES DOUBLONS ---
  showForgeDialog = false;
  selectedDuplicateIds: number[] = [];
  forgeTargetKeyId: number | null = null;
  forgeSearch = '';
  forgeRarityFilter: string = 'ALL';
  confirmForgeAll = false;
  isForging = false;
  cardTiltX = 0;
  cardTiltY = 0;
  cardGlareX = 50;
  cardGlareY = 50;
  packTiltX = 0;
  packTiltY = 0;
  packGlareX = 50;
  packGlareY = 50;

  packStage: 'IDLE' | 'TEARING' | 'EXTRACTING' | 'SUSPENSE' | 'TURNING' | 'REVEALED' | 'BATCH' =
    'IDLE';
  tearProgress = 0;
  tearDirection: 'ltr' | 'rtl' = 'ltr';
  isTearing = false;
  tearStartX = 0;
  private lastTearTickBucket = 0;
  private revealImpactTimer?: ReturnType<typeof setTimeout>;
  private unboxingTimers: ReturnType<typeof setTimeout>[] = [];

  // --- DETAIL MODAL ---
  showDetailDialog = false;
  inspectedCard: PokedexCard | null = null;
  readonly effectLibrary = effectLibrary;
  // Opening a collected card is an intentional preview, independent of draw odds.
  readonly detailTier: RevealTier = 4;
  detailEffects: CardEffectType[] = [];
  detailReplay = 0;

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
    this.offlineState.online$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      const hadCollection = !!this.selectedCollectionId;
      this.loadInitialData();
      if (hadCollection) this.loadPokedex();
      if (this.forgeKeysError) this.loadForgeKeys();
    });
    this.loadInitialData();
  }

  ngOnDestroy(): void {
    this.soundService.stopRaritySound();
    this.clearUnboxingTimers();
  }

  get activeKeyRemainingCount(): number {
    if (this.tenResults.length) return this.tenResults[0].remainingKeys;
    if (this.revealResult) return this.revealResult.remainingKeys;
    if (!this.activeKeyToOpen) return 0;
    const inv = this.userKeys.find((k) => k.key?.id === this.activeKeyToOpen?.id);
    return inv?.quantity ?? 0;
  }

  get activeStageGlow(): string {
    if (this.packStage === 'REVEALED') return this.revealResult?.item.rarity?.borderColor || '#d7be8c';
    return this.activeKeyToOpen?.color || '#d7be8c';
  }

  get isCardFlipped(): boolean {
    return this.packStage === 'TURNING' || this.packStage === 'REVEALED';
  }

  get subtleMotion(): boolean {
    return this.quietMode || this.motionPreference?.matches === true;
  }

  toggleQuietMode(): void {
    this.quietMode = !this.quietMode;
    clearTimeout(this.revealImpactTimer);
    this.soundService.stopRaritySound();
    this.showRevealEffects = false;
    try {
      localStorage.setItem('pokedex_quiet_opening', String(this.quietMode));
    } catch { /* Storage may be unavailable in private browsing. */ }
    this.onCardMouseLeave();
    this.onPackMouseLeave();
  }

  private readQuietMode(): boolean {
    try { return localStorage.getItem('pokedex_quiet_opening') === 'true'; }
    catch { return false; }
  }

  loadInitialData(): void {
    this.blindBoxService.getMyKeys().subscribe((keys) => {
      this.userKeys = keys;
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

  loadForgeKeys(): void {
    if (this.forgeKeysLoading) return;
    const previous = this.forgeTargetKeyId;
    this.forgeKeysLoading = true;
    this.forgeKeysError = false;
    this.forgeTargetKeyId = null;
    this.forgeKeyOptions = [];
    this.blindBoxService.getForgeKeys().pipe(timeout(10000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: keys => {
        this.forgeKeyOptions = keys.map(key => ({ label: key.name, value: key.id }));
        this.forgeTargetKeyId = keys.some(key => key.id === previous) ? previous : keys[0]?.id ?? null;
        this.forgeKeysLoading = false;
      },
      error: () => {
        this.forgeKeysLoading = false;
        this.forgeKeysError = true;
      },
    });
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

  onPackMouseMove(event: MouseEvent, packEl: HTMLElement): void {
    if (this.subtleMotion || this.packStage !== 'IDLE') return;
    const rect = packEl.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    this.packTiltX = ((y - rect.height / 2) / (rect.height / 2)) * -5;
    this.packTiltY = ((x - rect.width / 2) / (rect.width / 2)) * 5;
    this.packGlareX = Math.min(100, Math.max(0, (x / rect.width) * 100));
    this.packGlareY = Math.min(100, Math.max(0, (y / rect.height) * 100));
  }

  onPackMouseLeave(): void {
    this.packTiltX = 0;
    this.packTiltY = 0;
    this.packGlareX = 50;
    this.packGlareY = 50;
  }

  onCardMouseMove(event: MouseEvent | TouchEvent, cardEl: HTMLElement): void {
    if (this.subtleMotion || (this.packStage !== 'SUSPENSE' && this.packStage !== 'REVEALED')) return;
    const rect = cardEl.getBoundingClientRect();
    const clientX =
      'touches' in event ? event.touches[0].clientX : event.clientX;
    const clientY =
      'touches' in event ? event.touches[0].clientY : event.clientY;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    this.cardTiltX = ((y - centerY) / centerY) * -7;
    this.cardTiltY = ((x - centerX) / centerX) * 7;
    this.cardGlareX = Math.min(100, Math.max(0, (x / rect.width) * 100));
    this.cardGlareY = Math.min(100, Math.max(0, (y / rect.height) * 100));
  }

  onCardMouseLeave(): void {
    this.cardTiltX = 0;
    this.cardTiltY = 0;
    this.cardGlareX = 50;
    this.cardGlareY = 50;
  }

  flipRevealedCard(): void {
    const result = this.revealResult;
    if (this.packStage !== 'SUSPENSE' || !result) return;
    this.packStage = 'TURNING';
    this.onCardMouseLeave();
    const rank = result.item.rarity;
    const box = this.activeKeyToOpen?.blindBox;
    const collectionId = box?.collection?.id ?? box?.collectionId;
    const fallback = result.rarityOdds === undefined && collectionId && collectionId === this.selectedCollectionId
      ? this.cards.map(card => card.rarity) : [];
    const tier = resolveRevealTier(result.item, fallback, result.rarityOdds);
    const sound = soundForRank(rank?.revealSound, tier, rank?.displayOrder);
    const timing = sound && isRankSound(sound) ? rankClips[sound] : null;
    if (!timing) this.soundService.playCardFlip(0.1);

    // Start the cue when the card is face up, then land the effects on its impact.
    const reveal = () => {
      this.revealTier = tier;
      this.packStage = 'REVEALED';
      const revealStartedAt = Date.now();
      this.loadPokedex();
      if (this.subtleMotion) return;
      if (timing) this.soundService.playRaritySound(sound, tier, false, undefined, revealStartedAt);
      else if (sound) this.soundService.playRaritySound(sound, tier);
      const impact = () => {
        if (this.subtleMotion) return;
        if (tier >= 3) {
          this.revealEffects = resolveEffects(result.item, tier);
          this.showRevealEffects = true;
          this.scheduleTimer(() => this.showRevealEffects = false, durationMs(tier));
        }
        if (tier === 5) this.hapticService.heavy();
        else if (tier === 4) this.hapticService.medium();
        else this.hapticService.light();
      };
      if (timing?.impact) {
        const delay = Math.max(0, revealStartedAt + timing.impact - Date.now());
        this.revealImpactTimer = setTimeout(impact, delay);
      } else impact();
    };
    if (this.subtleMotion) reveal();
    else this.scheduleTimer(reveal, 240);
  }

  openAnother(): void {
    this.clearUnboxingTimers();
    this.soundService.stopRaritySound();
    this.openError = '';
    this.confirmTen = false;
    this.openingTen = false;
    this.tenResults = [];
    this.revealResult = null;
    this.revealTier = 1;
    this.revealEffects = [];
    this.showRevealEffects = false;
    this.packStage = 'IDLE';
    this.tearProgress = 0;
    this.tearDirection = 'ltr';
    this.lastTearTickBucket = 0;
    this.isTearing = false;
    this.onCardMouseLeave();
    this.onPackMouseLeave();
  }

  openUnboxingModal(key: BlindBoxKey): void {
    this.openAnother();
    this.activeKeyToOpen = key;
    this.showUnboxingDialog = true;
    this.soundService.playKeyClick();
  }

  closeUnboxing(): void {
    this.showUnboxingDialog = false;
    this.openAnother();
    this.activeKeyToOpen = null;
  }

  inspectCard(card: PokedexCard): void {
    if (!card.unlocked) return;
    this.soundService.playCardFlip();
    this.hapticService.light();
    this.inspectedCard = card;
    this.detailEffects = resolveEffects(card, this.detailTier);
    this.detailReplay = 0;
    this.showDetailDialog = true;
  }

  startTear(event: MouseEvent | TouchEvent, _packEl: HTMLElement): void {
    if (this.confirmTen || this.packStage !== 'IDLE') return;
    if ('touches' in event) event.preventDefault();
    this.isTearing = true;
    this.packStage = 'TEARING';
    this.lastTearTickBucket = 0;
    this.tearStartX =
      'touches' in event ? event.touches[0].clientX : event.clientX;
    this.soundService.playTearTick(0);
  }

  openForge(): void {
    this.soundService.playKeyClick();
    this.hapticService.light();
    this.selectedDuplicateIds = [];
    this.forgeSearch = '';
    this.forgeRarityFilter = 'ALL';
    this.confirmForgeAll = false;
    this.loadForgeKeys();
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
    const bucket = Math.floor(progress / 35);
    if (bucket > this.lastTearTickBucket) {
      this.lastTearTickBucket = bucket;
      this.soundService.playTearTick(progress);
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
      this.lastTearTickBucket = 0;
      this.packStage = 'IDLE';
    }
  }

  quickRip(): void {
    if (this.confirmTen) return;
    if (this.packStage !== 'IDLE' && this.packStage !== 'TEARING') return;
    this.isTearing = false;
    this.tearDirection = 'ltr';
    this.tearProgress = 100;
    this.finalizeRipping();
  }

  openTen(): void {
    if (!this.confirmTen || this.activeKeyRemainingCount < 10 || this.packStage !== 'IDLE') return;
    this.finalizeRipping(true);
  }

  private finalizeRipping(batch = false): void {
    const boxId = this.activeKeyToOpen?.blindBox?.id;
    if (!boxId || this.packStage === 'EXTRACTING') return;
    this.packStage = 'EXTRACTING';
    this.confirmTen = false;
    this.openingTen = batch;
    this.openError = '';
    const startedAt = Date.now();

    this.soundService.playSealBreak();
    if (!this.subtleMotion) this.hapticService.light();

    // A batch is one purchase. Never retry a spend automatically after a lost response.
    const opening = batch ? this.blindBoxService.openTen(boxId)
      : this.blindBoxService.openBox(boxId).pipe(map(result => [result]));
    opening.pipe(timeout(30000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (results) => {
        if (results?.length !== (batch ? 10 : 1)) {
          this.openFailed(true);
          return;
        }
        const inventory = this.userKeys.find(entry => entry.key.id === this.activeKeyToOpen?.id);
        if (inventory) inventory.quantity = results[0].remainingKeys;
        if (!batch && !this.subtleMotion) {
          const rank = results[0].item.rarity;
          this.soundService.prepareRaritySound(soundForRank(rank?.revealSound, 1, rank?.displayOrder));
        }
        const remainingSlideMs = this.subtleMotion ? 0 : Math.max(0, 480 - (Date.now() - startedAt));
        this.scheduleTimer(() => {
          if (batch) {
            this.tenResults = results;
            this.packStage = 'BATCH';
            this.loadPokedex();
          } else {
            this.revealResult = results[0];
            this.packStage = 'SUSPENSE';
          }
          this.loadInitialData();
        }, remainingSlideMs);
      },
      error: (err) => this.openFailed(batch && err?.status !== 400),
    });
  }

  private openFailed(uncertain: boolean): void {
    this.packStage = 'IDLE';
    this.openingTen = false;
    this.tearProgress = 0;
    this.lastTearTickBucket = 0;
    this.openError = uncertain
      ? 'Ouverture non confirmée. Vérifiez vos clés et votre collection avant de réessayer.'
      : 'Ouverture impossible. Vérifiez vos clés et les cartes disponibles.';
    this.loadInitialData();
    if (uncertain) this.loadPokedex();
  }

  private scheduleTimer(fn: () => void, ms: number): void {
    const id = setTimeout(fn, ms);
    this.unboxingTimers.push(id);
  }

  private clearUnboxingTimers(): void {
    clearTimeout(this.revealImpactTimer);
    for (const id of this.unboxingTimers) {
      clearTimeout(id);
    }
    this.unboxingTimers = [];
  }

  get forgeRarityOptions(): { label: string; value: string; color?: string }[] {
    const map = new Map<string, { label: string; value: string; color?: string; rate: number }>();
    for (const card of this.duplicateCards) {
      const name = card.rarity?.name;
      if (!name || map.has(name)) continue;
      map.set(name, {
        label: name,
        value: name,
        color: card.rarity?.badgeColor || card.rarity?.borderColor,
        rate: card.rarity?.defaultDropRate ?? 0,
      });
    }
    const sorted = Array.from(map.values())
      .sort((a, b) => b.rate - a.rate)
      .map(({ label, value, color }) => ({ label, value, color }));
    return [{ label: 'Toutes', value: 'ALL' }, ...sorted];
  }

  get filteredDuplicateCards(): PokedexCard[] {
    const q = this.forgeSearch.trim().toLowerCase();
    return [...this.duplicateCards]
      .filter((card) => {
        if (this.forgeRarityFilter !== 'ALL' && card.rarity?.name !== this.forgeRarityFilter) {
          return false;
        }
        if (!q) return true;
        return (
          card.name?.toLowerCase().includes(q) ||
          card.rarity?.name?.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rateDiff = (b.rarity?.defaultDropRate ?? 0) - (a.rarity?.defaultDropRate ?? 0);
        if (rateDiff !== 0) return rateDiff;
        return (b.count - 1) - (a.count - 1);
      });
  }

  get maxForgeableKeys(): number {
    return Math.floor(this.totalDuplicatesCount / 3);
  }

  get forgeAllBurnCount(): number {
    return this.maxForgeableKeys * 3;
  }

  get forgeAllLeftoverCount(): number {
    return this.totalDuplicatesCount - this.forgeAllBurnCount;
  }

  get forgeTargetKeyLabel(): string {
    return (
      this.forgeKeyOptions.find((o) => o.value === this.forgeTargetKeyId)?.label ||
      'Clé'
    );
  }

  get forgeAltarSlots(): (PokedexCard | null)[] {
    const slots: (PokedexCard | null)[] = [];
    for (let i = 0; i < 3; i++) {
      const id = this.selectedDuplicateIds[i];
      slots.push(
        id !== undefined ? this.cards.find((c) => c.id === id) ?? null : null
      );
    }
    return slots;
  }

  getSpareCount(card: PokedexCard): number {
    return Math.max(0, (card.count || 0) - 1);
  }

  getSelectedCountForCard(cardId: number): number {
    return this.selectedDuplicateIds.filter((id) => id === cardId).length;
  }

  removeSlotAt(index: number): void {
    if (index < 0 || index >= this.selectedDuplicateIds.length) return;
    this.hapticService.light();
    this.selectedDuplicateIds.splice(index, 1);
    this.confirmForgeAll = false;
  }

  clearForgeSelection(): void {
    this.selectedDuplicateIds = [];
    this.confirmForgeAll = false;
  }

  addDuplicateCopy(card: PokedexCard, event?: Event): void {
    event?.stopPropagation();
    const spare = this.getSpareCount(card);
    const chosen = this.getSelectedCountForCard(card.id);
    if (this.selectedDuplicateIds.length >= 3 || chosen >= spare) return;
    this.hapticService.light();
    this.confirmForgeAll = false;
    this.selectedDuplicateIds.push(card.id);
  }

  removeDuplicateCopy(card: PokedexCard, event?: Event): void {
    event?.stopPropagation();
    const idx = this.selectedDuplicateIds.lastIndexOf(card.id);
    if (idx === -1) return;
    this.hapticService.light();
    this.confirmForgeAll = false;
    this.selectedDuplicateIds.splice(idx, 1);
  }

  autoSelectThree(): void {
    this.confirmForgeAll = false;
    this.selectedDuplicateIds = this.buildSpareBurnList(3);
    if (this.selectedDuplicateIds.length === 3) {
      this.soundService.playKeyClick();
      this.hapticService.light();
    }
  }

  private buildSpareBurnList(maxItems: number): number[] {
    // Always consume most common cards first so rarer duplicates remain spared when count % 3 != 0.
    const ordered = [...this.duplicateCards].sort(
      (a, b) => (b.rarity?.defaultDropRate ?? 0) - (a.rarity?.defaultDropRate ?? 0)
    );
    const ids: number[] = [];
    for (const card of ordered) {
      const spare = this.getSpareCount(card);
      for (let i = 0; i < spare && ids.length < maxItems; i++) {
        ids.push(card.id);
      }
      if (ids.length >= maxItems) break;
    }
    return ids;
  }

  toggleSelectDuplicate(card: PokedexCard): void {
    const spare = this.getSpareCount(card);
    const chosen = this.getSelectedCountForCard(card.id);
    this.confirmForgeAll = false;
    if (this.selectedDuplicateIds.length < 3 && chosen < spare) {
      this.hapticService.light();
      this.selectedDuplicateIds.push(card.id);
    } else if (chosen > 0) {
      this.removeDuplicateCopy(card);
    }
  }

  confirmRecycle(): void {
    if (this.selectedDuplicateIds.length !== 3 || !this.forgeTargetKeyId || this.isForging) {
      return;
    }
    this.executeForge(this.selectedDuplicateIds);
  }

  requestForgeAll(): void {
    if (this.maxForgeableKeys < 1 || !this.forgeTargetKeyId || this.isForging) {
      return;
    }
    this.hapticService.light();
    this.confirmForgeAll = true;
  }

  cancelForgeAll(): void {
    this.confirmForgeAll = false;
  }

  confirmForgeAllDuplicates(): void {
    const burnCount = this.forgeAllBurnCount;
    if (burnCount < 3 || !this.forgeTargetKeyId || this.isForging) return;
    const itemIds = this.buildSpareBurnList(burnCount);
    if (itemIds.length < 3) return;
    this.executeForge(itemIds);
  }

  private executeForge(itemIds: number[]): void {
    if (!this.forgeTargetKeyId || itemIds.length < 3) return;
    this.isForging = true;
    this.confirmForgeAll = false;
    this.soundService.playForgeAudio();
    this.hapticService.heavy();

    const expectedKeys = Math.floor(itemIds.length / 3);
    this.blindBoxService
      .recycleDuplicates(itemIds, this.forgeTargetKeyId)
      .subscribe({
        next: (res) => {
          const forged = res?.keysForged ?? expectedKeys;
          const burned = res?.burnedCount ?? itemIds.length;
          this.isForging = false;
          this.selectedDuplicateIds = [];
          if (this.totalDuplicatesCount - burned < 3) {
            this.showForgeDialog = false;
          }
          this.loadInitialData();
          this.loadCollections();
          this.loadPokedex();
          this.soundService.playKeyAdded();
          this.messageService.add({
            severity: 'success',
            summary: forged > 1 ? `Forge massive réussie ! (+${forged} clés)` : 'Transmutation réussie !',
            detail: `${burned} doublons forgés en ${forged} clé${forged > 1 ? 's' : ''} (${this.forgeTargetKeyLabel}).`,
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
