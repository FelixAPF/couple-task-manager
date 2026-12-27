import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, from, Observable, switchMap, tap, throwError, timeout } from 'rxjs';
import { environment } from '../environment';
import { AuthService } from '../service/auth.service';
import {
  REACHABILITY_CHECK,
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from '../service/offline-state.service';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  private authService = inject(AuthService);
  private offlineState = inject(OfflineStateService, { optional: true });

  private get baseUri(): string {
    return typeof document !== 'undefined' ? document.baseURI : 'https://app.local/';
  }

  private readonly api = new URL(environment.apiUrl, this.baseUri);

  private isApiUrl(url: string): boolean {
    try {
      const target = new URL(url, this.baseUri);
      return target.origin === this.api.origin && target.pathname.startsWith(this.api.pathname);
    } catch {
      return false;
    }
  }

  private requiresAuth(url: string): boolean {
    if (!this.isApiUrl(url)) return false;
    const target = new URL(url, this.baseUri);
    const route = target.pathname.slice(this.api.pathname.length);
    return !['auth/login', 'auth/refresh', 'auth/register'].includes(route);
  }

  private addToken(request: HttpRequest<any>, token: string): HttpRequest<any> {
    return request.clone({
      setHeaders: { Authorization: `Bearer ${token}` },
    });
  }

  private handle401Error(
    originalRequest: HttpRequest<any>,
    next: HttpHandler,
    originalError: HttpErrorResponse
  ): Observable<HttpEvent<any>> {
    // AuthService.refreshToken() deduplicates concurrent refreshes via shareReplay(1)
    return this.authService.refreshToken().pipe(
      timeout(API_FAST_TIMEOUT_MS),
      switchMap((response) => {
        if (!response?.token) {
          return throwError(() => originalError);
        }
        return next.handle(this.addToken(originalRequest, response.token)).pipe(
          tap((event) => {
            if (event instanceof HttpResponse) {
              this.offlineState?.reportOnline();
            }
          }),
          catchError((retryErr) => {
            if (isTransientNetworkError(retryErr)) {
              this.offlineState?.reportOutage();
            }
            return throwError(() => retryErr);
          })
        );
      }),
      catchError((refreshError) => {
        const status = refreshError?.status;
        const missingRefresh =
          refreshError?.message === 'No refresh token available';

        // Only log out when the refresh token is genuinely missing, expired, or rejected (401/403).
        // Do NOT log the user out on transient network errors (status 0) or 5xx server hiccups.
        if (missingRefresh || status === 401 || status === 403) {
          return from(this.authService.logout(true)).pipe(
            switchMap(() => throwError(() => refreshError))
          );
        }

        if (isTransientNetworkError(refreshError)) {
          this.offlineState?.reportOutage();
        }

        return throwError(() => refreshError);
      })
    );
  }

  intercept(
    req: HttpRequest<any>,
    next: HttpHandler
  ): Observable<HttpEvent<any>> {
    // The public probe owns its timeout and recovery transition. Never refresh
    // credentials or emit online before its response has been verified.
    if (req.context.get(REACHABILITY_CHECK)) return next.handle(req);
    if (!this.requiresAuth(req.url)) {
      if (!this.isApiUrl(req.url)) {
        return next.handle(req);
      }
      return next.handle(req).pipe(
        tap((event) => {
          if (event instanceof HttpResponse) {
            this.offlineState?.reportOnline();
          }
        }),
        catchError((error) => {
          if (isTransientNetworkError(error)) {
            this.offlineState?.reportOutage();
          }
          return throwError(() => error);
        })
      );
    }

    const token = this.authService.getToken();
    if (!token && this.authService.hasOfflineSession?.()) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.offlineState?.reportBrowserOffline();
        return throwError(() => ({ status: 0, message: 'Offline' }));
      }
      return this.handle401Error(
        req,
        next,
        new HttpErrorResponse({ status: 401, url: req.url })
      );
    }

    const authReq =
      token
        ? this.addToken(req, token)
        : req;

    return next.handle(authReq).pipe(
      tap((event) => {
        if (event instanceof HttpResponse) {
          this.offlineState?.reportOnline();
        }
      }),
      catchError((error: HttpErrorResponse) => {
        if (error.status === 401) {
          return this.handle401Error(authReq, next, error);
        }

        if (isTransientNetworkError(error)) {
          this.offlineState?.reportOutage();
        }

        if (error.status === 0) {
          console.warn('Network error — device may be offline.');
        }

        // Propagate errors cleanly to calling components without kicking the user out or redirecting on 4xx.
        return throwError(() => error);
      })
    );
  }
}
