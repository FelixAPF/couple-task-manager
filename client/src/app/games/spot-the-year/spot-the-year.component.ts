import { CommonModule } from '@angular/common';
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import * as QRCode from 'qrcode';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { ToastModule } from 'primeng/toast';
import { TooltipModule } from 'primeng/tooltip';
import { firstValueFrom } from 'rxjs';
import { HouseholdService } from '../../service/household.service';
import {
  PlayableTrackInput,
  SpotTheYearGameStateDto,
  SpotifyGameService,
  SpotifyPlaylistSummary,
  SpotifyTrackRaw,
} from './spotify-game.service';

export interface ProcessedTrack {
  id: string;
  name: string;
  artist: string;
  albumName: string;
  year: string;
  yearNum: number;
  qrCodeDataUrl: string;
  spotifyUri: string;
  albumArtUrl: string;
  previewUrl?: string | null;
  durationMs?: number;
}

export interface HitsterPlayer {
  id: string;
  name: string;
  colorIndex: number;
  tokens: number;
  timeline: ProcessedTrack[];
}

export interface TimelineSlot {
  index: number;
  label: string;
  minYear: number;
  maxYear: number;
}

export type GameMode = 'hitster' | 'free';

@Component({
  selector: 'app-spot-the-year',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    ButtonModule,
    DialogModule,
    InputTextModule,
    SelectModule,
    ToastModule,
    TooltipModule,
  ],
  providers: [MessageService],
  templateUrl: './spot-the-year.component.html',
  styleUrl: './spot-the-year.component.css',
})
export class SpotTheYearComponent implements OnInit, OnDestroy {
  public spotifyService = inject(SpotifyGameService);
  private householdService = inject(HouseholdService);
  private messageService = inject(MessageService);

  // Setup & Playlists
  public playlistUrl = '';
  public userPlaylists = signal<SpotifyPlaylistSummary[]>([]);
  public isLoadingPlaylists = signal<boolean>(false);
  public isLoadingTracks = signal<boolean>(false);
  public errorMessage = signal<string | null>(null);
  public showRedirectHelp = signal<boolean>(false);

  // Mode & Players Setup
  public gameMode = signal<GameMode>('hitster');
  public autoPlayOnDraw = signal<boolean>(true);
  public targetCardsToWin = signal<number>(8);
  public setupPlayers = signal<{ id: string; name: string; colorIndex: number }[]>([]);
  public newPlayerName = '';

  // Saved DB game state
  public savedGameState = signal<SpotTheYearGameStateDto | null>(null);
  public isResumingSavedGame = signal<boolean>(false);

  // Active Game State
  public isLoaded = signal<boolean>(false);
  public activePlaylistName = signal<string>('');
  public activePlaylistImage = signal<string | null>(null);
  public availableTracks = signal<ProcessedTrack[]>([]);
  public completedTracks = signal<ProcessedTrack[]>([]);
  public scoreCount = signal<number>(0);
  public streakCount = signal<number>(0);
  public showAllQrGrid = signal<boolean>(false);

  // Hitster Timeline Game State
  public players = signal<HitsterPlayer[]>([]);
  public currentPlayerIndex = signal<number>(0);
  public winnerPlayer = signal<HitsterPlayer | null>(null);

  // Modal / Card Draw State
  public isCardModalOpen = signal<boolean>(false);
  public selectedCard = signal<ProcessedTrack | null>(null);
  public isFlipped = signal<boolean>(false);
  public isPlaybackBusy = signal<boolean>(false);
  public showQrInModal = signal<boolean>(false);
  public hasStartedAudioInModal = signal<boolean>(false);
  public roundScored = signal<boolean>(false);
  public selectedSlotIndex = signal<number | null>(null);
  public bonusTitleArtistGuessed = signal<boolean>(false);
  public lastPlacementCorrect = signal<boolean | null>(null);

  // Live service signals
  public connection = this.spotifyService.connection;
  public devices = this.spotifyService.devices;
  public isLoadingConnection = this.spotifyService.isLoadingConnection;
  public isPlaying = this.spotifyService.isPlaying;
  public playbackProgressMs = this.spotifyService.playbackProgressMs;
  public playbackDurationMs = this.spotifyService.playbackDurationMs;
  public activePlaybackEngine = this.spotifyService.activePlaybackEngine;

  public remainingCount = computed(() => this.availableTracks().length);
  public playedCount = computed(() => this.completedTracks().length);
  public totalCount = computed(
    () => this.availableTracks().length + this.completedTracks().length
  );
  public progressPercent = computed(() => {
    const total = this.totalCount();
    return total > 0 ? Math.round((this.playedCount() / total) * 100) : 0;
  });

  public playbackPercent = computed(() => {
    const dur = this.playbackDurationMs();
    const cur = this.playbackProgressMs();
    if (!dur || dur <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((cur / dur) * 100)));
  });

  public activePlayer = computed(() => {
    const list = this.players();
    if (list.length === 0) return null;
    return list[this.currentPlayerIndex() % list.length] ?? list[0];
  });

  /**
   * Computes interactive placement gaps around the active player's sorted timeline cards.
   */
  public timelineSlots = computed<TimelineSlot[]>(() => {
    const player = this.activePlayer();
    const timeline = player?.timeline ?? [];
    if (timeline.length === 0) {
      return [
        {
          index: 0,
          label: 'Placer comme 1re carte',
          minYear: 0,
          maxYear: 9999,
        },
      ];
    }

    const slots: TimelineSlot[] = [];
    slots.push({
      index: 0,
      label: `Avant ${timeline[0].yearNum}`,
      minYear: 0,
      maxYear: timeline[0].yearNum,
    });

    for (let i = 0; i < timeline.length - 1; i++) {
      const left = timeline[i].yearNum;
      const right = timeline[i + 1].yearNum;
      slots.push({
        index: i + 1,
        label: left === right ? `Ex-aequo ${left}` : `${left} – ${right}`,
        minYear: left,
        maxYear: right,
      });
    }

    const lastYear = timeline[timeline.length - 1].yearNum;
    slots.push({
      index: timeline.length,
      label: `Après ${lastYear}`,
      minYear: lastYear,
      maxYear: 9999,
    });

    return slots;
  });

  public deviceOptions = computed(() => {
    const options: { label: string; value: string }[] = [
      {
        label: 'Lecteur caché dans l’app (Recommandé)',
        value: 'in-app',
      },
    ];

    const webId = this.spotifyService.webPlayerDeviceId();
    for (const d of this.devices()) {
      if (d.id && d.id !== webId) {
        options.push({
          label: `Enceinte · ${d.name} (${this.formatDeviceType(d.type)})`,
          value: d.id,
        });
      }
    }
    return options;
  });

  public get selectedDeviceIdModel(): string {
    return this.spotifyService.selectedDeviceId() || 'in-app';
  }

  public set selectedDeviceIdModel(deviceId: string) {
    this.spotifyService.selectedDeviceId.set(deviceId || 'in-app');
  }

  public get currentRedirectUri(): string {
    return this.spotifyService.getRedirectUri();
  }

  async ngOnInit(): Promise<void> {
    await this.initializeView();
  }

  ngOnDestroy(): void {
    void this.cleanupModalState(false);
  }

  private async initializeView(): Promise<void> {
    await this.initSetupPlayersFromHousehold();

    const conn = await this.spotifyService.loadPersistedConnection();

    try {
      const saved = await this.spotifyService.getGameState();
      this.savedGameState.set(saved);
    } catch (e) {
      console.warn('Could not load saved game state:', e);
    }

    if (conn.connected) {
      await Promise.all([
        this.loadUserPlaylists(),
        this.spotifyService.refreshDevices(),
      ]);
      if ((conn.spotifyProduct || '').toLowerCase() === 'premium') {
        void this.spotifyService.ensureWebPlayerReady();
      }
    }
  }

  private async initSetupPlayersFromHousehold(): Promise<void> {
    if (this.setupPlayers().length > 0) return;
    try {
      const hh = await firstValueFrom(this.householdService.retrieveHousehold());
      const members = hh?.members ?? [];
      if (members.length > 0) {
        this.setupPlayers.set(
          members.map((m, i) => ({
            id: `hh-${m.id}`,
            name: m.name,
            colorIndex: i % 4,
          }))
        );
        return;
      }
    } catch {}

    this.setupPlayers.set([
      { id: 'p-1', name: 'Joueur 1', colorIndex: 0 },
      { id: 'p-2', name: 'Joueur 2', colorIndex: 1 },
    ]);
  }

  public addSetupPlayer(): void {
    const trimmed = this.newPlayerName.trim();
    if (!trimmed) return;
    this.setupPlayers.update((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        name: trimmed,
        colorIndex: prev.length % 4,
      },
    ]);
    this.newPlayerName = '';
  }

  public removeSetupPlayer(id: string): void {
    if (this.setupPlayers().length <= 1) return;
    this.setupPlayers.update((prev) => prev.filter((p) => p.id !== id));
  }

  public async connectSpotify(): Promise<void> {
    try {
      await this.spotifyService.startSpotifyLogin();
    } catch (err: any) {
      this.errorMessage.set(
        err?.message || 'Impossible de lancer la connexion Spotify.'
      );
      this.showRedirectHelp.set(true);
    }
  }

  public async disconnectSpotify(): Promise<void> {
    await this.cleanupModalState(false);
    await this.spotifyService.disconnectSpotify();
    this.userPlaylists.set([]);
    this.isLoaded.set(false);
    this.availableTracks.set([]);
    this.completedTracks.set([]);
    this.players.set([]);
    this.messageService.add({
      severity: 'info',
      summary: 'Spotify déconnecté',
      detail: 'Ton compte Spotify a été dissocié.',
    });
  }

  public async refreshDevices(): Promise<void> {
    const devices = await this.spotifyService.refreshDevices();
    if ((this.connection().spotifyProduct || '').toLowerCase() === 'premium') {
      await this.spotifyService.ensureWebPlayerReady();
    }
    this.messageService.add({
      severity: 'success',
      summary: 'Appareils actualisés',
      detail: `${devices.length} appareil(s) Spotify externe(s) détecté(s). Le lecteur caché reste actif.`,
    });
  }

  public async loadUserPlaylists(): Promise<void> {
    this.isLoadingPlaylists.set(true);
    try {
      const playlists = await this.spotifyService.getUserPlaylists();
      this.userPlaylists.set(playlists);
    } catch (err) {
      console.warn('Could not fetch user playlists:', err);
    } finally {
      this.isLoadingPlaylists.set(false);
    }
  }

  public async selectQuickPlaylist(playlist: SpotifyPlaylistSummary): Promise<void> {
    this.playlistUrl = `https://open.spotify.com/playlist/${playlist.id}`;
    await this.processPlaylist(false);
  }

  public async resumeSavedGame(): Promise<void> {
    const saved = this.savedGameState();
    if (!saved?.hasSavedGame || !saved.playlistUrl) return;
    this.isResumingSavedGame.set(true);
    this.playlistUrl = saved.playlistUrl;
    await this.processPlaylist(true);
    this.isResumingSavedGame.set(false);
  }

  public async startFreshSavedGame(): Promise<void> {
    await this.spotifyService.clearGameState();
    this.savedGameState.set(null);
    this.scoreCount.set(0);
    this.streakCount.set(0);
    this.winnerPlayer.set(null);
    this.messageService.add({
      severity: 'info',
      summary: 'Nouvelle partie prête',
      detail: 'Choisis une playlist ci-dessous pour démarrer.',
    });
  }

  public async processPlaylist(restoreFromSaved = false): Promise<void> {
    this.errorMessage.set(null);

    if (!this.playlistUrl.trim()) {
      this.errorMessage.set('Colle un lien ou un ID de playlist Spotify.');
      return;
    }

    const playlistId = this.spotifyService.extractPlaylistId(this.playlistUrl);
    if (!playlistId) {
      this.errorMessage.set(
        'Lien de playlist Spotify invalide. Exemple : https://open.spotify.com/playlist/...'
      );
      return;
    }

    const token = await this.spotifyService.getValidAccessToken();
    if (!token) {
      this.errorMessage.set(
        'Ta session Spotify doit être reconnectée pour charger les pistes.'
      );
      return;
    }

    this.isLoadingTracks.set(true);
    this.availableTracks.set([]);
    this.completedTracks.set([]);
    this.winnerPlayer.set(null);

    try {
      const [details, rawTracks] = await Promise.all([
        this.spotifyService.getPlaylistDetails(playlistId),
        this.spotifyService.getAllPlaylistTracks(playlistId),
      ]);

      const processed = await Promise.all(
        rawTracks.map((t) => this.buildProcessedTrack(t))
      );

      const uniqueMap = new Map<string, ProcessedTrack>();
      for (const item of processed) {
        if (!uniqueMap.has(item.id) && item.yearNum > 0) {
          uniqueMap.set(item.id, item);
        }
      }
      const allUnique = Array.from(uniqueMap.values());

      if (allUnique.length === 0) {
        this.errorMessage.set(
          'Aucune piste avec une année de sortie valide trouvée dans cette playlist.'
        );
        this.isLoadingTracks.set(false);
        return;
      }

      const saved = restoreFromSaved ? this.savedGameState() : null;
      const completedSet = new Set(saved?.completedTrackIds ?? []);

      if (restoreFromSaved && saved?.hasSavedGame) {
        this.availableTracks.set(
          allUnique.filter((t) => !completedSet.has(t.id))
        );
        const byId = new Map(allUnique.map((t) => [t.id, t]));
        const restoredCompleted: ProcessedTrack[] = [];
        for (const id of saved.completedTrackIds) {
          const found = byId.get(id);
          if (found) restoredCompleted.push(found);
        }
        this.completedTracks.set(restoredCompleted);
        this.scoreCount.set(saved.scoreCount ?? 0);
        this.streakCount.set(saved.streakCount ?? 0);
      } else {
        this.availableTracks.set(allUnique);
        this.completedTracks.set([]);
        this.scoreCount.set(0);
        this.streakCount.set(0);
      }

      // Initialize Hitster players & starting timeline cards
      if (this.gameMode() === 'hitster') {
        this.dealStartingHitsterCards();
      } else {
        this.players.set([]);
      }

      this.activePlaylistName.set(details.name || 'Playlist Spotify');
      this.activePlaylistImage.set(details.imageUrl || null);
      this.isLoaded.set(true);
      this.showAllQrGrid.set(false);

      await this.persistCurrentGame();
    } catch (err: any) {
      console.error('Failed to process playlist:', err);
      this.errorMessage.set(
        err?.message ||
          'Erreur lors du chargement de la playlist. Vérifie que la playlist est accessible.'
      );
    } finally {
      this.isLoadingTracks.set(false);
    }
  }

  private dealStartingHitsterCards(): void {
    const deck = [...this.availableTracks()];
    const starterPlayers: HitsterPlayer[] = this.setupPlayers().map((p) => {
      let starterTimeline: ProcessedTrack[] = [];
      if (deck.length > 0) {
        const idx = Math.floor(Math.random() * deck.length);
        const [starter] = deck.splice(idx, 1);
        starterTimeline = [starter];
      }
      return {
        id: p.id,
        name: p.name,
        colorIndex: p.colorIndex,
        tokens: 2,
        timeline: starterTimeline,
      };
    });

    this.availableTracks.set(deck);
    this.players.set(starterPlayers);
    this.currentPlayerIndex.set(0);
    this.winnerPlayer.set(null);
  }

  private async buildProcessedTrack(raw: SpotifyTrackRaw): Promise<ProcessedTrack> {
    const uri = raw.uri || `spotify:track:${raw.id}`;
    const yearStr = this.spotifyService.getYearFromReleaseDate(raw.album?.release_date);
    const parsedYear = Number.parseInt(yearStr, 10);

    const qrDataUrl = await QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 240,
      color: {
        dark: '#1e1b4b',
        light: '#ffffff',
      },
    });

    return {
      id: raw.id,
      name: raw.name,
      artist: raw.artists?.map((a) => a.name).join(', ') || 'Artiste inconnu',
      albumName: raw.album?.name || '',
      year: yearStr,
      yearNum: Number.isFinite(parsedYear) ? parsedYear : 0,
      qrCodeDataUrl: qrDataUrl,
      spotifyUri: uri,
      albumArtUrl: raw.album?.images?.[0]?.url || '',
      previewUrl: raw.preview_url || null,
      durationMs: raw.duration_ms ?? 0,
    };
  }

  public async selectRandomCard(): Promise<void> {
    const available = this.availableTracks();
    if (available.length === 0) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Playlist terminée !',
        detail: 'Toutes les cartes ont été tirées.',
      });
      return;
    }

    const randomIndex = Math.floor(Math.random() * available.length);
    const chosen = available[randomIndex];

    const nextAvailable = available.filter((_, idx) => idx !== randomIndex);
    this.availableTracks.set(nextAvailable);
    this.completedTracks.update((prev) => [chosen, ...prev]);

    this.openCardModal(chosen, false);

    // Pre-fetch audio preview quietly so it is instant even if SDK needs fallback
    const prefetchPromise = this.spotifyService.prefetchTrackPreview(
      this.toPlayable(chosen)
    );

    if (this.autoPlayOnDraw()) {
      await prefetchPromise;
      await this.startPlaybackInternal(false);
    }

    await this.persistCurrentGame();
  }

  public reopenPlayedCard(card: ProcessedTrack): void {
    this.openCardModal(card, true);
  }

  private openCardModal(card: ProcessedTrack, startRevealed: boolean): void {
    this.selectedCard.set(card);
    this.isFlipped.set(startRevealed);
    this.hasStartedAudioInModal.set(false);
    this.showQrInModal.set(false);
    this.roundScored.set(startRevealed);
    this.selectedSlotIndex.set(null);
    this.bonusTitleArtistGuessed.set(false);
    this.lastPlacementCorrect.set(null);
    this.spotifyService.setMysteryMaskState(!startRevealed, this.toPlayable(card));
    this.isCardModalOpen.set(true);
  }

  public toggleCardFlip(): void {
    const next = !this.isFlipped();
    // In Hitster mode, if player already chose a timeline slot, validate on flip
    if (next && this.gameMode() === 'hitster' && !this.roundScored()) {
      const slotIdx = this.selectedSlotIndex();
      if (slotIdx !== null) {
        void this.validateHitsterPlacement();
        return;
      }
    }

    this.isFlipped.set(next);
    const card = this.selectedCard();
    if (card) {
      this.spotifyService.setMysteryMaskState(!next, this.toPlayable(card));
    }
  }

  public selectTimelineSlot(slotIndex: number, event?: Event): void {
    event?.stopPropagation();
    if (this.roundScored()) return;
    this.selectedSlotIndex.set(slotIndex);
  }

  public async validateHitsterPlacement(event?: Event): Promise<void> {
    event?.stopPropagation();
    const card = this.selectedCard();
    const slotIdx = this.selectedSlotIndex();
    const player = this.activePlayer();
    const slots = this.timelineSlots();

    if (!card || !player || slotIdx === null || this.roundScored()) return;
    const chosenSlot = slots[slotIdx];
    if (!chosenSlot) return;

    const isCorrect =
      card.yearNum >= chosenSlot.minYear && card.yearNum <= chosenSlot.maxYear;

    this.roundScored.set(true);
    this.lastPlacementCorrect.set(isCorrect);
    this.isFlipped.set(true);
    this.spotifyService.setMysteryMaskState(false, this.toPlayable(card));

    const earnedBonus = this.bonusTitleArtistGuessed() ? 1 : 0;

    if (isCorrect) {
      this.scoreCount.update((s) => s + 1);
      this.streakCount.update((s) => s + 1);

      this.players.update((list) =>
        list.map((p) => {
          if (p.id !== player.id) return p;
          const updatedTimeline = [...p.timeline, card].sort(
            (a, b) => a.yearNum - b.yearNum
          );
          return {
            ...p,
            tokens: p.tokens + earnedBonus,
            timeline: updatedTimeline,
          };
        })
      );

      const updatedWinner = this.players().find(
        (p) => p.id === player.id && p.timeline.length >= this.targetCardsToWin()
      );
      if (updatedWinner) {
        this.winnerPlayer.set(updatedWinner);
      }
    } else {
      this.streakCount.set(0);
      if (earnedBonus > 0) {
        this.players.update((list) =>
          list.map((p) =>
            p.id === player.id ? { ...p, tokens: p.tokens + earnedBonus } : p
          )
        );
      }
    }

    await this.persistCurrentGame();
  }

  public async togglePlayback(event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.isPlaybackBusy()) return;

    if (this.isPlaying()) {
      await this.spotifyService.pausePlayback();
      return;
    }

    await this.startPlaybackInternal(this.hasStartedAudioInModal());
  }

  private async startPlaybackInternal(isResume: boolean): Promise<void> {
    const card = this.selectedCard();
    if (!card || this.isPlaybackBusy()) return;

    this.isPlaybackBusy.set(true);
    try {
      await this.spotifyService.playTrack(this.toPlayable(card), {
        isResume,
        hideMetadata: !this.isFlipped(),
      });
      this.hasStartedAudioInModal.set(true);
    } catch (err: any) {
      this.messageService.add({
        severity: 'error',
        summary: 'Lecture audio indisponible',
        detail:
          err?.message ||
          'Aucun extrait audio trouvé pour ce morceau.',
      });
    } finally {
      this.isPlaybackBusy.set(false);
    }
  }

  public async onSeekBarClick(event: MouseEvent): Promise<void> {
    event.stopPropagation();
    const target = event.currentTarget as HTMLElement | null;
    const dur = this.playbackDurationMs();
    if (!target || !dur || dur <= 0) return;

    const rect = target.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    await this.spotifyService.seekTo(Math.round(ratio * dur));
  }

  public async markRoundResult(correct: boolean): Promise<void> {
    if (this.roundScored()) return;
    this.roundScored.set(true);

    if (correct) {
      this.scoreCount.update((s) => s + 1);
      this.streakCount.update((s) => s + 1);
    } else {
      this.streakCount.set(0);
    }

    await this.persistCurrentGame();
  }

  public async advanceTurnAndDrawNext(): Promise<void> {
    if (this.gameMode() === 'hitster' && this.players().length > 1) {
      this.currentPlayerIndex.update((i) => (i + 1) % this.players().length);
    }
    await this.cleanupModalState(false);

    if (this.winnerPlayer()) {
      this.isCardModalOpen.set(false);
      return;
    }

    if (this.availableTracks().length > 0) {
      await this.selectRandomCard();
    } else {
      this.isCardModalOpen.set(false);
    }
  }

  public async closeCardModal(): Promise<void> {
    if (
      this.gameMode() === 'hitster' &&
      this.roundScored() &&
      this.players().length > 1
    ) {
      this.currentPlayerIndex.update((i) => (i + 1) % this.players().length);
    }
    this.isCardModalOpen.set(false);
    await this.cleanupModalState(false);
  }

  public async cleanupModalState(clearSelected = true): Promise<void> {
    await this.spotifyService.stopPlayback();
    this.hasStartedAudioInModal.set(false);
    if (clearSelected) {
      this.selectedCard.set(null);
    }
  }

  public async resetAndChangePlaylist(): Promise<void> {
    await this.cleanupModalState(true);
    this.isCardModalOpen.set(false);
    this.isLoaded.set(false);
    this.availableTracks.set([]);
    this.completedTracks.set([]);
    this.players.set([]);
    this.winnerPlayer.set(null);
    this.scoreCount.set(0);
    this.streakCount.set(0);
    this.showAllQrGrid.set(false);
    await this.spotifyService.clearGameState();
    this.savedGameState.set(null);
  }

  public toggleQrInModal(event?: Event): void {
    event?.stopPropagation();
    this.showQrInModal.update((v) => !v);
  }

  public async copyRedirectUri(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.currentRedirectUri);
      this.messageService.add({
        severity: 'success',
        summary: 'URI copiée',
        detail: 'URI de redirection copiée dans le presse-papiers.',
      });
    } catch {}
  }

  public formatMs(ms: number): string {
    if (!ms || ms < 0) return '0:00';
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
  }

  public getPlayerGradient(colorIndex: number): string {
    const gradients = [
      'from-indigo-500 to-violet-600',
      'from-emerald-500 to-teal-600',
      'from-rose-500 to-pink-600',
      'from-amber-500 to-orange-600',
    ];
    return gradients[colorIndex % gradients.length];
  }

  private toPlayable(card: ProcessedTrack): PlayableTrackInput {
    return {
      id: card.id,
      name: card.name,
      artist: card.artist,
      spotifyUri: card.spotifyUri,
      previewUrl: card.previewUrl,
      durationMs: card.durationMs,
      albumName: card.albumName,
      albumArtUrl: card.albumArtUrl,
      year: card.year,
    };
  }

  private async persistCurrentGame(): Promise<void> {
    if (!this.isLoaded()) return;
    try {
      const saved = await this.spotifyService.saveGameState({
        playlistUrl: this.playlistUrl,
        playlistName: this.activePlaylistName(),
        completedTrackIds: this.completedTracks().map((t) => t.id),
        scoreCount: this.scoreCount(),
        streakCount: this.streakCount(),
      });
      this.savedGameState.set(saved);
    } catch (err) {
      console.warn('Could not persist game state to backend:', err);
    }
  }

  public formatDeviceType(type: string): string {
    const t = (type || '').toLowerCase();
    if (t === 'computer') return 'Ordi';
    if (t === 'smartphone') return 'Mobile';
    if (t === 'speaker') return 'Enceinte';
    if (t === 'tv') return 'TV';
    return type || 'Appareil';
  }

  public trackById(_: number, track: ProcessedTrack): string {
    return track.id;
  }
}
