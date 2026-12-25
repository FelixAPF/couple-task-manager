import { Injectable, OnDestroy, inject } from '@angular/core';
import {
  Observable,
  Subject,
  Subscription,
  catchError,
  firstValueFrom,
  map,
  of,
  startWith,
  switchMap,
  take,
  throwError,
  timeout,
} from 'rxjs';
import { Household, HouseholdMember } from '../model/household';
import { Task } from '../model/task';
import { isTaskActiveOn, latestTaskResume, montrealDate } from '../utils/task-activity';
import { TaskHistoryDto } from '../model/task-history';
import { HouseholdService } from './household.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from './offline-state.service';
import { TaskService, TaskSyncMeta } from './task-service.service';

export type TaskOfflineActionType = 'COMPLETE' | 'SKIP';

export interface TaskOfflineQueueItem {
  type: TaskOfflineActionType;
  taskId: number;
  taskTitle: string;
  targetUserId?: number;
  targetUserName?: string;
  expectedDueDate: number | null;
  queuedAt: number;
  operationKey: string;
}

export interface OptimisticTaskHistoryDto extends TaskHistoryDto {
  pendingOffline?: boolean;
  operationKey?: string;
}

export interface DashboardTasksResult {
  tasks: Task[];
  fromCache: boolean;
  stale: boolean;
}

interface DashboardCache {
  tasks: Task[];
  capturedOn: string | null;
}

export interface TodayHistoryResult {
  history: OptimisticTaskHistoryDto[];
  fromCache: boolean;
}

export interface TaskOfflineActionResult {
  mode: 'online' | 'queued' | 'skipped';
  task?: Task;
}

export interface TaskSyncEvent {
  applied: number;
  skipped: number;
}

const DASHBOARD_PREFIX = 'tasks:dashboard:v1:';
const HISTORY_TODAY_PREFIX = 'tasks:history:today:v1:';
const QUEUE_PREFIX = 'tasks:queue:v1:';

function toDueDateMs(dueDate: Date | string | null | undefined): number | null {
  if (!dueDate) return null;
  const ms = new Date(dueDate).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function isSameLocalDay(
  dateInput: Date | string | number,
  referenceMs: number
): boolean {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return false;
  const ref = new Date(referenceMs);
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

function generateOperationKey(queuedAt: number): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `${queuedAt}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Offline-first task caching, optimistic COMPLETE/SKIP queueing, and FIFO replay.
 * Claim/unclaim remain online-only operations and are never queued here.
 */
@Injectable({
  providedIn: 'root',
})
export class TaskOfflineService implements OnDestroy {
  private readonly taskService = inject(TaskService);
  private readonly householdService = inject(HouseholdService);
  private readonly offlineState = inject(OfflineStateService);

  private readonly sub = new Subscription();
  private readonly syncEventsSubject = new Subject<TaskSyncEvent>();
  readonly syncEvents$ = this.syncEventsSubject.asObservable();

  private currentHouseholdId: number | null = null;
  private currentHousehold: Household | null = null;
  private readonly knownHorizons = new Set<string>();
  private isSyncing = false;

  constructor() {
    this.sub.add(
      this.householdService.household$.subscribe((household) => {
        const id = household?.id ?? null;
        this.currentHousehold = household;
        this.currentHouseholdId = id;
        if (id == null) {
          this.offlineState.setQueueCount('tasks', 0);
          return;
        }
        const queue = this.readQueue(id);
        this.offlineState.setQueueCount('tasks', queue.length);
        if (queue.length > 0 && !this.offlineState.isOffline()) {
          void this.syncPendingActions();
        }
      })
    );

    this.sub.add(
      this.taskService.activityChanges$.subscribe((tasks) => this.updateCachedActivity(tasks))
    );

    this.sub.add(
      this.offlineState.online$.subscribe(() => {
        void this.syncPendingActions();
      })
    );
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
  }

  /** Stale-while-revalidate dashboard tasks with pending offline queue overlaid. */
  getDashboardTasks(horizon: string = 'MONTH'): Observable<DashboardTasksResult> {
    return new Observable<DashboardTasksResult>((subscriber) => {
      const householdId = this.getHouseholdId();
      if (householdId != null) {
        this.knownHorizons.add(horizon);
      }

      const cachedRaw =
        householdId != null ? this.readDashboardCache(householdId, horizon) : null;
      const initialQueue =
        householdId != null ? this.readQueue(householdId) : [];

      if (cachedRaw !== null) {
        subscriber.next({
          tasks: this.overlayTasks(cachedRaw.tasks, initialQueue, cachedRaw.capturedOn),
          fromCache: true,
          stale: this.offlineState.isOffline(),
        });
      }

      if (!this.offlineState.browserOnline()) {
        this.offlineState.markDomainStale('tasks', true);
        if (cachedRaw === null) {
          subscriber.next({ tasks: [], fromCache: false, stale: true });
        }
        subscriber.complete();
        return;
      }

      const httpSub = this.taskService.activityChanges$
        .pipe(
          startWith(null),
          switchMap(() =>
            this.taskService.getDashboardTasks(horizon).pipe(timeout(API_FAST_TIMEOUT_MS))
          ),
          take(1),
        )
        .subscribe({
          next: (fresh) => {
            const activeHouseholdId = this.getHouseholdId() ?? householdId;
            if (activeHouseholdId != null) {
              this.writeDashboardCache(activeHouseholdId, horizon, {
                tasks: fresh,
                capturedOn: montrealDate(),
              });
            }
            this.offlineState.markDomainStale('tasks', false);
            if (this.offlineState.serverUnreachable()) {
              this.offlineState.reportOnline();
            }
            const latestQueue =
              activeHouseholdId != null ? this.readQueue(activeHouseholdId) : [];
            subscriber.next({
              tasks: this.overlayTasks(fresh, latestQueue),
              fromCache: false,
              stale: false,
            });
            subscriber.complete();
          },
          error: (err) => {
            if (isTransientNetworkError(err)) {
              this.offlineState.reportOutage();
              this.offlineState.markDomainStale('tasks', true);
              if (cachedRaw === null) {
                subscriber.next({ tasks: [], fromCache: false, stale: true });
              }
              subscriber.complete();
              return;
            }
            subscriber.error(err);
          },
        });

      return () => httpSub.unsubscribe();
    });
  }

  /** Stale-while-revalidate today's history with optimistic queued completions overlaid. */
  getTodayHistory(): Observable<TodayHistoryResult> {
    return new Observable<TodayHistoryResult>((subscriber) => {
      const householdId = this.getHouseholdId();
      const cachedHistory =
        householdId != null ? this.readTodayHistoryCache(householdId) : null;
      const initialQueue =
        householdId != null ? this.readQueue(householdId) : [];

      if (cachedHistory !== null) {
        subscriber.next({
          history: this.overlayHistory(cachedHistory, initialQueue),
          fromCache: true,
        });
      }

      if (!this.offlineState.browserOnline()) {
        this.offlineState.markDomainStale('tasks', true);
        if (cachedHistory === null) {
          subscriber.next({
            history: this.overlayHistory([], initialQueue),
            fromCache: false,
          });
        }
        subscriber.complete();
        return;
      }

      const httpSub = this.taskService
        .getTodayHistory()
        .pipe(timeout(API_FAST_TIMEOUT_MS))
        .subscribe({
          next: (fresh) => {
            const activeHouseholdId = this.getHouseholdId() ?? householdId;
            if (activeHouseholdId != null) {
              this.writeTodayHistoryCache(activeHouseholdId, fresh);
            }
            const latestQueue =
              activeHouseholdId != null ? this.readQueue(activeHouseholdId) : [];
            subscriber.next({
              history: this.overlayHistory(fresh, latestQueue),
              fromCache: false,
            });
            subscriber.complete();
          },
          error: (err) => {
            if (isTransientNetworkError(err)) {
              this.offlineState.reportOutage();
              this.offlineState.markDomainStale('tasks', true);
              if (cachedHistory === null) {
                subscriber.next({
                  history: this.overlayHistory([], initialQueue),
                  fromCache: false,
                });
              }
              subscriber.complete();
              return;
            }
            subscriber.error(err);
          },
        });

      return () => httpSub.unsubscribe();
    });
  }

  /** Completes a task online or queues an idempotent COMPLETE action on offline/transient failure. */
  completeTask(
    task: Task,
    targetMember?: HouseholdMember | null
  ): Observable<TaskOfflineActionResult> {
    if (!task.id) {
      return throwError(() => new Error('Task id is required'));
    }

    const expectedDueDate = toDueDateMs(task.dueDate);
    const queuedAt = Date.now();
    const operationKey = generateOperationKey(queuedAt);
    const queueItem: TaskOfflineQueueItem = {
      type: 'COMPLETE',
      taskId: task.id,
      taskTitle: task.title || 'Tâche',
      ...(targetMember?.id != null ? { targetUserId: targetMember.id } : {}),
      ...(targetMember?.name ? { targetUserName: targetMember.name } : {}),
      expectedDueDate,
      queuedAt,
      operationKey,
    };

    if (this.offlineState.isOffline()) {
      this.enqueueAction(queueItem);
      return of({ mode: 'queued' });
    }

    return this.taskService
      .completeTask(task.id, targetMember?.id, {
        operationKey,
        expectedDueDate,
        queuedAt,
      })
      .pipe(
        timeout(API_FAST_TIMEOUT_MS),
        map((res): TaskOfflineActionResult => {
          if (res?.offlineSyncStatus === 'SKIPPED_ALREADY_COMPLETED') {
            this.removeTaskFromCachedDashboards(task.id!, expectedDueDate);
            return { mode: 'skipped', task: res };
          }
          this.updateCachedDashboardsOnOnlineMutation(
            task.id!,
            expectedDueDate,
            res
          );
          return { mode: 'online', task: res };
        }),
        catchError((err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            this.enqueueAction(queueItem);
            return of<TaskOfflineActionResult>({ mode: 'queued' });
          }
          return throwError(() => err);
        })
      );
  }

  /** Skips a task online or queues an idempotent SKIP action on offline/transient failure. */
  skipTask(task: Task): Observable<TaskOfflineActionResult> {
    if (!task.id) {
      return throwError(() => new Error('Task id is required'));
    }

    const expectedDueDate = toDueDateMs(task.dueDate);
    const queuedAt = Date.now();
    const operationKey = generateOperationKey(queuedAt);
    const queueItem: TaskOfflineQueueItem = {
      type: 'SKIP',
      taskId: task.id,
      taskTitle: task.title || 'Tâche',
      expectedDueDate,
      queuedAt,
      operationKey,
    };

    if (this.offlineState.isOffline()) {
      this.enqueueAction(queueItem);
      return of({ mode: 'queued' });
    }

    return this.taskService
      .skipTask(task.id, { operationKey, expectedDueDate, queuedAt })
      .pipe(
        timeout(API_FAST_TIMEOUT_MS),
        map((res): TaskOfflineActionResult => {
          if (res?.offlineSyncStatus === 'SKIPPED_ALREADY_COMPLETED') {
            this.removeTaskFromCachedDashboards(task.id!, expectedDueDate);
            return { mode: 'skipped', task: res };
          }
          this.updateCachedDashboardsOnOnlineMutation(
            task.id!,
            expectedDueDate,
            res
          );
          return { mode: 'online', task: res };
        }),
        catchError((err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            this.enqueueAction(queueItem);
            return of<TaskOfflineActionResult>({ mode: 'queued' });
          }
          return throwError(() => err);
        })
      );
  }

  /** Replays queued COMPLETE/SKIP actions FIFO when online. */
  async syncPendingActions(): Promise<TaskSyncEvent> {
    if (this.isSyncing || this.offlineState.isOffline()) {
      return { applied: 0, skipped: 0 };
    }

    const householdId = this.getHouseholdId();
    if (householdId == null) {
      return { applied: 0, skipped: 0 };
    }

    const initialQueue = this.readQueue(householdId);
    if (initialQueue.length === 0) {
      this.offlineState.setQueueCount('tasks', 0);
      return { applied: 0, skipped: 0 };
    }

    this.isSyncing = true;
    this.offlineState.setDomainSyncing('tasks', true);
    let applied = 0;
    let skipped = 0;

    try {
      while (this.getHouseholdId() === householdId) {
        const currentQueue = this.readQueue(householdId);
        const item = currentQueue[0];
        if (!item) break;

        const syncMeta: TaskSyncMeta = {
          operationKey: item.operationKey,
          expectedDueDate: item.expectedDueDate,
          queuedAt: item.queuedAt,
        };

        try {
          const request$ =
            item.type === 'COMPLETE'
              ? this.taskService.completeTask(
                  item.taskId,
                  item.targetUserId,
                  syncMeta
                )
              : this.taskService.skipTask(item.taskId, syncMeta);

          const res = await firstValueFrom(
            request$.pipe(timeout(API_FAST_TIMEOUT_MS))
          );
          if (this.getHouseholdId() !== householdId) break;

          if (res?.offlineSyncStatus === 'SKIPPED_ALREADY_COMPLETED') {
            skipped++;
          } else {
            applied++;
          }
          this.removeQueueItem(householdId, item.operationKey);
        } catch (err) {
          if (this.getHouseholdId() !== householdId) break;

          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            break;
          }

          const status = (err as { status?: number } | null)?.status;
          if (typeof status === 'number' && status >= 400 && status < 500) {
            // Drop invalid actions so subsequent queued work can sync.
            if (status === 409) {
              this.removeTaskFromCachedDashboards(item.taskId, item.expectedDueDate);
              skipped++;
            }
            this.removeQueueItem(householdId, item.operationKey);
            continue;
          }

          break;
        }
      }
    } finally {
      this.isSyncing = false;
      this.offlineState.setDomainSyncing('tasks', false);
      const activeId = this.getHouseholdId();
      this.offlineState.setQueueCount(
        'tasks',
        activeId != null ? this.readQueue(activeId).length : 0
      );
      if (applied > 0 || skipped > 0) {
        this.offlineState.markSyncedNow();
        this.syncEventsSubject.next({ applied, skipped });
      }
    }

    return { applied, skipped };
  }

  getPendingQueue(): TaskOfflineQueueItem[] {
    const householdId = this.getHouseholdId();
    return householdId != null ? this.readQueue(householdId) : [];
  }

  private getHouseholdId(): number | null {
    return (
      this.householdService.getCurrentHousehold()?.id ??
      this.currentHouseholdId ??
      null
    );
  }

  private getActiveHousehold(): Household | null {
    return (
      this.householdService.getCurrentHousehold() ?? this.currentHousehold ?? null
    );
  }

  private enqueueAction(item: TaskOfflineQueueItem): void {
    const householdId = this.getHouseholdId();
    if (householdId == null) return;
    const queue = this.readQueue(householdId);
    queue.push(item);
    this.writeQueue(householdId, queue);
    this.offlineState.setQueueCount('tasks', queue.length);
  }

  private removeQueueItem(householdId: number, operationKey: string): void {
    const queue = this.readQueue(householdId);
    const nextQueue = queue.filter((q) => q.operationKey !== operationKey);
    this.writeQueue(householdId, nextQueue);
    this.offlineState.setQueueCount('tasks', nextQueue.length);
  }

  private overlayTasks(
    rawTasks: Task[],
    queue: TaskOfflineQueueItem[],
    capturedOn: string | null = null
  ): Task[] {
    const today = montrealDate();
    return rawTasks.filter((task) => {
      if (!isTaskActiveOn(task, today)) return false;
      const taskDueMs = toDueDateMs(task.dueDate);
      const resume = latestTaskResume(task, today);
      // The server recalculates overdue tasks at resumption. Wait for a current due date.
      if (resume && capturedOn && capturedOn < resume &&
          (taskDueMs === null || montrealDate(new Date(taskDueMs)) < resume)) {
        return false;
      }
      if (task.id == null) return true;
      const matched = queue.some(
        (q) =>
          q.taskId === task.id &&
          (q.expectedDueDate === null || taskDueMs === q.expectedDueDate)
      );
      return !matched;
    });
  }

  private overlayHistory(
    rawHistory: TaskHistoryDto[],
    queue: TaskOfflineQueueItem[]
  ): OptimisticTaskHistoryDto[] {
    const nowMs = Date.now();
    const household = this.getActiveHousehold();
    const queuedCompletions = queue.filter(
      (q) => q.type === 'COMPLETE' && isSameLocalDay(q.queuedAt, nowMs)
    );

    if (queuedCompletions.length === 0) {
      return [...rawHistory];
    }

    const projected: OptimisticTaskHistoryDto[] = [];
    queuedCompletions.forEach((q, idx) => {
      const alreadyPresent = rawHistory.some(
        (entry) =>
          entry.taskId === q.taskId &&
          entry.completedDate != null &&
          new Date(entry.completedDate).getTime() >= q.queuedAt - 1000
      );
      if (alreadyPresent) return;

      const completedBy = this.resolveCompletedBy(q, household);
      projected.push({
        id: -(idx + 1),
        taskId: q.taskId,
        taskTitle: q.taskTitle,
        completedDate: new Date(q.queuedAt),
        completedBy,
        isThanked: false,
        pendingOffline: true,
        operationKey: q.operationKey,
      });
    });

    return [...projected.reverse(), ...rawHistory];
  }

  private resolveCompletedBy(
    item: TaskOfflineQueueItem,
    household: Household | null
  ): HouseholdMember {
    if (item.targetUserId != null) {
      const matched = household?.members?.find(
        (m) => m.id === item.targetUserId
      );
      if (matched) return matched;
      return {
        id: item.targetUserId,
        name: item.targetUserName ?? 'Membre',
      } as HouseholdMember;
    }

    if (household?.currentUser) {
      return household.currentUser;
    }

    return {
      id: 0,
      name: 'Vous',
    } as HouseholdMember;
  }

  private updateCachedActivity(tasks: Task[]): void {
    const householdId = this.getHouseholdId();
    if (householdId == null) return;

    const byId = new Map(tasks.map((task) => [task.id, task]));
    const today = montrealDate();
    for (const horizon of this.getCachedHorizons(householdId)) {
      const cached = this.readDashboardCache(householdId, horizon);
      if (cached === null) continue;
      const updated = cached.tasks.flatMap((task) => {
        const changed = byId.get(task.id);
        if (!changed) return [task];
        // Let a fresh dashboard response decide horizon membership for a changed due date.
        const dueDateUnchanged = toDueDateMs(changed.dueDate) === toDueDateMs(task.dueDate);
        return isTaskActiveOn(changed, today) && dueDateUnchanged ? [changed] : [];
      });
      this.writeDashboardCache(householdId, horizon, { ...cached, tasks: updated });
    }
  }

  private removeTaskFromCachedDashboards(
    taskId: number,
    expectedDueDate: number | null
  ): void {
    const householdId = this.getHouseholdId();
    if (householdId == null) return;

    for (const horizon of this.getCachedHorizons(householdId)) {
      const cached = this.readDashboardCache(householdId, horizon);
      if (!cached) continue;
      const updated = cached.tasks.filter(
        (t) =>
          !(
            t.id === taskId &&
            (expectedDueDate === null ||
              toDueDateMs(t.dueDate) === expectedDueDate)
          )
      );
      this.writeDashboardCache(householdId, horizon, { ...cached, tasks: updated });
    }
  }

  private updateCachedDashboardsOnOnlineMutation(
    taskId: number,
    expectedDueDate: number | null,
    updatedTask?: Task
  ): void {
    const householdId = this.getHouseholdId();
    if (householdId == null) return;

    const newDueMs = toDueDateMs(updatedTask?.dueDate);
    // Remove old occurrence immediately so SWR cache reflects completion/skip before fresh GET resolves.
    if (!updatedTask || newDueMs !== expectedDueDate) {
      this.removeTaskFromCachedDashboards(taskId, expectedDueDate);
    }
  }

  private getCachedHorizons(householdId: number): string[] {
    const horizons = new Set<string>(this.knownHorizons);
    if (typeof localStorage !== 'undefined') {
      const prefix = `${DASHBOARD_PREFIX}${householdId}:`;
      try {
        if (typeof localStorage.length === 'number') {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith(prefix)) {
              horizons.add(key.slice(prefix.length));
            }
          }
        }
      } catch {
        // Ignore storage enumeration failures.
      }
    }
    return [...horizons];
  }

  private readDashboardCache(
    householdId: number,
    horizon: string
  ): DashboardCache | null {
    const parsed = this.readJson<DashboardCache | Task[]>(
      `${DASHBOARD_PREFIX}${householdId}:${horizon}`
    );
    if (Array.isArray(parsed)) return { tasks: parsed, capturedOn: null };
    return Array.isArray(parsed?.tasks) ? parsed : null;
  }

  private writeDashboardCache(
    householdId: number,
    horizon: string,
    cache: DashboardCache
  ): void {
    this.knownHorizons.add(horizon);
    this.writeJson(`${DASHBOARD_PREFIX}${householdId}:${horizon}`, cache);
  }

  private readTodayHistoryCache(householdId: number): TaskHistoryDto[] | null {
    const parsed = this.readJson<TaskHistoryDto[]>(
      `${HISTORY_TODAY_PREFIX}${householdId}`
    );
    if (!Array.isArray(parsed)) return null;
    const nowMs = Date.now();
    return parsed.filter((item) =>
      item?.completedDate ? isSameLocalDay(item.completedDate, nowMs) : true
    );
  }

  private writeTodayHistoryCache(
    householdId: number,
    history: TaskHistoryDto[]
  ): void {
    this.writeJson(`${HISTORY_TODAY_PREFIX}${householdId}`, history);
  }

  private readQueue(householdId: number): TaskOfflineQueueItem[] {
    const parsed = this.readJson<TaskOfflineQueueItem[]>(
      `${QUEUE_PREFIX}${householdId}`
    );
    return Array.isArray(parsed) ? parsed : [];
  }

  private writeQueue(
    householdId: number,
    queue: TaskOfflineQueueItem[]
  ): void {
    this.writeJson(`${QUEUE_PREFIX}${householdId}`, queue);
  }

  private readJson<T>(key: string): T | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private writeJson(key: string, value: unknown): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore quota / security errors in private or test environments.
    }
  }
}
