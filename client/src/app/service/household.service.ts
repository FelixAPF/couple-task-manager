import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { environment } from '../environment';
import {
  Household,
  HouseholdMember,
  HouseholdStatsDto,
  TopMealDto,
  MemberTaskStatDto,
  MemberChefStatDto,
  UpdateHouseholdSettings,
} from '../model/household';
import {
  BehaviorSubject,
  catchError,
  finalize,
  map,
  Observable,
  of,
  tap,
  throwError,
  timeout,
} from 'rxjs';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from './offline-state.service';

// Use 'export type' for isolatedModules compatibility
export type {
  HouseholdStatsDto,
  TopMealDto,
  MemberTaskStatDto,
  MemberChefStatDto,
};

const HOUSEHOLD_CACHE_KEY = 'household:v1';

@Injectable({
  providedIn: 'root',
})
export class HouseholdService {
  readonly baseUrl: string = `${environment.apiUrl}household`;
  private householdSubject = new BehaviorSubject<Household | null>(null);
  private offlineState = inject(OfflineStateService, { optional: true });
  private hasLiveHousehold = false;
  private revalidating = false;

  public household$: Observable<Household | null> = this.householdSubject.asObservable();
  public currentUser$: Observable<HouseholdMember | null> = this.household$.pipe(
    map((household) => household?.currentUser ?? null)
  );

  constructor(private http: HttpClient) {}

  restoreCachedHousehold(): Household | null {
    const existing = this.householdSubject.value;
    if (existing) {
      return existing;
    }
    const cached = this.readCachedHousehold();
    if (!cached) {
      return null;
    }
    this.hasLiveHousehold = false;
    this.householdSubject.next(cached);
    this.offlineState?.markDomainStale('household', true);
    return cached;
  }

  retrieveHousehold(forceRefresh = false): Observable<Household | null> {
    const inMemory = this.householdSubject.value;
    if (!forceRefresh && inMemory) {
      if (!this.hasLiveHousehold) {
        this.revalidateHouseholdInBackground();
      }
      return of(inMemory);
    }

    if (!forceRefresh) {
      const cached = this.readCachedHousehold();
      if (cached) {
        this.hasLiveHousehold = false;
        this.setHousehold(cached);
        this.offlineState?.markDomainStale('household', true);
        this.revalidateHouseholdInBackground();
        return of(cached);
      }
    }

    return this.http.get<Household>(`${this.baseUrl}`).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      tap((household) => {
        this.hasLiveHousehold = true;
        this.setHousehold(household);
        this.offlineState?.markDomainStale('household', false);
      }),
      catchError((err) => {
        if (isTransientNetworkError(err)) {
          this.offlineState?.reportOutage();
        }
        const fallback = this.householdSubject.value ?? this.readCachedHousehold();
        if (fallback) {
          this.offlineState?.markDomainStale('household', true);
          return of(fallback);
        }
        return throwError(() => err);
      })
    );
  }

  setHousehold(household: Household | null) {
    if (household === null) {
      this.hasLiveHousehold = false;
    }
    this.householdSubject.next(household);
    this.writeCachedHousehold(household);
  }

  private revalidateHouseholdInBackground(): void {
    if (this.revalidating) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.offlineState?.markDomainStale('household', true);
      return;
    }

    this.revalidating = true;
    this.http
      .get<Household>(`${this.baseUrl}`)
      .pipe(
        timeout(API_FAST_TIMEOUT_MS),
        tap((household) => {
          this.hasLiveHousehold = true;
          this.setHousehold(household);
          this.offlineState?.markDomainStale('household', false);
        }),
        catchError((err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState?.reportOutage();
          }
          return of(null);
        }),
        finalize(() => {
          this.revalidating = false;
        })
      )
      .subscribe();
  }

  private readCachedHousehold(): Household | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(HOUSEHOLD_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Household;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeCachedHousehold(household: Household | null): void {
    if (typeof localStorage === 'undefined') return;
    try {
      if (household) {
        localStorage.setItem(HOUSEHOLD_CACHE_KEY, JSON.stringify(household));
      } else {
        localStorage.removeItem(HOUSEHOLD_CACHE_KEY);
      }
    } catch {
      // Ignore storage quota or private mode errors.
    }
  }

  joinHousehold(joinKey: string) {
    return this.http.post<Household>(`${this.baseUrl}/join`, joinKey).pipe(
      tap((joinedHousehold) => {
        this.hasLiveHousehold = true;
        this.setHousehold(joinedHousehold);
        this.offlineState?.markDomainStale('household', false);
      })
    );
  }

  getHouseholdStats(period: 'WEEK' | 'MONTH' | 'YEAR' = 'YEAR', year?: number): Observable<HouseholdStatsDto> {
    let params = `period=${period}`;
    if (year) {
      params += `&year=${year}`;
    }
    return this.http.get<HouseholdStatsDto>(`${this.baseUrl}/stats?${params}`);
  }

  getCurrentHousehold(){
    return this.householdSubject.value;
  }

  updateMemberImage(memberId: number, imageFile: File): Observable<{ url: string, message: string }> {
    const formData = new FormData();
    formData.append('file', imageFile, imageFile.name);
    return this.http.post<{ url: string, message: string }>(`${environment.apiUrl}files/household/${memberId}/image`, formData)
      .pipe(
        tap(response => {
          const currentHousehold = this.householdSubject.getValue();
          if (currentHousehold && currentHousehold.members) {
            const memberIndex = currentHousehold.members.findIndex(m => m.id === memberId);
            if (memberIndex !== -1) {
              const originalMember = currentHousehold.members[memberIndex];
              const updatedMember: HouseholdMember = {
                ...originalMember,
                imageUrl: response.url
              };
              const updatedMembers = [
                ...currentHousehold.members.slice(0, memberIndex),
                updatedMember,
                ...currentHousehold.members.slice(memberIndex + 1)
              ];
              const updatedCurrentUser =
                currentHousehold.currentUser?.id === memberId
                  ? { ...currentHousehold.currentUser, imageUrl: response.url }
                  : currentHousehold.currentUser;
              this.setHousehold({
                ...currentHousehold,
                members: updatedMembers,
                currentUser: updatedCurrentUser,
              });
            }
          }
        })
      );
  }

  getCurrentMembers(): HouseholdMember[] | null {
    const currentHousehold = this.householdSubject.getValue();
    return currentHousehold?.members ?? null;
  }

  getHouseholdMembersBirthdays(): Observable<(Date | null)[]> {
    return this.householdSubject.pipe(map(household => {
      if (!household) return [];
      return household.members.map(member => {
        return member.birthDay ? new Date(member.birthDay) : null;
      });
    }));
  }

  updateHouseholdSettings(updateHouseholdSettings: UpdateHouseholdSettings): Observable<Household> {
    return this.http.put<Household>(`${this.baseUrl}/settings`, updateHouseholdSettings).pipe(
      tap(updatedHousehold => {
        const household = this.householdSubject.value;
        if(household === null) return;
        this.setHousehold({ ...household, ...updatedHousehold });
      })
    );
  }

  changeMemberRewardColor(memberId: number, color: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/members/${memberId}/reward-color`, color);
  }

  increaseMemberRewardPoint(memberId: number): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/members/${memberId}/reward-point`, {});
  }

  resetMemberPoints(memberId: number): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/members/${memberId}/reward-point/reset`, {});
  }
}