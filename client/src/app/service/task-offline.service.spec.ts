import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Household, HouseholdMember } from '../model/household';
import { Task } from '../model/task';
import { TaskHistoryDto } from '../model/task-history';
import { HouseholdService } from './household.service';
import { OfflineStateService } from './offline-state.service';
import {
  DashboardTasksResult,
  TaskOfflineQueueItem,
  TaskOfflineService,
  TaskSyncEvent,
  TodayHistoryResult,
} from './task-offline.service';
import { TaskService } from './task-service.service';

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    store,
    mock: {
      get length() {
        return store.size;
      },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    },
  };
}

function setup(options: { online?: boolean } = {}) {
  const storage = createStorageMock();
  const network = { onLine: options.online ?? true };
  const windowTarget = new EventTarget();

  vi.stubGlobal('navigator', network);
  vi.stubGlobal('window', windowTarget);
  vi.stubGlobal('localStorage', storage.mock);

  const currentUser: HouseholdMember = {
    id: 1,
    name: 'Alice',
    email: 'alice@example.com',
    roles: [],
    rewardColor: '#6366f1',
    rewardPoints: 10,
  };
  const partnerUser: HouseholdMember = {
    id: 2,
    name: 'Bob',
    email: 'bob@example.com',
    roles: [],
    rewardColor: '#ec4899',
    rewardPoints: 12,
  };

  const household$ = new BehaviorSubject<Household | null>({
    id: 9,
    name: 'Foyer Test',
    householdJoinKey: 'KEY',
    members: [currentUser, partnerUser],
    currentUser,
    enableWaysToCare: true,
    waysToCare: [],
    enableToDoList: true,
    enableWishList: true,
    enableTravelChecklist: true,
    enableFoodIntakeTracking: true,
    enableMeal: true,
    enableTasks: true,
    enableShoppingList: true,
    wishList: [],
    toDoList: [],
    toDoItems: [],
  });

  const taskServiceMock = {
    activityChanges$: new Subject<Task[]>(),
    getDashboardTasks: vi.fn(() => of([] as Task[])),
    getTodayHistory: vi.fn(() => of([] as TaskHistoryDto[])),
    completeTask: vi.fn((taskId: number) => of({ id: taskId } as Task)),
    skipTask: vi.fn((taskId: number) => of({ id: taskId } as Task)),
  };

  const httpMock = {
    get: vi.fn(() => of('1.0.0')),
  };

  const householdServiceMock = {
    household$,
    getCurrentHousehold: () => household$.value,
  };

  const baseInjector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: httpMock },
      { provide: TaskService, useValue: taskServiceMock },
      { provide: HouseholdService, useValue: householdServiceMock },
    ],
  });

  const offlineState = runInInjectionContext(
    baseInjector,
    () => new OfflineStateService()
  );

  const serviceInjector = Injector.create({
    parent: baseInjector,
    providers: [{ provide: OfflineStateService, useValue: offlineState }],
  });

  const createService = () =>
    runInInjectionContext(serviceInjector, () => new TaskOfflineService());

  return {
    storage,
    network,
    windowTarget,
    currentUser,
    partnerUser,
    household$,
    taskServiceMock,
    offlineState,
    createService,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TaskOfflineService', () => {
  it('emits cached dashboard tasks immediately (SWR) then refreshes from server and saves raw snapshot', () => {
    const ctx = setup({ online: true });
    const due1 = new Date('2026-12-19T12:00:00.000Z');
    const due2 = new Date('2026-12-20T12:00:00.000Z');

    const cachedTasks: Task[] = [
      { id: 1, title: 'Vaisselle (cache)', dueDate: due1 },
    ];
    const freshTasks: Task[] = [
      { id: 1, title: 'Vaisselle (serveur)', dueDate: due1 },
      { id: 2, title: 'Balayeuse', dueDate: due2 },
    ];

    ctx.storage.store.set(
      'tasks:dashboard:v1:9:MONTH',
      JSON.stringify(cachedTasks)
    );
    ctx.taskServiceMock.getDashboardTasks.mockReturnValueOnce(of(freshTasks));

    const service = ctx.createService();
    const emissions: DashboardTasksResult[] = [];
    service.getDashboardTasks('MONTH').subscribe((res) => emissions.push(res));

    expect(emissions).toHaveLength(2);
    expect(emissions[0]).toEqual({
      tasks: [{ id: 1, title: 'Vaisselle (cache)', dueDate: due1.toISOString() }],
      fromCache: true,
      stale: false,
    });
    expect(emissions[1]).toEqual({
      tasks: freshTasks,
      fromCache: false,
      stale: false,
    });

    const saved = JSON.parse(
      ctx.storage.store.get('tasks:dashboard:v1:9:MONTH') ?? '[]'
    );
    expect(saved.tasks).toHaveLength(2);
    expect(ctx.offlineState.staleDomains()['tasks']).toBe(false);
    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('filters cached pauses on Montreal dates, including an annual pause over New Year', () => {
    const ctx = setup({ online: false });
    vi.useFakeTimers({ toFake: ['Date'] });
    const tasks: Task[] = [
      { id: 1 },
      { id: 2, activityMode: 'DISABLED' },
      { id: 3, activityMode: 'ANNUAL', pauseStart: '2026-11-15', resumeOn: '2027-03-15' },
      { id: 4, activityMode: 'PERIOD', pauseStart: '2027-03-15', resumeOn: '2027-03-16' },
    ];
    ctx.storage.store.set('tasks:dashboard:v1:9:MONTH', JSON.stringify(tasks));
    const service = ctx.createService();
    const ids = () => {
      let result: number[] = [];
      service.getDashboardTasks().subscribe(({ tasks }) => {
        result = tasks.map((task) => task.id!);
      });
      return result;
    };

    vi.setSystemTime(new Date('2026-11-15T04:59:59Z'));
    expect(ids()).toEqual([1, 3, 4]);
    vi.setSystemTime(new Date('2026-11-15T05:00:00Z'));
    expect(ids()).toEqual([1, 4]);
    vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));
    expect(ids()).toEqual([1, 4]);
    vi.setSystemTime(new Date('2027-03-15T03:59:59Z'));
    expect(ids()).toEqual([1, 4]);
    vi.setSystemTime(new Date('2027-03-15T04:00:00Z'));
    expect(ids()).toEqual([1, 3]);
    vi.setSystemTime(new Date('2027-03-16T04:00:00Z'));
    expect(ids()).toEqual([1, 3, 4]);

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('waits for fresh due dates after cached tasks resume', () => {
    const ctx = setup({ online: false });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-15T04:00:00Z'));
    const overdue = new Date('2026-11-12T10:00:00Z');
    const future = new Date('2027-03-16T10:00:00Z');
    const paused: Task = {
      activityMode: 'ANNUAL',
      pauseStart: '2026-11-15',
      resumeOn: '2027-03-15',
    };
    const tasks: Task[] = [
      { ...paused, id: 1, dueDate: overdue },
      { ...paused, id: 2, dueDate: future },
      { id: 3, dueDate: overdue },
    ];
    ctx.storage.store.set('tasks:dashboard:v1:9:MONTH', JSON.stringify({
      tasks,
      capturedOn: '2026-11-13',
    }));

    const service = ctx.createService();
    let result: DashboardTasksResult | undefined;
    service.getDashboardTasks().subscribe((value) => (result = value));
    expect(result?.tasks.map((task) => task.id)).toEqual([2, 3]);

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('updates all cached horizons and replaces an in-flight dashboard read on activity changes', () => {
    const ctx = setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
    const dueDate = new Date('2026-12-19T12:00:00Z');
    const cached: Task[] = [{ id: 1, dueDate }, { id: 2, dueDate }, { id: 3, dueDate }];
    const month = 'tasks:dashboard:v1:9:MONTH';
    const week = 'tasks:dashboard:v1:9:WEEK';
    ctx.storage.store.set(month, JSON.stringify(cached));
    ctx.storage.store.set(week, JSON.stringify(cached));

    const staleResponse = new Subject<Task[]>();
    const freshResponse = new Subject<Task[]>();
    ctx.taskServiceMock.getDashboardTasks
      .mockReturnValueOnce(staleResponse)
      .mockReturnValueOnce(freshResponse);
    const service = ctx.createService();
    const emissions: DashboardTasksResult[] = [];
    service.getDashboardTasks().subscribe((result) => emissions.push(result));

    const changed: Task[] = [
      { id: 1, dueDate, activityMode: 'DISABLED', active: false },
      { id: 2, dueDate: new Date('2027-01-02T12:00:00Z'), activityMode: 'ENABLED' },
      { id: 3, dueDate, activityMode: 'PERIOD', pauseStart: '2027-01-01', resumeOn: '2027-02-01' },
    ];
    ctx.taskServiceMock.activityChanges$.next(changed);
    expect(ctx.taskServiceMock.getDashboardTasks).toHaveBeenCalledTimes(2);
    const expectedCache = changed.slice(2);
    expect(ctx.storage.store.get(month)).toBe(JSON.stringify({ tasks: expectedCache, capturedOn: null }));
    expect(ctx.storage.store.get(week)).toBe(JSON.stringify({ tasks: expectedCache, capturedOn: null }));

    staleResponse.next(cached);
    expect(emissions).toHaveLength(1);
    freshResponse.next(changed.slice(1, 2));
    expect(emissions[1].tasks).toEqual(changed.slice(1, 2));
    expect(ctx.storage.store.get(month)).toBe(JSON.stringify({
      tasks: changed.slice(1, 2),
      capturedOn: '2026-12-19',
    }));

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('skips a queued 409, removes the stale cached occurrence, and continues replay', async () => {
    const ctx = setup({ online: false });
    const cached: Task[] = [{ id: 1 }, { id: 2 }];
    const key = 'tasks:dashboard:v1:9:MONTH';
    ctx.storage.store.set(key, JSON.stringify(cached));
    const service = ctx.createService();
    const events: TaskSyncEvent[] = [];
    service.syncEvents$.subscribe((event) => events.push(event));

    service.completeTask(cached[0]).subscribe();
    service.skipTask(cached[1]).subscribe();
    ctx.taskServiceMock.completeTask.mockReturnValueOnce(throwError(() => ({ status: 409 })));
    ctx.network.onLine = true;
    ctx.offlineState.reportOnline();

    await vi.waitFor(() => expect(events).toEqual([{ applied: 1, skipped: 1 }]));
    expect(service.getPendingQueue()).toEqual([]);
    expect(ctx.storage.store.get(key)).toBe(JSON.stringify({ tasks: cached.slice(1), capturedOn: null }));
    expect(ctx.taskServiceMock.skipTask).toHaveBeenCalledOnce();

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('queues COMPLETE (with targetUserId) and SKIP offline, overlays active tasks and today history', () => {
    const ctx = setup({ online: false });
    const due1 = new Date('2026-12-19T10:00:00.000Z');
    const due2 = new Date('2026-12-19T11:00:00.000Z');
    const due3 = new Date('2026-12-21T10:00:00.000Z');

    const cachedTasks: Task[] = [
      { id: 10, title: 'Sortir poubelles', dueDate: due1 },
      { id: 20, title: 'Arroser plantes', dueDate: due2 },
      { id: 30, title: 'Laver vitres', dueDate: due3 },
    ];
    ctx.storage.store.set(
      'tasks:dashboard:v1:9:MONTH',
      JSON.stringify(cachedTasks)
    );
    ctx.storage.store.set('tasks:history:today:v1:9', JSON.stringify([]));

    const service = ctx.createService();

    let completeRes: { mode: string } | undefined;
    service
      .completeTask(cachedTasks[0], ctx.partnerUser)
      .subscribe((r) => (completeRes = r));

    let skipRes: { mode: string } | undefined;
    service.skipTask(cachedTasks[1]).subscribe((r) => (skipRes = r));

    expect(completeRes).toEqual({ mode: 'queued' });
    expect(skipRes).toEqual({ mode: 'queued' });
    expect(ctx.taskServiceMock.completeTask).not.toHaveBeenCalled();
    expect(ctx.taskServiceMock.skipTask).not.toHaveBeenCalled();
    expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(2);

    const storedQueue: TaskOfflineQueueItem[] = JSON.parse(
      ctx.storage.store.get('tasks:queue:v1:9') ?? '[]'
    );
    expect(storedQueue).toHaveLength(2);
    expect(storedQueue[0]).toMatchObject({
      type: 'COMPLETE',
      taskId: 10,
      taskTitle: 'Sortir poubelles',
      targetUserId: 2,
      targetUserName: 'Bob',
      expectedDueDate: due1.getTime(),
    });
    expect(storedQueue[0].operationKey).toBeTruthy();
    expect(storedQueue[1]).toMatchObject({
      type: 'SKIP',
      taskId: 20,
      taskTitle: 'Arroser plantes',
      expectedDueDate: due2.getTime(),
    });

    // Dashboard tasks omit both queued COMPLETE and SKIP occurrences
    let dashboardResult: DashboardTasksResult | undefined;
    service
      .getDashboardTasks('MONTH')
      .subscribe((res) => (dashboardResult = res));

    expect(dashboardResult?.fromCache).toBe(true);
    expect(dashboardResult?.stale).toBe(true);
    expect(dashboardResult?.tasks.map((t) => t.id)).toEqual([30]);

    // Today history projects only COMPLETE (not SKIP) with pendingOffline flag
    let historyResult: TodayHistoryResult | undefined;
    service.getTodayHistory().subscribe((res) => (historyResult = res));

    expect(historyResult?.fromCache).toBe(true);
    expect(historyResult?.history).toHaveLength(1);
    expect(historyResult?.history[0]).toMatchObject({
      taskId: 10,
      taskTitle: 'Sortir poubelles',
      completedBy: expect.objectContaining({ id: 2, name: 'Bob' }),
      pendingOffline: true,
    });

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('replays queued actions FIFO on reconnect, counts SKIPPED_ALREADY_COMPLETED, and emits syncEvents$', async () => {
    const ctx = setup({ online: false });
    const service = ctx.createService();

    const syncEvents: TaskSyncEvent[] = [];
    service.syncEvents$.subscribe((ev) => syncEvents.push(ev));

    const t1: Task = {
      id: 101,
      title: 'Tâche 1',
      dueDate: new Date('2026-12-19T09:00:00.000Z'),
    };
    const t2: Task = {
      id: 102,
      title: 'Tâche 2',
      dueDate: new Date('2026-12-19T10:00:00.000Z'),
    };

    service.completeTask(t1, ctx.partnerUser).subscribe();
    service.skipTask(t2).subscribe();
    expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(2);

    ctx.taskServiceMock.completeTask.mockReturnValueOnce(
      of({
        id: 101,
        offlineSyncStatus: 'SKIPPED_ALREADY_COMPLETED',
      } as Task)
    );
    ctx.taskServiceMock.skipTask.mockReturnValueOnce(
      of({
        id: 102,
        offlineSyncStatus: 'APPLIED',
      } as Task)
    );

    ctx.network.onLine = true;
    ctx.offlineState.reportOnline();

    await vi.waitFor(() => {
      expect(syncEvents).toHaveLength(1);
    });

    expect(syncEvents[0]).toEqual({ applied: 1, skipped: 1 });
    expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(0);
    expect(ctx.taskServiceMock.completeTask).toHaveBeenCalledWith(
      101,
      2,
      expect.objectContaining({
        expectedDueDate: new Date('2026-12-19T09:00:00.000Z').getTime(),
        operationKey: expect.any(String),
        queuedAt: expect.any(Number),
      })
    );
    expect(ctx.taskServiceMock.skipTask).toHaveBeenCalledWith(
      102,
      expect.objectContaining({
        expectedDueDate: new Date('2026-12-19T10:00:00.000Z').getTime(),
        operationKey: expect.any(String),
        queuedAt: expect.any(Number),
      })
    );

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('falls back to queue with same operationKey on transient network error and pauses FIFO replay on outage', async () => {
    const ctx = setup({ online: true });
    const service = ctx.createService();

    const t1: Task = {
      id: 201,
      title: 'Nettoyer four',
      dueDate: new Date('2026-12-19T14:00:00.000Z'),
    };
    const t2: Task = {
      id: 202,
      title: 'Passer vadrouille',
      dueDate: new Date('2026-12-19T15:00:00.000Z'),
    };

    ctx.taskServiceMock.completeTask.mockReturnValueOnce(
      throwError(() => ({ name: 'TimeoutError' }))
    );

    let result: { mode: string } | undefined;
    service.completeTask(t1).subscribe((r) => (result = r));

    expect(result).toEqual({ mode: 'queued' });
    expect(ctx.offlineState.isOffline()).toBe(true);
    expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(1);

    const queuedOpKey = (
      JSON.parse(ctx.storage.store.get('tasks:queue:v1:9') ?? '[]') as TaskOfflineQueueItem[]
    )[0].operationKey;

    // Second action queued while already offline
    service.skipTask(t2).subscribe();
    expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(2);

    // Reconnect: first succeeds, second hits 503 transient failure -> stops loop and preserves item 2
    ctx.taskServiceMock.completeTask.mockReturnValueOnce(
      of({ id: 201, offlineSyncStatus: 'APPLIED' } as Task)
    );
    ctx.taskServiceMock.skipTask.mockReturnValueOnce(
      throwError(() => ({ status: 503 }))
    );

    ctx.offlineState.reportOnline();

    await vi.waitFor(() => {
      expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(1);
    });

    expect(ctx.offlineState.isOffline()).toBe(true);
    expect(ctx.taskServiceMock.completeTask).toHaveBeenLastCalledWith(
      201,
      undefined,
      expect.objectContaining({ operationKey: queuedOpKey })
    );

    const remaining: TaskOfflineQueueItem[] = JSON.parse(
      ctx.storage.store.get('tasks:queue:v1:9') ?? '[]'
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0].taskId).toBe(202);

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });

  it('drops 4xx invalid queued items during FIFO replay and handles empty cache transient errors gracefully', async () => {
    const ctx = setup({ online: true });

    ctx.taskServiceMock.getDashboardTasks.mockReturnValueOnce(
      throwError(() => ({ status: 0 }))
    );

    const service = ctx.createService();
    let dashRes: DashboardTasksResult | undefined;
    service.getDashboardTasks('MONTH').subscribe((r) => (dashRes = r));

    expect(dashRes).toEqual({ tasks: [], fromCache: false, stale: true });
    expect(ctx.offlineState.isOffline()).toBe(true);
    expect(ctx.offlineState.staleDomains()['tasks']).toBe(true);

    // Queue an action for a task that was deleted on the server (404)
    service.completeTask({ id: 999, title: 'Supprimée' }).subscribe();
    expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(1);

    ctx.taskServiceMock.completeTask.mockReturnValueOnce(
      throwError(() => ({ status: 404 }))
    );
    ctx.offlineState.reportOnline();

    await vi.waitFor(() => {
      expect(ctx.offlineState.pendingQueueCounts()['tasks']).toBe(0);
    });

    service.ngOnDestroy();
    ctx.offlineState.ngOnDestroy();
  });
});
