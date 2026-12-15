import { Injectable, NgZone, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Capacitor, CapacitorHttp, HttpResponse } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environment';

export interface SpotifyConnectionState {
  connected: boolean;
  needsReconnect: boolean;
  accessToken: string | null;
  expiresAt: number;
  spotifyUserId?: string | null;
  spotifyDisplayName?: string | null;
  spotifyImageUrl?: string | null;
  spotifyProduct?: string | null;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  imageUrl?: string | null;
  trackCount?: number;
  ownerName?: string;
}

export interface SpotifyDevice {
  id: string;
  name: string;
  type: string;
  is_active: boolean;
  volume_percent?: number;
}

export interface SpotifyTrackRaw {
  id: string;
  name: string;
  preview_url?: string | null;
  duration_ms?: number;
  artists: { name: string }[];
  album: {
    name?: string;
    release_date: string;
    images?: { url: string; height: number; width: number }[];
  };
  uri?: string;
}

export interface PlayableTrackInput {
  id: string;
  name: string;
  artist: string;
  spotifyUri: string;
  previewUrl?: string | null;
  durationMs?: number;
  albumName?: string;
  albumArtUrl?: string;
  year?: string;
}

export interface SpotTheYearGameStateDto {
  hasSavedGame: boolean;
  playlistUrl?: string;
  playlistName?: string;
  completedTrackIds: string[];
  scoreCount: number;
  streakCount: number;
}

export interface TrackMetadataResult {
  previewUrl: string | null;
  source: string | null;
  originalYear: string | null;
  yearSource: string | null;
}

export type ActivePlaybackEngine = 'sdk' | 'preview' | 'connect' | null;

declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady: () => void;
    Spotify: any;
  }
}

@Injectable({
  providedIn: 'root',
})
export class SpotifyGameService {
  private http = inject(HttpClient);
  private ngZone = inject(NgZone);

  private readonly backendBaseUrl = `${environment.apiUrl}spotify`;
  private readonly clientId = 'dbd586352ccf4c0b838dda4887fcae41';
  private readonly authUrl = 'https://accounts.spotify.com/authorize';
  private readonly tokenUrl = 'https://accounts.spotify.com/api/token';
  private readonly apiUrl = 'https://api.spotify.com/v1';

  private readonly verifierStorageKey = 'ctm_spotify_pkce_verifier_v1';
  private readonly redirectUriStorageKey = 'ctm_spotify_redirect_uri_v1';

  private readonly scopes = [
    'playlist-read-private',
    'playlist-read-collaborative',
    'streaming',
    'user-read-email',
    'user-read-private',
    'user-read-playback-state',
    'user-modify-playback-state',
  ];

  // Connection & Device state
  public connection = signal<SpotifyConnectionState>({
    connected: false,
    needsReconnect: false,
    accessToken: null,
    expiresAt: 0,
  });
  public devices = signal<SpotifyDevice[]>([]);
  /** Default `'in-app'` keeps playback hidden directly inside CoupleTasks. */
  public selectedDeviceId = signal<string>('in-app');
  public webPlayerDeviceId = signal<string | null>(null);
  public isLoadingConnection = signal<boolean>(false);

  // Playback state signals
  public isPlaying = signal<boolean>(false);
  public playbackProgressMs = signal<number>(0);
  public playbackDurationMs = signal<number>(0);
  public activePlaybackEngine = signal<ActivePlaybackEngine>(null);

  private refreshInFlight: Promise<string | null> | null = null;
  private webPlayer: any = null;
  private sdkLoadPromise: Promise<void> | null = null;
  private sdkInitPromise: Promise<string | null> | null = null;
  private sdkUnavailable = false;
  private htmlAudio: HTMLAudioElement | null = null;
  private currentAudioUrl: string | null = null;
  private previewCache = new Map<string, string | null>();
  private metadataCache = new Map<string, TrackMetadataResult>();
  private progressTimer: ReturnType<typeof setInterval> | null = null;
  private maskActive = true;
  private activeTrackMeta: PlayableTrackInput | null = null;

  public getRedirectUri(): string {
    if (Capacitor.isNativePlatform()) {
      return 'com.homemade.histercard://callback';
    }
    return `${window.location.origin}/spotify-callback`;
  }

  public isNativeCallbackUrl(url: string): boolean {
    if (!url) return false;
    return (
      url.startsWith('com.homemade.histercard://callback') ||
      url.startsWith('com.couple.taskmanager://spotify-callback')
    );
  }

  public async loadPersistedConnection(): Promise<SpotifyConnectionState> {
    this.isLoadingConnection.set(true);
    try {
      const dto = await firstValueFrom(
        this.http.get<SpotifyConnectionState>(`${this.backendBaseUrl}/connection`)
      );
      const state: SpotifyConnectionState = {
        connected: !!dto?.connected,
        needsReconnect: !!dto?.needsReconnect,
        accessToken: dto?.accessToken ?? null,
        expiresAt: dto?.expiresAt ?? 0,
        spotifyUserId: dto?.spotifyUserId ?? null,
        spotifyDisplayName: dto?.spotifyDisplayName ?? null,
        spotifyImageUrl: dto?.spotifyImageUrl ?? null,
        spotifyProduct: dto?.spotifyProduct ?? null,
      };
      this.connection.set(state);
      return state;
    } catch (e) {
      console.warn('SpotifyGameService: Could not load persisted Spotify connection', e);
      return this.connection();
    } finally {
      this.isLoadingConnection.set(false);
    }
  }

  public async getValidAccessToken(forceRefresh = false): Promise<string | null> {
    const cur = this.connection();
    const bufferMs = 90_000;
    if (!forceRefresh && cur.connected && cur.accessToken && cur.expiresAt > Date.now() + bufferMs) {
      return cur.accessToken;
    }

    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    this.refreshInFlight = (async () => {
      try {
        const refreshed = await firstValueFrom(
          this.http.post<SpotifyConnectionState>(`${this.backendBaseUrl}/refresh`, {})
        );
        const state: SpotifyConnectionState = {
          connected: !!refreshed?.connected,
          needsReconnect: !!refreshed?.needsReconnect,
          accessToken: refreshed?.accessToken ?? null,
          expiresAt: refreshed?.expiresAt ?? 0,
          spotifyUserId: refreshed?.spotifyUserId ?? null,
          spotifyDisplayName: refreshed?.spotifyDisplayName ?? null,
          spotifyImageUrl: refreshed?.spotifyImageUrl ?? null,
          spotifyProduct: refreshed?.spotifyProduct ?? null,
        };
        this.connection.set(state);
        return state.accessToken;
      } catch (err) {
        console.error('SpotifyGameService: Token refresh failed', err);
        return cur.accessToken;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    return this.refreshInFlight;
  }

  public async startSpotifyLogin(): Promise<void> {
    const verifier = this.generateCodeVerifier();
    const challenge = await this.generateCodeChallenge(verifier);
    const redirectUri = this.getRedirectUri();

    await Preferences.set({ key: this.verifierStorageKey, value: verifier });
    await Preferences.set({ key: this.redirectUriStorageKey, value: redirectUri });
    try {
      sessionStorage.setItem(this.verifierStorageKey, verifier);
      sessionStorage.setItem(this.redirectUriStorageKey, redirectUri);
    } catch {}

    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: this.scopes.join(' '),
      code_challenge_method: 'S256',
      code_challenge: challenge,
    });

    const fullAuthUrl = `${this.authUrl}?${params.toString()}`;
    if (Capacitor.isNativePlatform()) {
      await Browser.open({ url: fullAuthUrl, windowName: '_self' });
    } else {
      window.location.href = fullAuthUrl;
    }
  }

  public async handleNativeRedirect(url: string): Promise<SpotifyConnectionState> {
    try {
      await Browser.close().catch(() => {});
      const parsed = new URL(url);
      const err = parsed.searchParams.get('error');
      const code = parsed.searchParams.get('code');
      if (err) throw new Error(`Spotify OAuth: ${err}`);
      if (!code) throw new Error("Code d'autorisation Spotify manquant.");
      return await this.exchangeAndPersistCode(code);
    } finally {
      await this.clearVerifierStorage();
    }
  }

  public async handleWebCallback(code: string): Promise<SpotifyConnectionState> {
    try {
      return await this.exchangeAndPersistCode(code);
    } finally {
      await this.clearVerifierStorage();
    }
  }

  private async exchangeAndPersistCode(code: string): Promise<SpotifyConnectionState> {
    const { value: prefVerifier } = await Preferences.get({ key: this.verifierStorageKey });
    const { value: prefRedirect } = await Preferences.get({ key: this.redirectUriStorageKey });

    let verifier = prefVerifier;
    let redirectUri = prefRedirect;

    if (!verifier) {
      try {
        verifier = sessionStorage.getItem(this.verifierStorageKey);
        redirectUri = sessionStorage.getItem(this.redirectUriStorageKey);
      } catch {}
    }

    if (!verifier) {
      throw new Error('Code PKCE introuvable. Veuillez relancer la connexion Spotify.');
    }

    const effectiveRedirectUri = redirectUri || this.getRedirectUri();
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: effectiveRedirectUri,
      client_id: this.clientId,
      code_verifier: verifier,
    });

    const tokenRes = await this.rawPostForm(this.tokenUrl, form.toString());
    if (tokenRes.error) {
      throw new Error(`Spotify error: ${tokenRes.error_description || tokenRes.error}`);
    }
    if (!tokenRes.access_token || !tokenRes.refresh_token || !tokenRes.expires_in) {
      throw new Error('Réponse OAuth Spotify invalide.');
    }

    const saved = await firstValueFrom(
      this.http.post<SpotifyConnectionState>(`${this.backendBaseUrl}/connection`, {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token,
        expiresIn: tokenRes.expires_in,
      })
    );

    const state: SpotifyConnectionState = {
      connected: !!saved?.connected,
      needsReconnect: !!saved?.needsReconnect,
      accessToken: saved?.accessToken ?? tokenRes.access_token,
      expiresAt: saved?.expiresAt ?? Date.now() + Number(tokenRes.expires_in) * 1000,
      spotifyUserId: saved?.spotifyUserId ?? null,
      spotifyDisplayName: saved?.spotifyDisplayName ?? null,
      spotifyImageUrl: saved?.spotifyImageUrl ?? null,
      spotifyProduct: saved?.spotifyProduct ?? null,
    };
    this.sdkUnavailable = false;
    this.ngZone.run(() => this.connection.set(state));
    return state;
  }

  public async disconnectSpotify(): Promise<void> {
    await this.stopPlayback();
    this.disconnectWebPlayer();
    await firstValueFrom(this.http.delete(`${this.backendBaseUrl}/connection`));
    this.connection.set({
      connected: false,
      needsReconnect: false,
      accessToken: null,
      expiresAt: 0,
    });
    this.devices.set([]);
    this.selectedDeviceId.set('in-app');
  }

  // --- Playlist & Track APIs ---

  public extractPlaylistId(playlistUrl: string): string | null {
    if (!playlistUrl || typeof playlistUrl !== 'string') return null;
    const trimmed = playlistUrl.trim();
    if (/^[a-zA-Z0-9]{15,}$/.test(trimmed)) return trimmed;
    if (trimmed.startsWith('spotify:playlist:')) return trimmed.split(':')[2] || null;
    try {
      const url = new URL(trimmed);
      const segments = url.pathname.split('/');
      const idx = segments.findIndex((s) => s === 'playlist');
      if (idx !== -1 && segments.length > idx + 1) {
        const id = segments[idx + 1];
        if (/^[a-zA-Z0-9]+$/.test(id)) return id;
      }
    } catch {
      return null;
    }
    return null;
  }

  public getYearFromReleaseDate(releaseDate: string | undefined | null): string {
    if (!releaseDate || typeof releaseDate !== 'string' || releaseDate.length < 4) return 'N/A';
    return releaseDate.substring(0, 4);
  }

  public async getUserPlaylists(): Promise<SpotifyPlaylistSummary[]> {
    const data = await this.spotifyGet(`${this.apiUrl}/me/playlists?limit=24`);
    const items = Array.isArray(data?.items) ? data.items : [];
    return items
      .filter((p: any) => p?.id && p?.name)
      .map((p: any) => ({
        id: p.id,
        name: p.name,
        imageUrl: p.images?.[0]?.url || null,
        trackCount: p.tracks?.total ?? 0,
        ownerName: p.owner?.display_name || '',
      }));
  }

  public async getPlaylistDetails(playlistId: string): Promise<{ name: string; imageUrl?: string | null }> {
    const data = await this.spotifyGet(`${this.apiUrl}/playlists/${playlistId}?fields=name,images`);
    return {
      name: data?.name || 'Playlist Spotify',
      imageUrl: data?.images?.[0]?.url || null,
    };
  }

  public async getAllPlaylistTracks(playlistId: string): Promise<SpotifyTrackRaw[]> {
    const allTracks: SpotifyTrackRaw[] = [];
    let nextUrl: string | null =
      `${this.apiUrl}/playlists/${playlistId}/tracks?fields=items(track(id,name,uri,preview_url,duration_ms,artists(name),album(name,images,release_date))),next,total&limit=50`;

    while (nextUrl) {
      const data = await this.spotifyGet(nextUrl);
      if (!data || !Array.isArray(data.items)) break;

      for (const item of data.items) {
        if (item?.track && item.track.id && item.track.album) {
          allTracks.push(item.track as SpotifyTrackRaw);
        }
      }
      nextUrl = data.next || null;
    }
    return allTracks;
  }

  // --- Hidden In-App Playback Engine (Web Playback SDK + HTML5 Audio Fallback) ---

  public async refreshDevices(): Promise<SpotifyDevice[]> {
    try {
      const data = await this.spotifyGet(`${this.apiUrl}/me/player/devices`);
      const list: SpotifyDevice[] = Array.isArray(data?.devices) ? data.devices : [];
      this.devices.set(list);
      return list;
    } catch {
      return [];
    }
  }

  public async ensureWebPlayerReady(): Promise<string | null> {
    if (this.sdkUnavailable) return null;
    if (this.webPlayerDeviceId()) return this.webPlayerDeviceId();

    const product = (this.connection().spotifyProduct || '').toLowerCase();
    if (product && product !== 'premium') {
      this.sdkUnavailable = true;
      return null;
    }

    if (this.sdkInitPromise) {
      return this.sdkInitPromise;
    }

    this.sdkInitPromise = (async () => {
      try {
        await this.loadWebPlaybackSdk();
        if (!window.Spotify?.Player) {
          this.sdkUnavailable = true;
          return null;
        }

        if (this.webPlayer) {
          this.webPlayer.disconnect();
        }

        return await new Promise<string | null>((resolve) => {
          const timeout = setTimeout(() => {
            resolve(this.webPlayerDeviceId());
          }, 5000);

          this.webPlayer = new window.Spotify.Player({
            name: 'CoupleTasks · Hitster (Dans l’app)',
            getOAuthToken: async (cb: (token: string) => void) => {
              const fresh = await this.getValidAccessToken();
              if (fresh) cb(fresh);
            },
            volume: 0.85,
          });

          this.webPlayer.addListener('ready', ({ device_id }: { device_id: string }) => {
            clearTimeout(timeout);
            this.ngZone.run(() => {
              this.webPlayerDeviceId.set(device_id);
            });
            resolve(device_id);
          });

          this.webPlayer.addListener('not_ready', () => {
            this.ngZone.run(() => this.webPlayerDeviceId.set(null));
          });

          this.webPlayer.addListener('player_state_changed', (state: any | null) => {
            if (!state) return;
            this.ngZone.run(() => {
              if (this.activePlaybackEngine() === 'sdk') {
                this.isPlaying.set(!state.paused);
                this.playbackProgressMs.set(state.position ?? 0);
                this.playbackDurationMs.set(state.duration ?? 0);
              }
            });
            // Spotify SDK automatically updates MediaSession with real metadata:
            // immediately re-mask while mystery card is hidden!
            this.applyMediaSession();
          });

          const markUnavailable = () => {
            clearTimeout(timeout);
            this.sdkUnavailable = true;
            this.webPlayerDeviceId.set(null);
            resolve(null);
          };

          this.webPlayer.addListener('initialization_error', markUnavailable);
          this.webPlayer.addListener('account_error', markUnavailable);
          this.webPlayer.addListener('authentication_error', () => {
            clearTimeout(timeout);
            resolve(null);
          });

          this.webPlayer.connect().then((ok: boolean) => {
            if (!ok) markUnavailable();
          });
        });
      } catch {
        this.sdkUnavailable = true;
        return null;
      } finally {
        this.sdkInitPromise = null;
      }
    })();

    return this.sdkInitPromise;
  }

  public disconnectWebPlayer(): void {
    this.stopProgressTimer();
    if (this.webPlayer) {
      try {
        this.webPlayer.disconnect();
      } catch {}
      this.webPlayer = null;
      this.webPlayerDeviceId.set(null);
    }
  }

  /**
   * Resolves both audio preview and earliest original release year (same artist/song)
   * in a single backend call, caching results per track.
   */
  public async resolveTrackMetadata(track: PlayableTrackInput): Promise<TrackMetadataResult> {
    if (this.metadataCache.has(track.id)) {
      return this.metadataCache.get(track.id)!;
    }

    const fallback: TrackMetadataResult = {
      previewUrl: track.previewUrl || null,
      source: track.previewUrl ? 'spotify' : null,
      originalYear: track.year || null,
      yearSource: 'spotify',
    };

    try {
      const res = await firstValueFrom(
        this.http.get<TrackMetadataResult>(`${this.backendBaseUrl}/track-metadata`, {
          params: {
            title: track.name,
            artist: track.artist,
            spotifyYear: track.year || '',
          },
        })
      );

      const resolved: TrackMetadataResult = {
        previewUrl: track.previewUrl || res?.previewUrl || null,
        source: track.previewUrl ? 'spotify' : res?.source || null,
        originalYear: res?.originalYear || track.year || null,
        yearSource: res?.yearSource || 'spotify',
      };
      this.metadataCache.set(track.id, resolved);
      if (resolved.previewUrl) {
        this.previewCache.set(track.id, resolved.previewUrl);
      }
      return resolved;
    } catch {
      return fallback;
    }
  }

  /**
   * Pre-fetches the 30s audio preview URL in the background when a card is drawn
   * so pressing Play is instantaneous even without Spotify Web Playback SDK.
   */
  public async prefetchTrackPreview(track: PlayableTrackInput): Promise<string | null> {
    if (track.previewUrl) {
      this.previewCache.set(track.id, track.previewUrl);
      return track.previewUrl;
    }
    if (this.previewCache.has(track.id)) {
      return this.previewCache.get(track.id) ?? null;
    }
    const metadata = await this.resolveTrackMetadata(track);
    this.previewCache.set(track.id, metadata.previewUrl);
    return metadata.previewUrl;
  }

  /**
   * Plays a song strictly inside the app (SDK -> In-App Audio Preview) or on a
   * user-chosen Spotify Connect speaker. Never launches the external Spotify app.
   */
  public async playTrack(
    track: PlayableTrackInput,
    options: { isResume?: boolean; hideMetadata?: boolean } = {}
  ): Promise<{ engine: ActivePlaybackEngine }> {
    this.activeTrackMeta = track;
    this.maskActive = options.hideMetadata ?? true;

    const selected = this.selectedDeviceId() || 'in-app';

    // Important for mobile Chrome / Android WebView: unlock media elements synchronously during click gesture
    this.unlockHtmlAudioGesture();
    if (this.webPlayer && typeof this.webPlayer.activateElement === 'function') {
      try {
        await this.webPlayer.activateElement();
      } catch {}
    }

    // 1. User explicitly chose an external Spotify Connect speaker
    if (selected !== 'in-app') {
      const connectOk = await this.trySpotifyPlayOnDevice(selected, track.spotifyUri, options.isResume);
      if (connectOk) {
        this.pauseHtmlAudioOnly();
        this.activePlaybackEngine.set('connect');
        this.isPlaying.set(true);
        this.playbackDurationMs.set(track.durationMs ?? 0);
        this.startConnectProgressTimer(options.isResume ? this.playbackProgressMs() : 0, track.durationMs ?? 180_000);
        this.applyMediaSession();
        return { engine: 'connect' };
      }
      // If external speaker wasn't awake, stay inside CoupleTasks and play in-app audio!
    }

    // 2. Try in-app Spotify Web Playback SDK (full track inside CoupleTasks, hidden)
    const sdkDeviceId = await this.ensureWebPlayerReady();
    if (sdkDeviceId) {
      if (options.isResume && this.activePlaybackEngine() === 'sdk' && this.webPlayer) {
        try {
          await this.webPlayer.resume();
          this.isPlaying.set(true);
          this.startSdkProgressTimer();
          this.applyMediaSession();
          return { engine: 'sdk' };
        } catch {}
      }

      const sdkOk = await this.trySpotifyPlayOnDevice(sdkDeviceId, track.spotifyUri, false);
      if (sdkOk) {
        this.pauseHtmlAudioOnly();
        this.activePlaybackEngine.set('sdk');
        this.isPlaying.set(true);
        this.playbackDurationMs.set(track.durationMs ?? 0);
        this.startSdkProgressTimer();
        this.applyMediaSession();
        return { engine: 'sdk' };
      }
    }

    // 3. Universal Guaranteed Fallback: In-App Hidden HTML5 Audio Stream (Deezer / iTunes / Spotify preview)
    const playedPreview = await this.playInAppPreviewAudio(track, Boolean(options.isResume));
    if (playedPreview) {
      this.activePlaybackEngine.set('preview');
      this.isPlaying.set(true);
      this.applyMediaSession();
      return { engine: 'preview' };
    }

    throw new Error(
      "Aucun extrait audio disponible pour ce titre dans l'app et aucun lecteur Spotify actif."
    );
  }

  public async pausePlayback(): Promise<void> {
    this.stopProgressTimer();
    const engine = this.activePlaybackEngine();
    this.isPlaying.set(false);

    if (engine === 'preview') {
      this.pauseHtmlAudioOnly();
      return;
    }

    if (engine === 'sdk' && this.webPlayer) {
      await this.webPlayer.pause().catch(() => {});
      return;
    }

    if (engine === 'connect') {
      const target = this.selectedDeviceId();
      const query = target && target !== 'in-app' ? `?device_id=${encodeURIComponent(target)}` : '';
      await this.spotifyRequest('PUT', `${this.apiUrl}/me/player/pause${query}`).catch(() => {});
    }
  }

  public async stopPlayback(): Promise<void> {
    await this.pausePlayback();
    this.pauseHtmlAudioOnly();
    if (this.htmlAudio) {
      this.htmlAudio.currentTime = 0;
    }
    this.playbackProgressMs.set(0);
    this.playbackDurationMs.set(0);
    this.activePlaybackEngine.set(null);
    this.activeTrackMeta = null;
    this.clearMediaSession();
  }

  public async seekTo(positionMs: number): Promise<void> {
    const clamped = Math.max(0, positionMs);
    const engine = this.activePlaybackEngine();
    this.playbackProgressMs.set(clamped);

    if (engine === 'preview' && this.htmlAudio) {
      this.htmlAudio.currentTime = clamped / 1000;
    } else if (engine === 'sdk' && this.webPlayer) {
      await this.webPlayer.seek(clamped).catch(() => {});
    }
  }

  public setMysteryMaskState(hideMetadata: boolean, track?: PlayableTrackInput | null): void {
    this.maskActive = hideMetadata;
    if (track) this.activeTrackMeta = track;
    this.applyMediaSession();
  }

  private async trySpotifyPlayOnDevice(
    deviceId: string,
    spotifyUri: string,
    isResume = false
  ): Promise<boolean> {
    try {
      const query = `?device_id=${encodeURIComponent(deviceId)}`;
      const body = isResume ? undefined : { uris: [spotifyUri] };
      const res = await this.spotifyRequest('PUT', `${this.apiUrl}/me/player/play${query}`, body);
      return res.status >= 200 && res.status < 300;
    } catch {
      return false;
    }
  }

  private unlockHtmlAudioGesture(): void {
    const audio = this.ensureHtmlAudio();
    if (!audio.src) {
      // Unlock audio playback context silently on mobile WebView
      audio.muted = true;
      audio.play().catch(() => {});
      audio.pause();
      audio.muted = false;
    }
  }

  private ensureHtmlAudio(): HTMLAudioElement {
    if (this.htmlAudio) return this.htmlAudio;

    const audio = new Audio();
    audio.preload = 'auto';

    audio.addEventListener('loadedmetadata', () => {
      this.ngZone.run(() => {
        if (isFinite(audio.duration) && audio.duration > 0) {
          this.playbackDurationMs.set(Math.round(audio.duration * 1000));
        }
      });
    });

    audio.addEventListener('timeupdate', () => {
      this.ngZone.run(() => {
        if (this.activePlaybackEngine() === 'preview') {
          this.playbackProgressMs.set(Math.round(audio.currentTime * 1000));
          if (isFinite(audio.duration) && audio.duration > 0) {
            this.playbackDurationMs.set(Math.round(audio.duration * 1000));
          }
        }
      });
    });

    audio.addEventListener('play', () => {
      this.ngZone.run(() => {
        if (this.activePlaybackEngine() === 'preview') {
          this.isPlaying.set(true);
        }
      });
      this.applyMediaSession();
    });

    audio.addEventListener('pause', () => {
      this.ngZone.run(() => {
        if (this.activePlaybackEngine() === 'preview') {
          this.isPlaying.set(false);
        }
      });
    });

    audio.addEventListener('ended', () => {
      this.ngZone.run(() => {
        if (this.activePlaybackEngine() === 'preview') {
          this.isPlaying.set(false);
          this.playbackProgressMs.set(0);
          audio.currentTime = 0;
        }
      });
    });

    this.htmlAudio = audio;
    return audio;
  }

  private pauseHtmlAudioOnly(): void {
    if (this.htmlAudio && !this.htmlAudio.paused) {
      this.htmlAudio.pause();
    }
  }

  private async playInAppPreviewAudio(track: PlayableTrackInput, isResume: boolean): Promise<boolean> {
    const previewUrl = await this.prefetchTrackPreview(track);
    if (!previewUrl) return false;

    const audio = this.ensureHtmlAudio();
    if (!isResume || this.currentAudioUrl !== previewUrl) {
      audio.src = previewUrl;
      this.currentAudioUrl = previewUrl;
      this.playbackProgressMs.set(0);
      this.playbackDurationMs.set(30_000);
    }

    audio.muted = false;
    audio.volume = 0.9;
    await audio.play();
    return true;
  }

  private startSdkProgressTimer(): void {
    this.stopProgressTimer();
    this.progressTimer = setInterval(async () => {
      if (!this.webPlayer || this.activePlaybackEngine() !== 'sdk') return;
      try {
        const state = await this.webPlayer.getCurrentState();
        if (state) {
          this.ngZone.run(() => {
            this.isPlaying.set(!state.paused);
            this.playbackProgressMs.set(state.position ?? 0);
            this.playbackDurationMs.set(state.duration ?? 0);
          });
        }
      } catch {}
    }, 500);
  }

  private startConnectProgressTimer(startMs: number, durationMs: number): void {
    this.stopProgressTimer();
    this.playbackProgressMs.set(startMs);
    this.progressTimer = setInterval(() => {
      if (!this.isPlaying() || this.activePlaybackEngine() !== 'connect') return;
      this.ngZone.run(() => {
        const next = Math.min(durationMs, this.playbackProgressMs() + 500);
        this.playbackProgressMs.set(next);
      });
    }, 500);
  }

  private stopProgressTimer(): void {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private applyMediaSession(): void {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      if (this.maskActive || !this.activeTrackMeta) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Piste Mystère — Hitster',
          artist: 'Audio caché · À vous de deviner !',
          album: 'CoupleTasks · Jeux',
          artwork: [{ src: 'assets/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' }],
        });
      } else {
        const t = this.activeTrackMeta;
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `${t.name}${t.year ? ' (' + t.year + ')' : ''}`,
          artist: t.artist,
          album: t.albumName || 'Hitster',
          artwork: t.albumArtUrl
            ? [{ src: t.albumArtUrl, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      }
    } catch {}
  }

  private clearMediaSession(): void {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = null;
    } catch {}
  }

  // --- Shared Household Game State API ---

  public async getGameState(): Promise<SpotTheYearGameStateDto> {
    return await firstValueFrom(
      this.http.get<SpotTheYearGameStateDto>(`${this.backendBaseUrl}/game-state`)
    );
  }

  public async saveGameState(state: Omit<SpotTheYearGameStateDto, 'hasSavedGame'>): Promise<SpotTheYearGameStateDto> {
    return await firstValueFrom(
      this.http.put<SpotTheYearGameStateDto>(`${this.backendBaseUrl}/game-state`, {
        hasSavedGame: true,
        ...state,
      })
    );
  }

  public async clearGameState(): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.backendBaseUrl}/game-state`));
  }

  // --- Low-level Spotify HTTP & PKCE Helpers ---

  private async spotifyGet(url: string): Promise<any> {
    const res = await this.spotifyRequest('GET', url);
    if (res.status === 404) throw new Error('Playlist ou ressource Spotify introuvable.');
    if (res.status === 401) throw new Error('Session Spotify expirée. Veuillez reconnecter Spotify.');
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Erreur Spotify (${res.status}).`);
    }
    return res.data;
  }

  private async spotifyRequest(
    method: 'GET' | 'PUT' | 'POST',
    url: string,
    body?: any,
    retried = false
  ): Promise<{ status: number; data: any }> {
    const token = await this.getValidAccessToken();
    if (!token) {
      throw new Error('Non connecté à Spotify.');
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let status = 500;
    let data: any = null;

    if (Capacitor.isNativePlatform()) {
      const response: HttpResponse = await CapacitorHttp.request({
        method,
        url,
        headers,
        data: body,
      });
      status = response.status;
      data = response.data;
    } else {
      const res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      status = res.status;
      const text = await res.text();
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
    }

    if (status === 401 && !retried) {
      const fresh = await this.getValidAccessToken(true);
      if (fresh) {
        return this.spotifyRequest(method, url, body, true);
      }
    }

    return { status, data };
  }

  private async rawPostForm(url: string, formBody: string): Promise<any> {
    if (Capacitor.isNativePlatform()) {
      const response = await CapacitorHttp.request({
        method: 'POST',
        url,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: formBody,
      });
      return response.data;
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody,
    });
    return await res.json();
  }

  private async clearVerifierStorage(): Promise<void> {
    await Preferences.remove({ key: this.verifierStorageKey }).catch(() => {});
    await Preferences.remove({ key: this.redirectUriStorageKey }).catch(() => {});
    try {
      sessionStorage.removeItem(this.verifierStorageKey);
      sessionStorage.removeItem(this.redirectUriStorageKey);
    } catch {}
  }

  private loadWebPlaybackSdk(): Promise<void> {
    if (this.sdkLoadPromise) return this.sdkLoadPromise;
    if (window.Spotify?.Player) return Promise.resolve();

    this.sdkLoadPromise = new Promise<void>((resolve, reject) => {
      window.onSpotifyWebPlaybackSDKReady = () => resolve();
      const script = document.createElement('script');
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      script.async = true;
      script.onerror = () => {
        this.sdkLoadPromise = null;
        reject(new Error('Failed to load Spotify Web Playback SDK'));
      };
      document.body.appendChild(script);
    });
    return this.sdkLoadPromise;
  }

  private generateCodeVerifier(length = 64): string {
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const randomValues = new Uint8Array(length);
    window.crypto.getRandomValues(randomValues);
    let text = '';
    for (let i = 0; i < length; i++) {
      text += possible.charAt(randomValues[i] % possible.length);
    }
    return text;
  }

  private async generateCodeChallenge(verifier: string): Promise<string> {
    const data = new TextEncoder().encode(verifier);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(digest);
    let str = '';
    bytes.forEach((b) => (str += String.fromCharCode(b)));
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
}
