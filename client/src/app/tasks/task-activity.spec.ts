import '@angular/compiler';
import { of, throwError } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { TasksComponent } from './tasks.component';
import { Task } from '../model/task';

function setup() {
  const rows: Task[] = [{id: 1, title: 'Filtre du spa'}, {id: 2, title: 'Eau du spa'}, {id: 3, title: 'Cuisine'}];
  const service = { getTaskLibrary: () => of(rows), setActivity: vi.fn() };
  const view = new TasksComponent(service as any, {} as any, {} as any, {} as any, {} as any, {add: vi.fn()} as any);
  view.loadTasks();
  return { view, rows, service };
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
  view.openActivityDialog(view.groupedTasks[0].tasks[0], undefined, true);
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
