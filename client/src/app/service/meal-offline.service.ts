import { HttpClient } from '@angular/common/http';
import { Injectable, OnDestroy, computed, inject } from '@angular/core';
import {
  Observable,
  Subject,
  Subscription,
  catchError,
  firstValueFrom,
  map,
  of,
  throwError,
  timeout,
} from 'rxjs';
import { environment } from '../environment';
import { Meal } from '../model/meals';
import { HouseholdService } from './household.service';
import { MealService } from './meal.service';
import { OfflineAssetCacheService } from './offline-asset-cache.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from './offline-state.service';

export interface TwoWeekMealsCache {
  startIso: string;
  endIso: string;
  fetchedAt: number;
  meals: Meal[];
}

export type MealQueueOperationType = 'MOVE' | 'SWAP_DATE' | 'SWAP_MEALS' | 'DELETE';

export interface MealQueueOperation {
  opId: string;
  type: MealQueueOperationType;
  mealId: number;
  targetMealId?: number;
  targetDateIso: string;
  queuedAt: number;
}

export interface MealsSwrResult {
  meals: Meal[];
  fromCache: boolean;
  stale: boolean;
}

export interface MealMutationResult {
  mode: 'synced' | 'queued';
  meal?: Meal;
}

export function toLocalIsoDate(value: Date | string | number): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTwoWeekBounds(anchorDate: Date = new Date()): {
  start: Date;
  end: Date;
  startIso: string;
  endIso: string;
} {
  const anchor = new Date(anchorDate);
  const dayOfWeek = anchor.getDay(); // 0=Sun..6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const start = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() + diffToMonday,
    0,
    0,
    0,
    0
  );
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 13,
    23,
    59,
    59,
    999
  );

  return {
    start,
    end,
    startIso: toLocalIsoDate(start),
    endIso: toLocalIsoDate(end),
  };
}

@Injectable({
  providedIn: 'root',
})
export class MealOfflineService implements OnDestroy {
  private mealService = inject(MealService);
  private householdService = inject(HouseholdService);
  private offlineState = inject(OfflineStateService);
  private assetCache = inject(OfflineAssetCacheService);
  private http = inject(HttpClient);

  private readonly mealsUpdatedSubject = new Subject<void>();
  readonly mealsUpdated$ = this.mealsUpdatedSubject.asObservable();

  readonly pendingQueueCount = computed(
    () => this.offlineState.pendingQueueCounts()['meals'] ?? 0
  );
  readonly isOffline = this.offlineState.isOffline;
  readonly isStale = computed(() =>
    Boolean(this.offlineState.staleDomains()['meals'])
  );
  readonly isSyncing = computed(() =>
    Boolean(this.offlineState.syncingDomains()['meals'])
  );

  private subscriptions = new Subscription();
  private activeHouseholdId: number | null = null;
  private isReplaying = false;
  private inflightPrefetch: Promise<Meal[]> | null = null;

  constructor() {
    this.syncQueueCountForHousehold(this.getHouseholdId());

    if (this.householdService.household$) {
      this.subscriptions.add(
        this.householdService.household$.subscribe((household) => {
          const id = household?.id ?? null;
          if (id === this.activeHouseholdId) return;
          this.activeHouseholdId = id;
          this.syncQueueCountForHousehold(id);
          if (id !== null && this.isBrowserOnline() && !this.offlineState.isOffline()) {
            void this.replayQueue();
          }
        })
      );
    }

    if (this.offlineState.online$) {
      this.subscriptions.add(
        this.offlineState.online$.subscribe(() => {
          void this.replayQueue();
        })
      );
    }

    if (
      this.activeHouseholdId !== null &&
      this.isBrowserOnline() &&
      !this.offlineState.isOffline() &&
      this.readQueue(this.activeHouseholdId).length > 0
    ) {
      void this.replayQueue();
    }
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  hasTwoWeekCache(householdId: number | null = this.getHouseholdId()): boolean {
    return this.readTwoWeekCache(householdId) !== null;
  }

  /**
   * Prefetches current week + next week (14 days, Monday 00:00:00.000 to Sunday +13d 23:59:59.999)
   * and warms IndexedDB thumbnail caches for recipe images and chef avatars.
   */
  async prefetchTwoWeeks(anchorDate?: Date): Promise<Meal[]> {
    const householdId = this.getHouseholdId();
    if (householdId === null) {
      return [];
    }

    if (!this.isBrowserOnline()) {
      this.offlineState.markDomainStale('meals', true);
      return this.readTwoWeekCache(householdId)?.meals ?? [];
    }

    if (this.inflightPrefetch && !anchorDate) {
      return this.inflightPrefetch;
    }

    const bounds = getTwoWeekBounds(anchorDate);
    const task = (async () => {
      try {
        const liveMeals = await firstValueFrom(
          this.mealService
            .getMealsByDateRange(bounds.start.getTime(), bounds.end.getTime() + 1)
            .pipe(timeout(API_FAST_TIMEOUT_MS))
        );
        const queue = this.readQueue(householdId);
        const resolvedMeals =
          queue.length > 0
            ? this.applyQueueOperations(liveMeals || [], queue)
            : liveMeals || [];

        this.writeTwoWeekCache(householdId, {
          startIso: bounds.startIso,
          endIso: bounds.endIso,
          fetchedAt: Date.now(),
          meals: resolvedMeals,
        });

        this.offlineState.reportOnline();
        this.offlineState.markDomainStale('meals', false);
        void this.prefetchMealImages(resolvedMeals, householdId);
        return resolvedMeals;
      } catch (err) {
        if (isTransientNetworkError(err)) {
          this.offlineState.reportOutage();
          this.offlineState.markDomainStale('meals', true);
        }
        return this.readTwoWeekCache(householdId)?.meals ?? [];
      } finally {
        if (!anchorDate) {
          this.inflightPrefetch = null;
        }
      }
    })();

    if (!anchorDate) {
      this.inflightPrefetch = task;
    }
    return task;
  }

  /**
   * Stale-While-Revalidate read for a date range [startMillis, endMillis].
   */
  getMealsForDateRange(
    startMillis: number,
    endMillis: number
  ): Observable<MealsSwrResult> {
    const householdId = this.getHouseholdId();
    const rangeStartIso = toLocalIsoDate(new Date(startMillis));
    const rangeEndIso = toLocalIsoDate(new Date(Math.max(startMillis, endMillis - 1)));

    return new Observable<MealsSwrResult>((subscriber) => {
      let hasEmittedCache = false;
      const cached = householdId !== null ? this.readTwoWeekCache(householdId) : null;

      if (cached) {
        const overlapsCache = !(
          rangeEndIso < cached.startIso || rangeStartIso > cached.endIso
        );
        const filteredCached = this.filterMealsByIsoRange(
          cached.meals,
          rangeStartIso,
          rangeEndIso
        );
        if (overlapsCache || filteredCached.length > 0) {
          hasEmittedCache = true;
          subscriber.next({
            meals: filteredCached,
            fromCache: true,
            stale:
              this.offlineState.isOffline() ||
              Boolean(this.offlineState.staleDomains()['meals']),
          });
        }
      }

      if (!this.isBrowserOnline()) {
        this.offlineState.markDomainStale('meals', true);
        if (!hasEmittedCache && cached) {
          subscriber.next({ meals: [], fromCache: true, stale: true });
        }
        if (hasEmittedCache || cached) {
          subscriber.complete();
        } else {
          subscriber.error(new Error('Offline with no cached meals'));
        }
        return;
      }

      const sub = this.mealService
        .getMealsByDateRange(startMillis, endMillis)
        .pipe(timeout(API_FAST_TIMEOUT_MS))
        .subscribe({
          next: (liveMeals) => {
            const queue = householdId !== null ? this.readQueue(householdId) : [];
            const resolved =
              queue.length > 0
                ? this.applyQueueOperations(liveMeals || [], queue)
                : liveMeals || [];

            if (householdId !== null) {
              this.mergeRangeIntoTwoWeekCache(
                householdId,
                rangeStartIso,
                rangeEndIso,
                resolved
              );
              void this.prefetchMealImages(resolved, householdId);
            }

            this.offlineState.reportOnline();
            this.offlineState.markDomainStale('meals', false);
            subscriber.next({
              meals: resolved,
              fromCache: false,
              stale: false,
            });
            subscriber.complete();
          },
          error: (err) => {
            if (isTransientNetworkError(err)) {
              this.offlineState.reportOutage();
              this.offlineState.markDomainStale('meals', true);
              if (hasEmittedCache) {
                subscriber.complete();
                return;
              }
            }
            if (hasEmittedCache) {
              subscriber.complete();
            } else {
              subscriber.error(err);
            }
          },
        });

      return () => sub.unsubscribe();
    });
  }

  /**
   * Stale-While-Revalidate read for today's meals.
   */
  getMealsForToday(): Observable<MealsSwrResult> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayIso = toLocalIsoDate(today);
    const householdId = this.getHouseholdId();

    return new Observable<MealsSwrResult>((subscriber) => {
      let hasEmittedCache = false;
      const cached = householdId !== null ? this.readTwoWeekCache(householdId) : null;

      if (cached) {
        const todayMeals = this.filterMealsByIsoRange(cached.meals, todayIso, todayIso);
        hasEmittedCache = true;
        subscriber.next({
          meals: todayMeals,
          fromCache: true,
          stale:
            this.offlineState.isOffline() ||
            Boolean(this.offlineState.staleDomains()['meals']),
        });
      }

      if (!this.isBrowserOnline()) {
        this.offlineState.markDomainStale('meals', true);
        if (!hasEmittedCache) {
          subscriber.next({ meals: [], fromCache: true, stale: true });
        }
        subscriber.complete();
        return;
      }

      const sub = this.mealService
        .getMealsByDate(today)
        .pipe(timeout(API_FAST_TIMEOUT_MS))
        .subscribe({
          next: (liveMeals) => {
            const queue = householdId !== null ? this.readQueue(householdId) : [];
            const resolved =
              queue.length > 0
                ? this.applyQueueOperations(liveMeals || [], queue)
                : liveMeals || [];

            if (householdId !== null) {
              this.mergeRangeIntoTwoWeekCache(
                householdId,
                todayIso,
                todayIso,
                resolved
              );
              void this.prefetchMealImages(resolved, householdId);
            }

            this.offlineState.reportOnline();
            this.offlineState.markDomainStale('meals', false);
            subscriber.next({
              meals: resolved,
              fromCache: false,
              stale: false,
            });
            subscriber.complete();
          },
          error: (err) => {
            if (isTransientNetworkError(err)) {
              this.offlineState.reportOutage();
              this.offlineState.markDomainStale('meals', true);
            }
            if (hasEmittedCache) {
              subscriber.complete();
            } else {
              subscriber.next({ meals: [], fromCache: false, stale: true });
              subscriber.complete();
            }
          },
        });

      return () => sub.unsubscribe();
    });
  }

  moveMeal(meal: Meal, targetDate: Date): Observable<MealMutationResult> {
    if (meal?.id == null) {
      return throwError(() => new Error('Meal id is required for moveMeal'));
    }

    const op: MealQueueOperation = {
      opId: this.generateOpId(),
      type: 'MOVE',
      mealId: meal.id,
      targetDateIso: new Date(targetDate).toISOString(),
      queuedAt: Date.now(),
    };

    if (this.shouldQueueImmediately()) {
      this.enqueueAndApplyOptimistically(op, [meal]);
      return of({ mode: 'queued' });
    }

    return this.mealService.moveMeal(meal, targetDate).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map((res) => {
        this.applyOptimisticOpToCache(op, [meal]);
        this.offlineState.reportOnline();
        this.offlineState.markDomainStale('meals', false);
        this.mealsUpdatedSubject.next();
        return { mode: 'synced' as const, meal: res };
      }),
      catchError((err) => {
        if (isTransientNetworkError(err)) {
          this.offlineState.reportOutage();
          this.offlineState.markDomainStale('meals', true);
          this.enqueueAndApplyOptimistically(op, [meal]);
          return of({ mode: 'queued' as const });
        }
        return throwError(() => err);
      })
    );
  }

  swapMeal(meal: Meal, targetDate: Date): Observable<MealMutationResult> {
    if (meal?.id == null) {
      return throwError(() => new Error('Meal id is required for swapMeal'));
    }

    const op: MealQueueOperation = {
      opId: this.generateOpId(),
      type: 'SWAP_DATE',
      mealId: meal.id,
      targetDateIso: new Date(targetDate).toISOString(),
      queuedAt: Date.now(),
    };

    if (this.shouldQueueImmediately()) {
      this.enqueueAndApplyOptimistically(op, [meal]);
      return of({ mode: 'queued' });
    }

    return this.mealService.swapMeal(meal, targetDate).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map((res) => {
        this.applyOptimisticOpToCache(op, [meal]);
        this.offlineState.reportOnline();
        this.offlineState.markDomainStale('meals', false);
        this.mealsUpdatedSubject.next();
        return { mode: 'synced' as const, meal: res };
      }),
      catchError((err) => {
        if (isTransientNetworkError(err)) {
          this.offlineState.reportOutage();
          this.offlineState.markDomainStale('meals', true);
          this.enqueueAndApplyOptimistically(op, [meal]);
          return of({ mode: 'queued' as const });
        }
        return throwError(() => err);
      })
    );
  }

  swapMeals(sourceMeal: Meal, targetMeal: Meal): Observable<MealMutationResult> {
    if (sourceMeal?.id == null || targetMeal?.id == null) {
      return throwError(() => new Error('Both meal ids are required for swapMeals'));
    }

    const op: MealQueueOperation = {
      opId: this.generateOpId(),
      type: 'SWAP_MEALS',
      mealId: sourceMeal.id,
      targetMealId: targetMeal.id,
      targetDateIso: new Date(targetMeal.date).toISOString(),
      queuedAt: Date.now(),
    };

    if (this.shouldQueueImmediately()) {
      this.enqueueAndApplyOptimistically(op, [sourceMeal, targetMeal]);
      return of({ mode: 'queued' });
    }

    return this.mealService.swapMeals(sourceMeal, targetMeal).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map((res) => {
        this.applyOptimisticOpToCache(op, [sourceMeal, targetMeal]);
        this.offlineState.reportOnline();
        this.offlineState.markDomainStale('meals', false);
        this.mealsUpdatedSubject.next();
        return { mode: 'synced' as const, meal: res };
      }),
      catchError((err) => {
        if (isTransientNetworkError(err)) {
          this.offlineState.reportOutage();
          this.offlineState.markDomainStale('meals', true);
          this.enqueueAndApplyOptimistically(op, [sourceMeal, targetMeal]);
          return of({ mode: 'queued' as const });
        }
        return throwError(() => err);
      })
    );
  }

  deleteMeal(meal: Meal): Observable<MealMutationResult> {
    if (meal?.id == null) {
      return throwError(() => new Error('Meal id is required for deleteMeal'));
    }

    const op: MealQueueOperation = {
      opId: this.generateOpId(),
      type: 'DELETE',
      mealId: meal.id,
      targetDateIso: meal.date ? new Date(meal.date).toISOString() : new Date().toISOString(),
      queuedAt: Date.now(),
    };

    if (this.shouldQueueImmediately()) {
      this.enqueueAndApplyOptimistically(op, [meal]);
      return of({ mode: 'queued' });
    }

    return this.mealService.deleteMeal(meal.id).pipe(
      timeout(API_FAST_TIMEOUT_MS),
      map(() => {
        this.applyOptimisticOpToCache(op, [meal]);
        this.offlineState.reportOnline();
        this.offlineState.markDomainStale('meals', false);
        this.mealsUpdatedSubject.next();
        return { mode: 'synced' as const };
      }),
      catchError((err) => {
        if (isTransientNetworkError(err)) {
          this.offlineState.reportOutage();
          this.offlineState.markDomainStale('meals', true);
          this.enqueueAndApplyOptimistically(op, [meal]);
          return of({ mode: 'queued' as const });
        }
        return throwError(() => err);
      })
    );
  }

  /**
   * Replays pending MOVE / SWAP_DATE / SWAP_MEALS operations sequentially FIFO.
   */
  async replayQueue(): Promise<void> {
    const householdId = this.getHouseholdId();
    if (householdId === null || this.isReplaying || !this.isBrowserOnline()) {
      return;
    }

    let queue = this.readQueue(householdId);
    if (queue.length === 0) {
      this.offlineState.setQueueCount('meals', 0);
      return;
    }

    this.isReplaying = true;
    this.offlineState.setDomainSyncing('meals', true);
    let replayedCount = 0;

    try {
      while (queue.length > 0 && this.isBrowserOnline()) {
        const op = queue[0];
        try {
          await firstValueFrom(
            this.executeQueuedOperation(op).pipe(timeout(API_FAST_TIMEOUT_MS))
          );
          replayedCount++;
          queue = this.readQueue(householdId).filter((item) => item.opId !== op.opId);
          this.writeQueue(householdId, queue);
          this.offlineState.setQueueCount('meals', queue.length);
        } catch (err) {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            this.offlineState.markDomainStale('meals', true);
            break;
          }
          // Non-transient error (e.g. 404 meal deleted remotely): drop poisoned op and continue FIFO.
          queue = this.readQueue(householdId).filter((item) => item.opId !== op.opId);
          this.writeQueue(householdId, queue);
          this.offlineState.setQueueCount('meals', queue.length);
        }
      }
    } finally {
      this.isReplaying = false;
      this.offlineState.setDomainSyncing('meals', false);
    }

    if (replayedCount > 0) {
      this.offlineState.reportOnline();
      await this.prefetchTwoWeeks();
      this.mealsUpdatedSubject.next();
    }
  }

  async prefetchMealImages(
    meals: Meal[],
    householdId: number | null = this.getHouseholdId()
  ): Promise<void> {
    if (!meals?.length || !this.isBrowserOnline()) return;

    const urls: string[] = [];
    for (const meal of meals) {
      const recipeUrl = meal?.recipe?.imageUrl;
      if (this.isPrivateFileUrl(recipeUrl)) {
        urls.push(
          this.withThumbWidth(recipeUrl, 200),
          this.withThumbWidth(recipeUrl, 400),
          this.withThumbWidth(recipeUrl, 600)
        );
      }
      const avatarUrl = meal?.assignedUser?.imageUrl;
      if (this.isPrivateFileUrl(avatarUrl)) {
        urls.push(this.withThumbWidth(avatarUrl, 100));
      }
    }

    if (urls.length === 0) return;

    await this.assetCache.prefetchUrls(
      urls,
      (url) =>
        this.http.get(this.withPrivateParam(url), {
          responseType: 'blob',
        }),
      householdId
    );
  }

  private executeQueuedOperation(op: MealQueueOperation): Observable<unknown> {
    if (op.type === 'DELETE') {
      return this.mealService.deleteMeal(op.mealId);
    }
    const sourceMeal = { id: op.mealId } as Meal;
    if (op.type === 'SWAP_MEALS' && op.targetMealId != null) {
      return this.mealService.swapMeals(sourceMeal, {
        id: op.targetMealId,
      } as Meal);
    }
    if (op.type === 'SWAP_DATE') {
      return this.mealService.swapMeal(sourceMeal, new Date(op.targetDateIso));
    }
    return this.mealService.moveMeal(sourceMeal, new Date(op.targetDateIso));
  }

  private enqueueAndApplyOptimistically(
    op: MealQueueOperation,
    seedMeals: Meal[]
  ): void {
    const householdId = this.getHouseholdId();
    if (householdId !== null) {
      const queue = [...this.readQueue(householdId), op];
      this.writeQueue(householdId, queue);
      this.offlineState.setQueueCount('meals', queue.length);
      this.applyOptimisticOpToCache(op, seedMeals);
    }
    this.mealsUpdatedSubject.next();
  }

  private applyOptimisticOpToCache(
    op: MealQueueOperation,
    seedMeals: Meal[] = []
  ): void {
    const householdId = this.getHouseholdId();
    if (householdId === null) return;

    const existing = this.readTwoWeekCache(householdId);
    const bounds = getTwoWeekBounds();
    const baseMeals = existing ? [...existing.meals] : [];

    for (const seed of seedMeals) {
      if (seed?.id != null && !baseMeals.some((m) => m.id === seed.id)) {
        baseMeals.push({ ...seed });
      }
    }

    const updatedMeals = this.applySingleOperation(baseMeals, op);
    this.writeTwoWeekCache(householdId, {
      startIso: existing?.startIso ?? bounds.startIso,
      endIso: existing?.endIso ?? bounds.endIso,
      fetchedAt: existing?.fetchedAt ?? Date.now(),
      meals: updatedMeals,
    });
  }

  private applyQueueOperations(
    meals: Meal[],
    queue: MealQueueOperation[]
  ): Meal[] {
    let current = meals.map((m) => ({ ...m }));
    for (const op of queue) {
      current = this.applySingleOperation(current, op);
    }
    return current;
  }

  private applySingleOperation(
    meals: Meal[],
    op: MealQueueOperation
  ): Meal[] {
    const cloned = meals.map((m) => ({ ...m }));

    if (op.type === 'DELETE') {
      return cloned.filter((m) => m.id !== op.mealId);
    }

    if (op.type === 'MOVE') {
      return cloned.map((m) =>
        m.id === op.mealId ? { ...m, date: new Date(op.targetDateIso) } : m
      );
    }

    if (op.type === 'SWAP_MEALS') {
      const source = cloned.find((m) => m.id === op.mealId);
      const target =
        op.targetMealId != null
          ? cloned.find((m) => m.id === op.targetMealId)
          : undefined;
      if (source && target) {
        const oldSourceDate = source.date;
        const oldTargetDate = target.date;
        source.date = new Date(oldTargetDate);
        target.date = new Date(oldSourceDate);
      } else if (source) {
        source.date = new Date(op.targetDateIso);
      }
      return cloned;
    }

    // SWAP_DATE
    const targetIso = toLocalIsoDate(op.targetDateIso);
    const source = cloned.find((m) => m.id === op.mealId);
    const targetOnDate = cloned.filter(
      (m) => m.id !== op.mealId && toLocalIsoDate(m.date) === targetIso
    );
    if (source) {
      const oldSourceDate = source.date;
      source.date = new Date(op.targetDateIso);
      if (targetOnDate.length === 1) {
        targetOnDate[0].date = new Date(oldSourceDate);
      }
    }
    return cloned;
  }

  private mergeRangeIntoTwoWeekCache(
    householdId: number,
    rangeStartIso: string,
    rangeEndIso: string,
    freshRangeMeals: Meal[]
  ): void {
    const existing = this.readTwoWeekCache(householdId);
    if (!existing) return;
    if (rangeEndIso < existing.startIso || rangeStartIso > existing.endIso) {
      return;
    }

    const keptOutsideRange = existing.meals.filter((m) => {
      const iso = toLocalIsoDate(m.date);
      return iso < rangeStartIso || iso > rangeEndIso;
    });

    const freshInsideBounds = freshRangeMeals.filter((m) => {
      const iso = toLocalIsoDate(m.date);
      return iso >= existing.startIso && iso <= existing.endIso;
    });

    const mergedById = new Map<string, Meal>();
    for (const m of [...keptOutsideRange, ...freshInsideBounds]) {
      const key =
        m.id != null
          ? `id:${m.id}`
          : `anon:${toLocalIsoDate(m.date)}:${m.recipe?.id ?? m.recipe?.name ?? ''}`;
      mergedById.set(key, m);
    }

    this.writeTwoWeekCache(householdId, {
      ...existing,
      fetchedAt: Date.now(),
      meals: Array.from(mergedById.values()),
    });
  }

  private filterMealsByIsoRange(
    meals: Meal[],
    startIso: string,
    endIso: string
  ): Meal[] {
    return meals.filter((meal) => {
      const iso = toLocalIsoDate(meal.date);
      return Boolean(iso) && iso >= startIso && iso <= endIso;
    });
  }

  private getHouseholdId(): number | null {
    const id = this.householdService.getCurrentHousehold()?.id ?? this.activeHouseholdId;
    return typeof id === 'number' && !Number.isNaN(id) ? id : null;
  }

  private syncQueueCountForHousehold(householdId: number | null): void {
    const count = householdId !== null ? this.readQueue(householdId).length : 0;
    this.offlineState.setQueueCount('meals', count);
  }

  private shouldQueueImmediately(): boolean {
    return !this.isBrowserOnline() || this.offlineState.isOffline();
  }

  private isBrowserOnline(): boolean {
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }

  private isPrivateFileUrl(value: string | null | undefined): value is string {
    if (!value) return false;
    try {
      const base =
        typeof document !== 'undefined' ? document.baseURI : 'https://app.local/';
      const api = new URL(environment.apiUrl, base);
      const image = new URL(value, base);
      const filesPath = new URL('files/', api).pathname;
      return image.origin === api.origin && image.pathname.startsWith(filesPath);
    } catch {
      return false;
    }
  }

  private withThumbWidth(url: string, width: number): string {
    if (url.includes('/files/') && !url.includes('?w=') && !url.includes('&w=')) {
      const separator = url.includes('?') ? '&' : '?';
      return `${url}${separator}w=${width}`;
    }
    return url;
  }

  private withPrivateParam(url: string): string {
    try {
      const base =
        typeof document !== 'undefined' ? document.baseURI : 'https://app.local/';
      const parsed = new URL(url, base);
      parsed.searchParams.set('private', '1');
      return parsed.href;
    } catch {
      return url.includes('?') ? `${url}&private=1` : `${url}?private=1`;
    }
  }

  private generateOpId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  private twoWeekKey(householdId: number): string {
    return `meals:2w:v1:${householdId}`;
  }

  private queueKey(householdId: number): string {
    return `meals:queue:v1:${householdId}`;
  }

  private readTwoWeekCache(householdId: number | null): TwoWeekMealsCache | null {
    if (householdId === null || typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(this.twoWeekKey(householdId));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as TwoWeekMealsCache;
      if (!parsed || !Array.isArray(parsed.meals)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private writeTwoWeekCache(
    householdId: number,
    cache: TwoWeekMealsCache
  ): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.twoWeekKey(householdId), JSON.stringify(cache));
    } catch {
      // Ignore storage quota or private mode errors.
    }
  }

  private readQueue(householdId: number | null): MealQueueOperation[] {
    if (householdId === null || typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.queueKey(householdId));
      if (!raw) return [];
      const parsed = JSON.parse(raw) as MealQueueOperation[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeQueue(householdId: number, queue: MealQueueOperation[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.queueKey(householdId), JSON.stringify(queue));
    } catch {
      // Ignore storage quota or private mode errors.
    }
  }
}
