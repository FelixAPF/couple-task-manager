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
} from 'rxjs';
import { Router } from '@angular/router';
import { HouseholdService } from './household.service';
import { PushNotificationService } from './push.notification.service';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import { Preferences } from '@capacitor/preferences';

export interface AuthResponse {
  token: string;
  refreshToken: string;
}

export const AUTH_SERVER_KEY = 'coupletasks.app.auth';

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

  constructor(
    private http: HttpClient,
    private householdService: HouseholdService,
    private pushNotificationService: PushNotificationService
  ) {}

  public attemptSilentLogin(): Observable<any> {
    return from(this.getRefreshToken()).pipe(
      switchMap((refreshToken) => {
        if (!refreshToken) {
          return of(null);
        }
        return this.refreshToken().pipe(
          catchError((err) => {
            const status = err?.status;
            // Only clear stored credentials if the server explicitly rejected the refresh token.
            // Keep the refresh token on transient network (status 0) or 5xx outages.
            if (status === 401 || status === 403) {
              return from(this.logout(true)).pipe(switchMap(() => of(null)));
            }
            return of(null);
          })
        );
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

          if (response.refreshToken) {
            await Preferences.set({
              key: this.REFRESH_TOKEN_KEY,
              value: response.refreshToken,
            });
          }
          this.isLoggedInSubject.next(true);
          this.pushNotificationService.sendTokenToBackend();
        }
        return response;
      })
    );
  }

  getCurrentUser(): any {
    if (!this.inMemoryAccessToken) return null;
    try {
      const payload = this.inMemoryAccessToken.split('.')[1];
      const decoded = JSON.parse(atob(payload));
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
        }
        if (response?.refreshToken) {
          await Preferences.set({
            key: this.REFRESH_TOKEN_KEY,
            value: response.refreshToken,
          });
        }
        this.isLoggedInSubject.next(true);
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

  register(registerRequest: RegisterRequest): Observable<RegisterRequest> {
    return this.http.post<RegisterRequest>(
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

  invalidateBiometricsCredentials() {
    NativeBiometric.deleteCredentials({ server: AUTH_SERVER_KEY });
  }

  deleteAccount(): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/account`);
  }
}
