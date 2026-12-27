import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Subject, catchError, forkJoin, map, of, timeout } from 'rxjs';
import { isNewerVersion } from '../utils/version.utils';
import { environment } from '../environment';
import { API_FAST_TIMEOUT_MS } from './offline-state.service';

export interface ReleaseNotes {
  version: string;
  date?: string;
  title: string;
  summary?: string;
  imageUrl?: string | null;
  ctaLabel?: string | null;
  ctaRoute?: string | null;
  highlights: string[];
}

export const LAST_SEEN_RELEASE_KEY = 'lastSeenReleaseVersion';

@Injectable({
  providedIn: 'root',
})
export class ReleaseNotesService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}release-notes/latest`;
  private readonly openRequestSubject = new Subject<void>();
  readonly openRequest$ = this.openRequestSubject.asObservable();

  readonly latestNotes = signal<ReleaseNotes | null>(null);

  fetchLatest() {
    return forkJoin({
      server: this.http.get<ReleaseNotes | null>(this.apiUrl).pipe(
        timeout(API_FAST_TIMEOUT_MS),
        catchError(() => of(null))
      ),
      bundled: this.fetchBundledJson(),
    }).pipe(map(({server, bundled}) => {
      // Admin edits take priority for the same release, never over a newer bundle.
      if (!server?.version || !server.title) return bundled;
      return bundled?.title && isNewerVersion(bundled.version, server.version) ? bundled : server;
    }));
  }

  fetchBundledJson() {
    const url = `releases/latest.json?t=${Date.now()}`;
    return this.http.get<ReleaseNotes>(url).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      catchError(() => of(null))
    );
  }

  requestOpenModal(): void {
    this.openRequestSubject.next();
  }

  getLastSeenVersion(): string | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      return localStorage.getItem(LAST_SEEN_RELEASE_KEY);
    } catch {
      return null;
    }
  }

  markVersionSeen(version: string): void {
    if (!version || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(LAST_SEEN_RELEASE_KEY, version);
    } catch {
      // Ignore storage quota or private mode errors.
    }
  }

  shouldAutoShow(notes: ReleaseNotes | null): boolean {
    if (!notes?.version || !notes.title) return false;
    const seen = this.getLastSeenVersion();
    return !seen || (seen !== notes.version && !isNewerVersion(seen, notes.version));
  }
}
