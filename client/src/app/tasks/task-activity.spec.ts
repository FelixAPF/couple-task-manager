import '@angular/compiler';
import { NEVER, Subject, of, throwError } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { TasksComponent } from './tasks.component';
import { TaskService } from '../service/task-service.service';
import { Task } from '../model/task';

function setup() {
  const rows: Task[] = [{id: 1, title: 'Filtre du spa'}, {id: 2, title: 'Eau du spa'}, {id: 3, title: 'Cuisine'}];
  rows.forEach(task => task.activityMode = 'ENABLED');
  const service = { getTaskLibrary: vi.fn(() => of(rows)), setActivity: vi.fn() };
  const online$ = new Subject<void>();
  const view = new TasksComponent({ online$ } as any, service as any, { household$: of(null) } as any, { getGroups: () => of([]) } as any, {} as any, {} as any, {add: vi.fn()} as any);
  view.loadTasks();
  return { view, rows, service, online$ };
}

it('defaults to active, pauses a group for winter and filters the library without losing tasks', () => {
  const { view, rows, service } = setup();
  view.activityFilter = 'ACTIVE';
  view.filterTasks();
  expect(view.filteredCount).toBe(3);
  view.openActivityDialog(undefined, {name: 'Spa', tasks: rows.slice(0, 2)});
  view.activityMode = 'ANNUAL';
  service.setActivity.mockReturnValue(of(rows.slice(0, 2).map(t => ({...t, active: false, activityMode: 'ANNUAL'}))));
  view.saveActivity();
  expect(service.setActivity).toHaveBeenCalledWith([1, 2], 'ANNUAL', '2001-11-01', '2001-05-01');
  expect(view.filteredCount).toBe(1);
  view.activityFilter = 'PAUSED';
  view.taskSearchTerm = 'filtre';
  view.filterTasks();
  expect(view.filteredCount).toBe(1);
  view.openActivityDialog(view.inactiveGroups[0].tasks[0], undefined, true);
  service.setActivity.mockReturnValue(of([rows[0]]));
  view.saveActivity();
  expect(service.setActivity).toHaveBeenLastCalledWith([1], 'ENABLED', null, null);
  expect(view.filteredCount).toBe(0);
  expect(view.allTasks.length).toBe(3);
});

it('keeps the dialog open and the current state intact after invalid dates or a failed save', () => {
  const { view, rows, service } = setup();
  view.openActivityDialog(rows[0]);
  view.activityMode = 'ANNUAL';
  view.annualResume = { ...view.annualStart };
  view.saveActivity();
  expect(service.setActivity).not.toHaveBeenCalled();
  expect(view.activityError).toBeTruthy();
  view.activityMode = 'DISABLED';
  service.setActivity.mockReturnValue(throwError(() => new Error('Offline')));
  view.saveActivity();
  expect(service.setActivity).toHaveBeenCalledWith([1], 'DISABLED', null, null);
  expect(view.savingActivity).toBe(false);
  expect(view.showActivityDialog).toBe(true);
  expect(view.activityError).toBeTruthy();
  expect(view.activityLabel(rows[0])).toBe('Active');
});

it('uses the original list endpoint with an optional flag only for management', () => {
  const get = vi.fn(() => of([]));
  const api = new TaskService({get} as any, {} as any);
  api.getTaskLibrary();
  api.retrieveTasks();
  expect(get.mock.calls).toEqual([
    [api.baseUrl, {params: {includePaused: 'true'}}],
    [api.baseUrl],
  ]);
});

it('keeps older servers usable and enables the pause controls after refresh', () => {
  const { view, service, rows } = setup();
  view.activityFilter = 'PAUSED';
  service.getTaskLibrary.mockReturnValueOnce(of([{id: 1, title: 'Spa'}]));
  view.loadTasks();
  expect(view.filteredCount).toBe(1);
  expect(view.supportsActivity).toBe(false);
  view.openActivityDialog(view.allTasks[0]);
  expect(view.showActivityDialog).toBe(false);
  view.loadTasks();
  expect(view.supportsActivity).toBe(true);
  expect(view.filteredCount).toBe(rows.length);
});

it('keeps the last list on timeout and clears the error on retry', () => {
  const { view, service, rows } = setup();
  vi.useFakeTimers();
  try {
    service.getTaskLibrary.mockReturnValueOnce(NEVER);
    view.loadTasks();
    expect(view.loadingTasks).toBe(true);
    vi.advanceTimersByTime(10001);
    expect(view.loadingTasks).toBe(false);
    expect(view.libraryError).toBe(true);
    expect(view.allTasks).toEqual(rows);
    service.getTaskLibrary.mockReturnValueOnce(of([]));
    view.loadTasks();
    expect(view.libraryError).toBe(false);
    expect(view.filteredCount).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('separates inactive tasks from active rooms and respects search and filters', () => {
  const {view, rows} = setup();
  Object.assign(rows[0], {active: false, activityMode: 'DISABLED'});
  Object.assign(rows[1], {active: false, activityMode: 'ANNUAL'});
  view.filterTasks();
  expect(view.inactiveGroups[0].tasks).toEqual(rows.slice(0, 2));
  expect(view.groupedTasks[0].tasks).toEqual([rows[2]]);
  view.taskSearchTerm = 'filtre';
  view.filterTasks();
  expect(view.inactiveCount).toBe(1);
  expect(view.groupedTasks).toEqual([]);
  view.activityFilter = 'ACTIVE';
  view.filterTasks();
  expect(view.inactiveCount).toBe(0);
});

it('refetches a failed task library once on recovery and stops listening after leaving', () => {
  const { view, service, online$ } = setup();
  service.getTaskLibrary.mockClear().mockReturnValueOnce(throwError(() => ({ status: 0 })));
  view.ngOnInit();
  expect(view.libraryError).toBe(true);
  online$.next();
  expect(view.libraryError).toBe(false);
  expect(view.allTasks.length).toBe(3);
  view.ngOnDestroy();
  online$.next();
  expect(service.getTaskLibrary).toHaveBeenCalledTimes(2);
});
