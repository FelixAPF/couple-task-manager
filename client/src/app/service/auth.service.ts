import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { AuthRequest, RegisterRequest } from '../model/auth';
import { environment } from '../environment';
import {
  BehaviorSubject,
  Observable,
  from,
  switchMap,
  catchError,
  of,
  shareReplay,
  finalize,
  throwError,
  timeout,
  map,
} from 'rxjs';
import { Router } from '@angular/router';
import { HouseholdService } from './household.service';
import { PushNotificationService } from './push.notification.service';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import { Preferences } from '@capacitor/preferences';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  clearAllOfflineStorage,
  isTransientNetworkError,
} from './offline-state.service';
import { OfflineAssetCacheService } from './offline-asset-cache.service';

export interface AuthResponse {
  token: string;
  refreshToken: string;
}

export interface CachedUserMetadata {
  email?: string;
  role?: string;
  sub?: string;
  roles?: string[];
}

export const AUTH_SERVER_KEY = 'coupletasks.app.auth';
export const HAS_SESSION_STORAGE_KEY = 'ctm_has_session';
export const CACHED_USER_STORAGE_KEY = 'ctm_cached_user';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  readonly baseUrl: string = `${environment.apiUrl}auth`;
  private readonly REFRESH_TOKEN_KEY = 'refreshToken';

  // Access token lives strictly in memory.
  private inMemoryAccessToken: string | null = null;
  private refreshInFlight$: Observable<AuthResponse> | null = null;

  private isLoggedInSubject = new BehaviorSubject<boolean>(false);
  public isLoggedIn$: Observable<boolean> = this.isLoggedInSubject.asObservable();

  private router = inject(Router);
  private offlineState = inject(OfflineStateService, { optional: true });
  private offlineAssetCache = inject(OfflineAssetCacheService, { optional: true });

  constructor(
    private http: HttpClient,
    private householdService: HouseholdService,
    private pushNotificationService: PushNotificationService
  ) {}

  hasOfflineSession(): boolean {
    if (this.inMemoryAccessToken) {
      return true;
    }
    if (typeof localStorage === 'undefined') {
      return false;
    }
    try {
      return localStorage.getItem(HAS_SESSION_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  public attemptSilentLogin(): Observable<any> {
    return from(this.getRefreshToken()).pipe(
      switchMap((refreshToken) => {
        if (!refreshToken) {
          this.clearSessionMetadata();
          return of(null);
        }

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          this.persistHasSessionFlag();
          this.offlineState?.browserOnline.set(false);
          this.isLoggedInSubject.next(true);
          return of(null);
        }

        return this.refreshToken().pipe(
          timeout(API_FAST_TIMEOUT_MS),
          catchError((err) => {
            const status = err?.status;
            // Only clear stored credentials if the server explicitly rejected the refresh token.
            if (status === 401 || status === 403) {
              return from(this.logout(true)).pipe(switchMap(() => of(null)));
            }
            if (isTransientNetworkError(err)) {
              this.persistHasSessionFlag();
              this.isLoggedInSubject.next(true);
              this.offlineState?.reportOutage();
            }
            return of(null);
          })
        );
      })
    );
  }

  ensureAuthenticated(): Observable<boolean> {
    if (this.inMemoryAccessToken) {
      return of(true);
    }
    if (!this.hasOfflineSession()) {
      return of(false);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.offlineState?.browserOnline.set(false);
      return of(false);
    }

    return this.refreshToken().pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map((res) => !!res?.token),
      catchError((err) => {
        const status = err?.status;
        if (
          status === 401 ||
          status === 403 ||
          err?.message === 'No refresh token available'
        ) {
          return from(this.logout(true)).pipe(switchMap(() => of(false)));
        }
        if (isTransientNetworkError(err)) {
          this.offlineState?.reportOutage();
        }
        return of(false);
      })
    );
  }

  getToken(): string | null {
    return this.inMemoryAccessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    const { value } = await Preferences.get({ key: this.REFRESH_TOKEN_KEY });
    return value;
  }

  login(authRequest: AuthRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.baseUrl}/login`, authRequest).pipe(
      switchMap(async (response) => {
        if (response && response.token) {
          this.inMemoryAccessToken = response.token;
          this.persistSessionMetadata(response.token);

          if (response.refreshToken) {
            await Preferences.set({
              key: this.REFRESH_TOKEN_KEY,
              value: response.refreshToken,
            });
          }
          this.isLoggedInSubject.next(true);
          this.offlineState?.reportOnline();
          this.pushNotificationService.sendTokenToBackend();
        }
        return response;
      })
    );
  }

  getCurrentUser(): any {
    if (this.inMemoryAccessToken) {
      return this.decodeJwtUser(this.inMemoryAccessToken);
    }
    if (this.hasOfflineSession()) {
      return this.readCachedUserMetadata();
    }
    return null;
  }

  refreshToken(): Observable<AuthResponse> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }

    this.refreshInFlight$ = from(this.getRefreshToken()).pipe(
      switchMap((refreshToken) => {
        if (!refreshToken) {
          return throwError(() => new Error('No refresh token available'));
        }
        return this.http.post<AuthResponse>(`${this.baseUrl}/refresh`, {
          refreshToken,
        });
      }),
      switchMap(async (response) => {
        if (response?.token) {
          this.inMemoryAccessToken = response.token;
          this.persistSessionMetadata(response.token);
        }
        if (response?.refreshToken) {
          await Preferences.set({
            key: this.REFRESH_TOKEN_KEY,
            value: response.refreshToken,
          });
        }
        this.isLoggedInSubject.next(true);
        this.offlineState?.reportOnline();
        this.pushNotificationService.sendTokenToBackend();
        return response;
      }),
      finalize(() => {
        this.refreshInFlight$ = null;
      }),
      shareReplay(1)
    );

    return this.refreshInFlight$;
  }

  register(registerRequest: RegisterRequest): Observable<void> {
    return this.http.post<void>(
      `${this.baseUrl}/register`,
      registerRequest
    );
  }

  async logout(expiredToken: boolean = false): Promise<void> {
    if (!expiredToken && this.inMemoryAccessToken) {
      try {
        const refreshToken = await this.getRefreshToken();
        if (refreshToken) {
          this.http
            .post(`${this.baseUrl}/logout`, { refreshToken })
            .subscribe({ error: () => {} });
        }
      } catch {
        // Ignore network errors on logout
      }
    }

    this.inMemoryAccessToken = null;
    await Preferences.remove({ key: this.REFRESH_TOKEN_KEY });
    this.clearSessionMetadata();
    clearAllOfflineStorage();
    void this.offlineAssetCache?.clearAll();

    this.isLoggedInSubject.next(false);
    this.householdService.setHousehold(null);

    if (expiredToken) {
      await this.router.navigate(['/login'], {
        queryParams: { sessionExpired: 'true' },
      });
    } else {
      await this.router.navigate(['/login']);
    }
  }

  private decodeJwtUser(token: string): any {
    try {
      const payload = token.split('.')[1];
      if (!payload || typeof atob === 'undefined') return null;
      const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = JSON.parse(atob(base64));
      let userRole = decoded.role;

      if (!userRole && decoded.roles && decoded.roles.length > 0) {
        userRole = decoded.roles[0].replace('ROLE_', '');
      } else if (
        !userRole &&
        decoded.authorities &&
        decoded.authorities.length > 0
      ) {
        userRole = decoded.authorities[0].authority.replace('ROLE_', '');
      }

      return {
        ...decoded,
        role: userRole,
      };
    } catch (e) {
      console.error('Error decoding JWT token', e);
      return null;
    }
  }

  private persistHasSessionFlag(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(HAS_SESSION_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access failures.
    }
  }

  private persistSessionMetadata(token: string): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(HAS_SESSION_STORAGE_KEY, '1');
      const decoded = this.decodeJwtUser(token);
      if (decoded) {
        const metadata: CachedUserMetadata = {
          email: decoded.email,
          role: decoded.role,
          sub: decoded.sub,
          roles: decoded.roles,
        };
        localStorage.setItem(CACHED_USER_STORAGE_KEY, JSON.stringify(metadata));
      }
    } catch {
      // Ignore storage access failures.
    }
  }

  private readCachedUserMetadata(): CachedUserMetadata | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(CACHED_USER_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as CachedUserMetadata;
    } catch {
      return null;
    }
  }

  private clearSessionMetadata(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(HAS_SESSION_STORAGE_KEY);
      localStorage.removeItem(CACHED_USER_STORAGE_KEY);
    } catch {
      // Ignore storage access failures.
    }
  }

  invalidateBiometricsCredentials() {
    NativeBiometric.deleteCredentials({ server: AUTH_SERVER_KEY });
  }

  deleteAccount(): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/account`);
  }
}
