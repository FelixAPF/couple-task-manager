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
  artists: { name: string }[];
  album: {
    name?: string;
    release_date: string;
    images?: { url: string; height: number; width: number }[];
  };
  uri?: string;
}

export interface SpotTheYearGameStateDto {
  hasSavedGame: boolean;
  playlistUrl?: string;
  playlistName?: string;
  completedTrackIds: string[];
  scoreCount: number;
  streakCount: number;
}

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

  // Reactive state signals
  public connection = signal<SpotifyConnectionState>({
    connected: false,
    needsReconnect: false,
    accessToken: null,
    expiresAt: 0,
  });
  public devices = signal<SpotifyDevice[]>([]);
  public selectedDeviceId = signal<string | null>(null);
  public webPlayerDeviceId = signal<string | null>(null);
  public isLoadingConnection = signal<boolean>(false);

  private refreshInFlight: Promise<string | null> | null = null;
  private webPlayer: any = null;
  private sdkLoadPromise: Promise<void> | null = null;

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

  /**
   * Loads persisted Spotify connection from CoupleTasks backend (auto-refreshing if needed).
   */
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

  /**
   * Returns a valid Spotify access token, automatically refreshing via backend if expiring soon.
   */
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

  /**
   * Initiates Spotify OAuth2 PKCE flow (Capacitor Browser on mobile, direct redirect on web).
   */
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

  /**
   * Completes OAuth callback on Capacitor Android deep-link return.
   */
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

  /**
   * Completes OAuth callback on Web (/spotify-callback?code=...).
   */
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
    this.ngZone.run(() => this.connection.set(state));
    return state;
  }

  public async disconnectSpotify(): Promise<void> {
    this.disconnectWebPlayer();
    await firstValueFrom(this.http.delete(`${this.backendBaseUrl}/connection`));
    this.connection.set({
      connected: false,
      needsReconnect: false,
      accessToken: null,
      expiresAt: 0,
    });
    this.devices.set([]);
    this.selectedDeviceId.set(null);
  }

  // --- Spotify Playlist & Track APIs ---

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
    const data = await this.spotifyGet(`${this.apiUrl}/me/playlists?limit=20`);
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
    let nextUrl: string | null = `${this.apiUrl}/playlists/${playlistId}/tracks?fields=items(track(id,name,uri,artists(name),album(name,images,release_date))),next,total&limit=50`;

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

  // --- Playback & Devices ---

  public async refreshDevices(): Promise<SpotifyDevice[]> {
    try {
      const data = await this.spotifyGet(`${this.apiUrl}/me/player/devices`);
      const list: SpotifyDevice[] = Array.isArray(data?.devices) ? data.devices : [];
      this.devices.set(list);

      const currentSelected = this.selectedDeviceId();
      if (!currentSelected || !list.some((d) => d.id === currentSelected)) {
        const preferred =
          list.find((d) => d.is_active) ||
          list.find((d) => d.id === this.webPlayerDeviceId()) ||
          list.find((d) => d.type === 'Smartphone') ||
          list[0];
        this.selectedDeviceId.set(preferred?.id || null);
      }
      return list;
    } catch {
      return [];
    }
  }

  public async ensureWebPlayerReady(): Promise<string | null> {
    if (Capacitor.isNativePlatform()) return null;
    if (this.webPlayerDeviceId()) return this.webPlayerDeviceId();
    if (this.connection().spotifyProduct && this.connection().spotifyProduct !== 'premium') {
      return null;
    }

    try {
      await this.loadWebPlaybackSdk();
      if (!window.Spotify?.Player) return null;

      if (this.webPlayer) {
        this.webPlayer.disconnect();
      }

      return await new Promise<string | null>((resolve) => {
        const timeout = setTimeout(() => resolve(null), 5000);
        this.webPlayer = new window.Spotify.Player({
          name: 'CoupleTasks · Spot the Year',
          getOAuthToken: async (cb: (token: string) => void) => {
            const fresh = await this.getValidAccessToken();
            if (fresh) cb(fresh);
          },
          volume: 0.75,
        });

        this.webPlayer.addListener('ready', ({ device_id }: { device_id: string }) => {
          clearTimeout(timeout);
          this.ngZone.run(() => {
            this.webPlayerDeviceId.set(device_id);
            if (!this.selectedDeviceId()) {
              this.selectedDeviceId.set(device_id);
            }
          });
          resolve(device_id);
        });

        this.webPlayer.addListener('initialization_error', () => {
          clearTimeout(timeout);
          resolve(null);
        });
        this.webPlayer.addListener('account_error', () => {
          clearTimeout(timeout);
          resolve(null);
        });

        this.webPlayer.connect().then((ok: boolean) => {
          if (!ok) {
            clearTimeout(timeout);
            resolve(null);
          }
        });
      });
    } catch {
      return null;
    }
  }

  public disconnectWebPlayer(): void {
    if (this.webPlayer) {
      try {
        this.webPlayer.disconnect();
      } catch {}
      this.webPlayer = null;
      this.webPlayerDeviceId.set(null);
    }
  }

  public async playTrack(spotifyUri: string, isResumeOnly = false): Promise<{ fallbackOpened: boolean }> {
    let targetDeviceId = this.selectedDeviceId();
    if (!targetDeviceId) {
      const devices = await this.refreshDevices();
      targetDeviceId = this.selectedDeviceId();
      if (!targetDeviceId && !Capacitor.isNativePlatform()) {
        targetDeviceId = await this.ensureWebPlayerReady();
      } else if (!targetDeviceId && devices.length > 0) {
        targetDeviceId = devices[0].id;
      }
    }

    const query = targetDeviceId ? `?device_id=${encodeURIComponent(targetDeviceId)}` : '';
    const body = isResumeOnly ? undefined : { uris: [spotifyUri] };

    const res = await this.spotifyRequest('PUT', `${this.apiUrl}/me/player/play${query}`, body);
    if (res.status >= 200 && res.status < 300) {
      this.maskMediaSession();
      return { fallbackOpened: false };
    }

    // Fallback: open track URI cleanly in native Spotify app / web player
    window.location.href = spotifyUri;
    return { fallbackOpened: true };
  }

  public async pausePlayback(): Promise<void> {
    const targetDeviceId = this.selectedDeviceId();
    const query = targetDeviceId ? `?device_id=${encodeURIComponent(targetDeviceId)}` : '';
    await this.spotifyRequest('PUT', `${this.apiUrl}/me/player/pause${query}`);
  }

  private maskMediaSession(): void {
    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: 'À vous de deviner !',
        artist: 'Spot the Year',
        album: 'CoupleTasks',
        artwork: [{ src: 'assets/app.png', sizes: '512x512', type: 'image/png' }],
      });
    }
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
