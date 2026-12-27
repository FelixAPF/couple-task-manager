import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { BehaviorSubject, firstValueFrom, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { environment } from '../environment';
import { Meal } from '../model/meals';
import { RecipeType } from '../model/recipes';
import { HouseholdService } from './household.service';
import {
  MealOfflineService,
  TwoWeekMealsCache,
  getTwoWeekBounds,
  toLocalIsoDate,
} from './meal-offline.service';
import { MealService } from './meal.service';
import { OfflineAssetCacheService } from './offline-asset-cache.service';
import { OfflineStateService } from './offline-state.service';

function makeDateAtLocalMidnight(offsetDays = 0): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d;
}

function makeMeal(
  id: number,
  date: Date,
  name: string,
  imageUrl = `${environment.apiUrl}files/recipes/${id}.jpg`,
  avatarUrl = `${environment.apiUrl}files/avatars/u1.jpg`
): Meal {
  return {
    id,
    date,
    location: 'Maison',
    isThawingNeeded: false,
    recipe: {
      id: id * 10,
      name,
      description: `Description pour ${name}`,
      category: RecipeType.PATES,
      imageUrl,
      basePortionRatio: 2,
      ingredients: [{ id: 1, name: 'Pâtes', quantity: 200, unit: 'g' }],
    },
    assignedUser: {
      id: 1,
      name: 'Alice',
      email: 'alice@example.com',
      imageUrl: avatarUrl,
      roles: [],
      rewardColor: '#6366f1',
      rewardPoints: 10,
    },
  };
}

function setup(initialOnline = true) {
  const storage = new Map<string, string>();
  const network = { onLine: initialOnline };

  vi.stubGlobal('navigator', network);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { baseURI: 'https://app.example/' });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    key: (idx: number) => Array.from(storage.keys())[idx] ?? null,
    get length() {
      return storage.size;
    },
  });

  const household$ = new BehaviorSubject<{ id: number } | null>({ id: 7 });
  const householdService = {
    household$: household$.asObservable(),
    getCurrentHousehold: () => household$.value,
  };

  const mealService = {
    getMealsByDateRange: vi.fn(() => of([] as Meal[])),
    getMealsByDate: vi.fn(() => of([] as Meal[])),
    moveMeal: vi.fn((meal: Meal, date: Date) =>
      of({ ...meal, date } as Meal)
    ),
    swapMeal: vi.fn((meal: Meal, date: Date) =>
      of({ ...meal, date } as Meal)
    ),
    swapMeals: vi.fn((source: Meal, _target: Meal) => of(source)),
    deleteMeal: vi.fn((_id: number) => of(void 0)),
  };

  const http = {
    get: vi.fn((url: string) => url.endsWith('/version') ? of('3.74') : of(new Blob(['img'], { type: 'image/jpeg' }))),
  };

  const assetCache = {
    prefetchUrls: vi.fn(
      async (
        urls: string[],
        fetcher: (url: string) => any,
        _householdId?: number | null
      ) => {
        for (const u of urls) {
          await firstValueFrom(fetcher(u));
        }
      }
    ),
  };

  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: MealService, useValue: mealService },
      { provide: HouseholdService, useValue: householdService },
      { provide: OfflineAssetCacheService, useValue: assetCache },
      {
        provide: OfflineStateService,
        useFactory: () =>
          runInInjectionContext(
            Injector.create({
              providers: [{ provide: HttpClient, useValue: http }],
            }),
            () => new OfflineStateService()
          ),
      },
    ],
  });

  const offlineState = injector.get(OfflineStateService);
  const service = runInInjectionContext(
    injector,
    () => new MealOfflineService()
  );

  return {
    service,
    offlineState,
    mealService,
    assetCache,
    http,
    storage,
    network,
    household$,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MealOfflineService', () => {
  it('prefetches 2 weeks, extracts today meal offline, and warms private thumbnails', async () => {
    const { service, mealService, assetCache, http, storage, network, offlineState } =
      setup(true);

    const today = makeDateAtLocalMidnight(0);
    const bounds = getTwoWeekBounds(today);
    const mealToday = makeMeal(101, today, 'Carbonara');
    const mealNextWeek = makeMeal(
      102,
      makeDateAtLocalMidnight(7),
      'Salade César',
      'https://external.example.com/salad.jpg',
      undefined
    );
    // Remove assignedUser on external-image meal to test selective private avatar prefetch
    delete mealNextWeek.assignedUser;

    mealService.getMealsByDateRange.mockReturnValueOnce(
      of([mealToday, mealNextWeek])
    );

    const prefetched = await service.prefetchTwoWeeks(today);
    expect(prefetched).toHaveLength(2);
    expect(mealService.getMealsByDateRange).toHaveBeenCalledWith(
      bounds.start.getTime(),
      bounds.end.getTime() + 1
    );

    const cachedRaw = storage.get('meals:2w:v1:7');
    expect(cachedRaw).toBeTruthy();
    const cached = JSON.parse(cachedRaw!) as TwoWeekMealsCache;
    expect(cached.startIso).toBe(bounds.startIso);
    expect(cached.endIso).toBe(bounds.endIso);
    expect(cached.meals).toHaveLength(2);
    expect(cached.meals[0].recipe.ingredients).toHaveLength(1);
    expect(cached.meals[0].recipe.description).toBe('Description pour Carbonara');

    // Wait microtask for fire-and-forget prefetchMealImages
    await Promise.resolve();
    expect(assetCache.prefetchUrls).toHaveBeenCalledWith(
      [
        `${environment.apiUrl}files/recipes/101.jpg?w=200`,
        `${environment.apiUrl}files/recipes/101.jpg?w=400`,
        `${environment.apiUrl}files/recipes/101.jpg?w=600`,
        `${environment.apiUrl}files/avatars/u1.jpg?w=100`,
      ],
      expect.any(Function),
      7
    );
    expect(http.get).toHaveBeenCalledWith(
      `${environment.apiUrl}files/recipes/101.jpg?w=200&private=1`,
      { responseType: 'blob' }
    );
    expect(http.get).not.toHaveBeenCalledWith(
      expect.stringContaining('external.example.com'),
      expect.anything()
    );

    // Go offline and verify today's meal is extracted immediately from 2-week cache
    network.onLine = false;
    window.dispatchEvent(new Event('offline'));
    expect(offlineState.isOffline()).toBe(true);

    const todayResults: Array<{ meals: Meal[]; fromCache: boolean; stale: boolean }> = [];
    await new Promise<void>((resolve) => {
      service.getMealsForToday().subscribe({
        next: (r) => todayResults.push(r),
        complete: () => resolve(),
      });
    });

    expect(todayResults).toHaveLength(1);
    expect(todayResults[0].fromCache).toBe(true);
    expect(todayResults[0].stale).toBe(true);
    expect(todayResults[0].meals.map((m) => m.id)).toEqual([101]);
    expect(mealService.getMealsByDate).not.toHaveBeenCalled();
  });

  it('updates cache optimistically on offline moveMeal and swapMeals and queues FIFO operations', async () => {
    const { service, mealService, storage, network, offlineState } = setup(true);

    const today = makeDateAtLocalMidnight(0);
    const tomorrow = makeDateAtLocalMidnight(1);
    const inTwoDays = makeDateAtLocalMidnight(2);

    const mealA = makeMeal(11, today, 'Tacos');
    const mealB = makeMeal(12, tomorrow, 'Ramen');

    mealService.getMealsByDateRange.mockReturnValueOnce(of([mealA, mealB]));
    await service.prefetchTwoWeeks(today);

    network.onLine = false;
    window.dispatchEvent(new Event('offline'));

    let updateEvents = 0;
    const sub = service.mealsUpdated$.subscribe(() => {
      updateEvents++;
    });

    // 1. Offline swapMeals(mealA, mealB) -> mealA moves to tomorrow, mealB moves to today
    const swapRes = await firstValueFrom(service.swapMeals(mealA, mealB));
    expect(swapRes.mode).toBe('queued');
    expect(mealService.swapMeals).not.toHaveBeenCalled();
    expect(offlineState.pendingQueueCounts()['meals']).toBe(1);
    expect(updateEvents).toBe(1);

    // Today's meal should now immediately be mealB
    const afterSwapToday = await firstValueFrom(service.getMealsForToday());
    expect(afterSwapToday.meals.map((m) => m.id)).toEqual([12]);

    // 2. Offline moveMeal(mealB, inTwoDays) -> mealB moves from today to inTwoDays
    const moveRes = await firstValueFrom(service.moveMeal(mealB, inTwoDays));
    expect(moveRes.mode).toBe('queued');
    expect(mealService.moveMeal).not.toHaveBeenCalled();
    expect(offlineState.pendingQueueCounts()['meals']).toBe(2);
    expect(updateEvents).toBe(2);

    const cachedAfterOps = JSON.parse(
      storage.get('meals:2w:v1:7')!
    ) as TwoWeekMealsCache;
    const cachedA = cachedAfterOps.meals.find((m) => m.id === 11)!;
    const cachedB = cachedAfterOps.meals.find((m) => m.id === 12)!;
    expect(toLocalIsoDate(cachedA.date)).toBe(toLocalIsoDate(tomorrow));
    expect(toLocalIsoDate(cachedB.date)).toBe(toLocalIsoDate(inTwoDays));

    const queue = JSON.parse(storage.get('meals:queue:v1:7')!);
    expect(queue).toHaveLength(2);
    expect(queue[0]).toMatchObject({
      type: 'SWAP_MEALS',
      mealId: 11,
      targetMealId: 12,
    });
    expect(queue[1]).toMatchObject({
      type: 'MOVE',
      mealId: 12,
    });

    sub.unsubscribe();
  });

  it('replays queued operations sequentially FIFO when back online and refreshes 2-week cache', async () => {
    const { service, mealService, storage, network, offlineState } = setup(false);

    const today = makeDateAtLocalMidnight(0);
    const tomorrow = makeDateAtLocalMidnight(1);
    const friday = makeDateAtLocalMidnight(3);

    const mealA = makeMeal(21, today, 'Burger');
    const mealB = makeMeal(22, tomorrow, 'Sushi');

    const bounds = getTwoWeekBounds(today);
    storage.set(
      'meals:2w:v1:7',
      JSON.stringify({
        startIso: bounds.startIso,
        endIso: bounds.endIso,
        fetchedAt: Date.now(),
        meals: [mealA, mealB],
      } satisfies TwoWeekMealsCache)
    );

    await firstValueFrom(service.swapMeals(mealA, mealB));
    await firstValueFrom(service.moveMeal(mealA, friday));
    await firstValueFrom(service.swapMeal(mealB, tomorrow));

    expect(offlineState.pendingQueueCounts()['meals']).toBe(3);

    const callOrder: string[] = [];
    mealService.swapMeals.mockImplementation((s: Meal, t: Meal) => {
      callOrder.push(`SWAP_MEALS:${s.id}->${t.id}`);
      return of(s);
    });
    mealService.moveMeal.mockImplementation((m: Meal, d: Date) => {
      callOrder.push(`MOVE:${m.id}->${toLocalIsoDate(d)}`);
      return of({ ...m, date: d });
    });
    mealService.swapMeal.mockImplementation((m: Meal, d: Date) => {
      callOrder.push(`SWAP_DATE:${m.id}->${toLocalIsoDate(d)}`);
      return of({ ...m, date: d });
    });
    mealService.getMealsByDateRange.mockReturnValueOnce(
      of([
        { ...mealA, date: friday },
        { ...mealB, date: tomorrow },
      ])
    );

    let updatedFired = 0;
    const sub = service.mealsUpdated$.subscribe(() => updatedFired++);

    // Come back online via window online event (triggers offlineState.online$ -> replayQueue)
    network.onLine = true;
    window.dispatchEvent(new Event('online'));

    // Wait for async FIFO replay + prefetchTwoWeeks
    await vi.waitFor(() => {
      expect(offlineState.pendingQueueCounts()['meals']).toBe(0);
    });

    expect(callOrder).toEqual([
      'SWAP_MEALS:21->22',
      `MOVE:21->${toLocalIsoDate(friday)}`,
      `SWAP_DATE:22->${toLocalIsoDate(tomorrow)}`,
    ]);
    expect(JSON.parse(storage.get('meals:queue:v1:7')!)).toEqual([]);
    expect(mealService.getMealsByDateRange).toHaveBeenCalledTimes(1);
    expect(updatedFired).toBeGreaterThanOrEqual(1);

    sub.unsubscribe();
  });

  it('preserves SWR cached meals when live range revalidation fails with transient error', async () => {
    const { service, mealService, storage, offlineState } = setup(true);

    const today = makeDateAtLocalMidnight(0);
    const bounds = getTwoWeekBounds(today);
    const mealToday = makeMeal(31, today, 'Risotto');

    storage.set(
      'meals:2w:v1:7',
      JSON.stringify({
        startIso: bounds.startIso,
        endIso: bounds.endIso,
        fetchedAt: Date.now(),
        meals: [mealToday],
      } satisfies TwoWeekMealsCache)
    );

    mealService.getMealsByDateRange.mockReturnValueOnce(
      throwError(() => ({ status: 503, message: 'Service Unavailable' }))
    );

    const emissions: Array<{ meals: Meal[]; fromCache: boolean; stale: boolean }> = [];
    await new Promise<void>((resolve, reject) => {
      service
        .getMealsForDateRange(bounds.start.getTime(), bounds.end.getTime() + 1)
        .subscribe({
          next: (res) => emissions.push(res),
          error: reject,
          complete: () => resolve(),
        });
    });

    expect(emissions).toHaveLength(1);
    expect(emissions[0].fromCache).toBe(true);
    expect(emissions[0].meals.map((m) => m.id)).toEqual([31]);
    expect(offlineState.serverUnreachable()).toBe(true);
    expect(offlineState.staleDomains()['meals']).toBe(true);
  });

  it('queues offline deleteMeal optimistically and replays DELETE when back online', async () => {
    const { service, mealService, storage, network, offlineState } = setup(false);

    const today = makeDateAtLocalMidnight(0);
    const bounds = getTwoWeekBounds(today);
    const mealToday = makeMeal(41, today, 'Soupe');

    storage.set(
      'meals:2w:v1:7',
      JSON.stringify({
        startIso: bounds.startIso,
        endIso: bounds.endIso,
        fetchedAt: Date.now(),
        meals: [mealToday],
      } satisfies TwoWeekMealsCache)
    );

    const delRes = await firstValueFrom(service.deleteMeal(mealToday));
    expect(delRes.mode).toBe('queued');
    expect(mealService.deleteMeal).not.toHaveBeenCalled();
    expect(offlineState.pendingQueueCounts()['meals']).toBe(1);

    const afterDeleteToday = await firstValueFrom(service.getMealsForToday());
    expect(afterDeleteToday.meals).toEqual([]);

    mealService.getMealsByDateRange.mockReturnValueOnce(of([]));
    network.onLine = true;
    window.dispatchEvent(new Event('online'));

    await vi.waitFor(() => {
      expect(offlineState.pendingQueueCounts()['meals']).toBe(0);
    });

    expect(mealService.deleteMeal).toHaveBeenCalledWith(41);
    expect(JSON.parse(storage.get('meals:queue:v1:7')!)).toEqual([]);
  });
});
