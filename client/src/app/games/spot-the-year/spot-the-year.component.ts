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
  spotifyYear?: string;
  yearSource?: string;
  qrCodeDataUrl: string;
  spotifyUri: string;
  albumArtUrl: string;
  previewUrl?: string | null;
  durationMs?: number;
}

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
  private messageService = inject(MessageService);

  // Setup & Playlists
  public playlistUrl = '';
  public userPlaylists = signal<SpotifyPlaylistSummary[]>([]);
  public isLoadingPlaylists = signal<boolean>(false);
  public isLoadingTracks = signal<boolean>(false);
  public errorMessage = signal<string | null>(null);
  public showRedirectHelp = signal<boolean>(false);
  public autoPlayOnDraw = signal<boolean>(true);

  // Saved DB game state
  public savedGameState = signal<SpotTheYearGameStateDto | null>(null);
  public isResumingSavedGame = signal<boolean>(false);

  // Active Deck State
  public isLoaded = signal<boolean>(false);
  public activePlaylistName = signal<string>('');
  public activePlaylistImage = signal<string | null>(null);
  public availableTracks = signal<ProcessedTrack[]>([]);
  public completedTracks = signal<ProcessedTrack[]>([]);
  public scoreCount = signal<number>(0);
  public streakCount = signal<number>(0);
  public showAllQrGrid = signal<boolean>(false);

  // Modal / Card Draw State
  public isCardModalOpen = signal<boolean>(false);
  public selectedCard = signal<ProcessedTrack | null>(null);
  public isFlipped = signal<boolean>(false);
  public isPlaybackBusy = signal<boolean>(false);
  public isResolvingOriginalYear = signal<boolean>(false);
  public showQrInModal = signal<boolean>(false);
  public hasStartedAudioInModal = signal<boolean>(false);
  public roundScored = signal<boolean>(false);
  private metadataInFlightPromise: Promise<void> | null = null;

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
    this.messageService.add({
      severity: 'info',
      summary: 'Nouvelle pioche prête',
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
      spotifyYear: yearStr,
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
        summary: 'Pioche terminée !',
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

    // Resolve audio preview + true original release year in parallel while listening
    const metadataTask = this.enrichTrackMetadata(chosen);
    this.trackMetadataTask(metadataTask);

    if (this.autoPlayOnDraw()) {
      await metadataTask;
      await this.startPlaybackInternal(false);
    }

    await this.persistCurrentGame();
  }

  public reopenPlayedCard(card: ProcessedTrack): void {
    this.openCardModal(card, true);
    if (!card.yearSource) {
      this.trackMetadataTask(this.enrichTrackMetadata(card));
    }
  }

  private trackMetadataTask(task: Promise<void>): void {
    this.metadataInFlightPromise = task;
    void task.finally(() => {
      if (this.metadataInFlightPromise === task) {
        this.metadataInFlightPromise = null;
      }
    });
  }

  private async enrichTrackMetadata(card: ProcessedTrack): Promise<void> {
    try {
      const meta = await this.spotifyService.resolveTrackMetadata(
        this.toPlayable(card)
      );
      const resolvedYearNum = meta.originalYear
        ? Number.parseInt(meta.originalYear, 10)
        : 0;
      const shouldUpdateYear =
        Boolean(meta.originalYear) &&
        Number.isFinite(resolvedYearNum) &&
        resolvedYearNum > 0 &&
        (card.yearNum <= 0 || resolvedYearNum <= card.yearNum);

      const updated: ProcessedTrack = {
        ...card,
        previewUrl: card.previewUrl || meta.previewUrl || null,
        year: shouldUpdateYear && meta.originalYear ? meta.originalYear : card.year,
        yearNum: shouldUpdateYear ? resolvedYearNum : card.yearNum,
        yearSource: meta.yearSource || 'spotify',
      };

      this.completedTracks.update((list) =>
        list.map((t) => (t.id === card.id ? updated : t))
      );

      if (this.selectedCard()?.id === card.id) {
        this.selectedCard.set(updated);
        this.spotifyService.setMysteryMaskState(
          !this.isFlipped(),
          this.toPlayable(updated)
        );
      }
    } catch {
      // Keep Spotify fallback date silently on network failure
    }
  }

  private openCardModal(card: ProcessedTrack, startRevealed: boolean): void {
    this.selectedCard.set(card);
    this.isFlipped.set(startRevealed);
    this.hasStartedAudioInModal.set(false);
    this.showQrInModal.set(false);
    this.roundScored.set(startRevealed);
    this.spotifyService.setMysteryMaskState(!startRevealed, this.toPlayable(card));
    this.isCardModalOpen.set(true);
  }

  public async toggleCardFlip(): Promise<void> {
    const next = !this.isFlipped();
    if (next && this.metadataInFlightPromise) {
      this.isResolvingOriginalYear.set(true);
      try {
        await this.metadataInFlightPromise;
      } finally {
        this.isResolvingOriginalYear.set(false);
      }
    }

    this.isFlipped.set(next);
    const card = this.selectedCard();
    if (card) {
      this.spotifyService.setMysteryMaskState(!next, this.toPlayable(card));
    }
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

  public async drawNextCard(): Promise<void> {
    await this.cleanupModalState(false);

    if (this.availableTracks().length > 0) {
      await this.selectRandomCard();
    } else {
      this.isCardModalOpen.set(false);
    }
  }

  public async closeCardModal(): Promise<void> {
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
