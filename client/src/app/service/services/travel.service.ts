import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { environment } from '../../environment';
import { HouseholdService } from '../household.service';
import { HouseholdMember } from '../../model/household';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from '../offline-state.service';

export interface TravelTemplateItem {
  id?: number;
  name: string;
  category: string;
}

export interface TripItem {
  id: number;
  name: string;
  category: string;
  quantity: number;
  included: boolean;
  packed: boolean;
  userId?: number;
}

export interface Trip {
  id: number;
  destination: string;
  departureDate: string;
  items: TripItem[];
  completed: boolean;
  participants?: HouseholdMember[];
}

@Injectable({
  providedIn: 'root'
})
export class TravelService {
  private http = inject(HttpClient);
  private householdService = inject(HouseholdService);
  private offlineState = inject(OfflineStateService, { optional: true });

  private resolveHouseholdId(householdId?: number | null): number {
    if (householdId && !isNaN(Number(householdId))) {
      return Number(householdId);
    }
    const current = this.householdService.getCurrentHousehold();
    return current?.id || 1;
  }

  private getBaseUrl(): string {
    return environment.apiUrl.endsWith('/') ? environment.apiUrl : `${environment.apiUrl}/`;
  }

  private getApiUrl(householdId?: number | null): string {
    const id = this.resolveHouseholdId(householdId);
    return `${this.getBaseUrl()}api/households/${id}/travel`;
  }

  // --- Modèles par défaut ---
  getTemplate(householdId?: number | null): Observable<TravelTemplateItem[]> {
    return this.http.get<TravelTemplateItem[]>(`${this.getApiUrl(householdId)}/template`);
  }

  addTemplateItem(householdId: number | null | undefined, item: TravelTemplateItem): Observable<TravelTemplateItem> {
    return this.http.post<TravelTemplateItem>(`${this.getApiUrl(householdId)}/template`, item);
  }

  deleteTemplateItem(householdId: number | null | undefined, itemId: number): Observable<void> {
    return this.http.delete<void>(`${this.getApiUrl(householdId)}/template/${itemId}`);
  }

  // --- Voyages & Bagages ---
  getTrips(householdId?: number | null): Observable<Trip[]> {
    const id = this.resolveHouseholdId(householdId);
    const cacheKey = `travel:trips:v1:${id}`;
    const cached = this.readTripsCache(cacheKey);

    return new Observable<Trip[]>((subscriber) => {
      if (cached !== null) {
        subscriber.next(cached);
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.offlineState?.markDomainStale('dashboard', true);
        if (cached === null) {
          subscriber.next([]);
        }
        subscriber.complete();
        return;
      }

      const sub = this.http
        .get<Trip[]>(`${this.getApiUrl(id)}/trips`)
        .pipe(timeout(API_FAST_TIMEOUT_MS))
        .subscribe({
          next: (trips) => {
            const list = trips || [];
            this.writeTripsCache(cacheKey, list);
            this.offlineState?.reportOnline();
            this.offlineState?.markDomainStale('dashboard', false);
            subscriber.next(list);
            subscriber.complete();
          },
          error: (err) => {
            if (isTransientNetworkError(err)) {
              this.offlineState?.reportOutage();
              this.offlineState?.markDomainStale('dashboard', true);
            }
            if (cached !== null) {
              subscriber.complete();
            } else {
              subscriber.error(err);
            }
          },
        });

      return () => sub.unsubscribe();
    });
  }

  private readTripsCache(key: string): Trip[] | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Trip[];
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeTripsCache(key: string, trips: Trip[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(key, JSON.stringify(trips));
    } catch {
      // Ignore storage quota or private mode errors.
    }
  }

  createTrip(householdId: number | null | undefined, destination: string, departureDate: string, participantIds?: number[]): Observable<Trip> {
    return this.http.post<Trip>(`${this.getApiUrl(householdId)}/trips`, { destination, departureDate, participantIds });
  }

  deleteTrip(householdId: number | null | undefined, tripId: number): Observable<void> {
    return this.http.delete<void>(`${this.getApiUrl(householdId)}/trips/${tripId}`);
  }

  addTripItem(householdId: number | null | undefined, tripId: number, item: { name: string; category: string }): Observable<TripItem> {
    return this.http.post<TripItem>(`${this.getApiUrl(householdId)}/trips/${tripId}/items`, item);
  }

  updateTripItem(householdId: number | null | undefined, tripId: number, itemId: number, itemChanges: Partial<TripItem>): Observable<TripItem> {
    return this.http.put<TripItem>(`${this.getApiUrl(householdId)}/trips/${tripId}/items/${itemId}`, itemChanges);
  }

  deleteTripItem(householdId: number | null | undefined, tripId: number, itemId: number): Observable<void> {
    return this.http.delete<void>(`${this.getApiUrl(householdId)}/trips/${tripId}/items/${itemId}`);
  }
}