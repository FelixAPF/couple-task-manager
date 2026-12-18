import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest,
} from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, from, Observable, switchMap, throwError } from 'rxjs';
import { environment } from '../environment';
import { AuthService } from '../service/auth.service';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  private authService = inject(AuthService);

  private readonly api = new URL(environment.apiUrl, document.baseURI);

  private requiresAuth(url: string): boolean {
    const target = new URL(url, document.baseURI);
    if (target.origin !== this.api.origin || !target.pathname.startsWith(this.api.pathname)) return false;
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
      switchMap((response) => {
        if (!response?.token) {
          return throwError(() => originalError);
        }
        return next.handle(this.addToken(originalRequest, response.token));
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

        return throwError(() => refreshError);
      })
    );
  }

  intercept(
    req: HttpRequest<any>,
    next: HttpHandler
  ): Observable<HttpEvent<any>> {
    if (!this.requiresAuth(req.url)) {
      return next.handle(req);
    }

    const token = this.authService.getToken();
    const authReq =
      token
        ? this.addToken(req, token)
        : req;

    return next.handle(authReq).pipe(
      catchError((error: HttpErrorResponse) => {
        if (error.status === 401) {
          return this.handle401Error(authReq, next, error);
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
