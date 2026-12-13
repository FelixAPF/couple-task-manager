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
  SpotTheYearGameStateDto,
  SpotifyDevice,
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
  qrCodeDataUrl: string;
  spotifyUri: string;
  albumArtUrl: string;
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

  // Modal / Card Draw State
  public isCardModalOpen = signal<boolean>(false);
  public selectedCard = signal<ProcessedTrack | null>(null);
  public isFlipped = signal<boolean>(false);
  public isPlaying = signal<boolean>(false);
  public isPlaybackBusy = signal<boolean>(false);
  public showQrInModal = signal<boolean>(false);
  public hasStartedAudioInModal = signal<boolean>(false);
  public roundScored = signal<boolean>(false);

  // Derived signals
  public connection = this.spotifyService.connection;
  public devices = this.spotifyService.devices;
  public isLoadingConnection = this.spotifyService.isLoadingConnection;

  public remainingCount = computed(() => this.availableTracks().length);
  public playedCount = computed(() => this.completedTracks().length);
  public totalCount = computed(
    () => this.availableTracks().length + this.completedTracks().length
  );
  public progressPercent = computed(() => {
    const total = this.totalCount();
    return total > 0 ? Math.round((this.playedCount() / total) * 100) : 0;
  });

  public deviceOptions = computed(() => {
    const webId = this.spotifyService.webPlayerDeviceId();
    const list: { label: string; value: string; icon: string }[] = [];

    if (webId) {
      list.push({
        label: 'Ce navigateur (Web Player)',
        value: webId,
        icon: 'pi pi-desktop',
      });
    }

    for (const d of this.devices()) {
      if (d.id !== webId) {
        list.push({
          label: `${d.name} (${this.formatDeviceType(d.type)})`,
          value: d.id,
          icon: this.getDeviceIcon(d.type),
        });
      }
    }
    return list;
  });

  public get selectedDeviceIdModel(): string | null {
    return this.spotifyService.selectedDeviceId();
  }

  public set selectedDeviceIdModel(deviceId: string | null) {
    this.spotifyService.selectedDeviceId.set(deviceId);
  }

  public get currentRedirectUri(): string {
    return this.spotifyService.getRedirectUri();
  }

  async ngOnInit(): Promise<void> {
    await this.initializeView();
  }

  ngOnDestroy(): void {
    this.cleanupModalState(false);
  }

  private async initializeView(): Promise<void> {
    const conn = await this.spotifyService.loadPersistedConnection();

    // Load saved household game even before checking playlists so resume card appears fast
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
      // Initialize Web Playback SDK asynchronously if user has Premium
      if (conn.spotifyProduct === 'premium') {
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
    if (this.connection().spotifyProduct === 'premium') {
      await this.spotifyService.ensureWebPlayerReady();
    }
    this.messageService.add({
      severity: 'success',
      summary: 'Appareils actualisés',
      detail: `${devices.length} appareil(s) Spotify détecté(s).`,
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

    try {
      const [details, rawTracks] = await Promise.all([
        this.spotifyService.getPlaylistDetails(playlistId),
        this.spotifyService.getAllPlaylistTracks(playlistId),
      ]);

      const processed = await Promise.all(
        rawTracks.map((t) => this.buildProcessedTrack(t))
      );

      // Deduplicate by track ID in case playlist contains duplicates
      const uniqueMap = new Map<string, ProcessedTrack>();
      for (const item of processed) {
        if (!uniqueMap.has(item.id)) {
          uniqueMap.set(item.id, item);
        }
      }
      const allUnique = Array.from(uniqueMap.values());

      if (allUnique.length === 0) {
        this.errorMessage.set(
          'Aucune piste exploitable trouvée dans cette playlist.'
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
        // Preserve the completed order from saved IDs if possible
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

  private async buildProcessedTrack(
    raw: SpotifyTrackRaw
  ): Promise<ProcessedTrack> {
    const uri = raw.uri || `spotify:track:${raw.id}`;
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
      year: this.spotifyService.getYearFromReleaseDate(raw.album?.release_date),
      qrCodeDataUrl: qrDataUrl,
      spotifyUri: uri,
      albumArtUrl: raw.album?.images?.[0]?.url || '',
    };
  }

  public async selectRandomCard(): Promise<void> {
    const available = this.availableTracks();
    if (available.length === 0) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Playlist terminée !',
        detail: 'Toutes les cartes ont déjà été jouées.',
      });
      return;
    }

    const randomIndex = Math.floor(Math.random() * available.length);
    const chosen = available[randomIndex];

    // Move chosen card from available to completed list (preserving core deck behavior)
    const nextAvailable = available.filter((_, idx) => idx !== randomIndex);
    this.availableTracks.set(nextAvailable);
    this.completedTracks.update((prev) => [chosen, ...prev]);

    this.openCardModal(chosen, false);
    await this.persistCurrentGame();
  }

  public reopenPlayedCard(card: ProcessedTrack): void {
    this.openCardModal(card, true);
  }

  private openCardModal(card: ProcessedTrack, startRevealed: boolean): void {
    this.selectedCard.set(card);
    this.isFlipped.set(startRevealed);
    this.isPlaying.set(false);
    this.hasStartedAudioInModal.set(false);
    this.showQrInModal.set(false);
    this.roundScored.set(startRevealed);
    this.isCardModalOpen.set(true);
    this.applyMediaSessionMask(startRevealed, card);
  }

  public toggleCardFlip(): void {
    const next = !this.isFlipped();
    this.isFlipped.set(next);
    const card = this.selectedCard();
    if (card) {
      this.applyMediaSessionMask(next, card);
    }
  }

  public async togglePlayback(event?: Event): Promise<void> {
    event?.stopPropagation();
    const card = this.selectedCard();
    if (!card || this.isPlaybackBusy()) return;

    this.isPlaybackBusy.set(true);
    try {
      if (this.isPlaying()) {
        await this.spotifyService.pausePlayback();
        this.isPlaying.set(false);
      } else {
        const result = await this.spotifyService.playTrack(
          card.spotifyUri,
          this.hasStartedAudioInModal()
        );
        this.isPlaying.set(true);
        this.hasStartedAudioInModal.set(true);
        this.applyMediaSessionMask(this.isFlipped(), card);

        if (result.fallbackOpened) {
          this.messageService.add({
            severity: 'info',
            summary: 'Ouvert dans Spotify',
            detail:
              'Aucun lecteur actif trouvé. La piste a été ouverte dans Spotify.',
          });
        }
      }
    } catch (err: any) {
      this.isPlaying.set(false);
      this.messageService.add({
        severity: 'error',
        summary: 'Lecture impossible',
        detail:
          err?.message ||
          'Lance Spotify sur un appareil (ou passe sur Premium pour le lecteur intégré) puis réessaie.',
      });
    } finally {
      this.isPlaybackBusy.set(false);
    }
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

  public async drawNextCardFromModal(): Promise<void> {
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
    if (this.isPlaying()) {
      this.isPlaying.set(false);
      await this.spotifyService.pausePlayback();
    }
    this.hasStartedAudioInModal.set(false);
    this.clearMediaSessionMask();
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
    } catch {
      // ignore clipboard restrictions
    }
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

  private applyMediaSessionMask(revealed: boolean, card: ProcessedTrack): void {
    if (!('mediaSession' in navigator)) return;
    try {
      if (revealed) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `${card.name} (${card.year})`,
          artist: card.artist,
          album: card.albumName || 'Spot the Year',
          artwork: card.albumArtUrl
            ? [{ src: card.albumArtUrl, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      } else {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Piste Mystère — Spot the Year',
          artist: 'Devine l’année de sortie !',
          album: 'CoupleTasks · Jeux',
          artwork: [
            { src: 'assets/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' },
          ],
        });
      }
    } catch {
      // MediaMetadata unsupported on some webviews
    }
  }

  private clearMediaSessionMask(): void {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = null;
    } catch {
      // ignore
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

  public getDeviceIcon(type: string): string {
    const t = (type || '').toLowerCase();
    if (t === 'computer') return 'pi pi-desktop';
    if (t === 'smartphone') return 'pi pi-mobile';
    if (t === 'speaker') return 'pi pi-volume-up';
    return 'pi pi-headphones';
  }

  public trackById(_: number, track: ProcessedTrack): string {
    return track.id;
  }
}
