import { describe, expect, it } from 'vitest';
import { Frequency, Room, Task } from '../model/task';
import {
  effectiveTaskOwnerId,
  filterDashboardTasks,
  formatTaskRoom,
  isTaskDueToday,
  isTaskOverdue,
  normalizeTaskSearchText,
} from './task-search.utils';

describe('task-search.utils', () => {
  const refNow = new Date(2026, 11, 15, 10, 0, 0);

  const sampleTasks: Task[] = [
    {
      id: 1,
      title: 'Nettoyer le réfrigérateur',
      description: 'Vider les tablettes et désinfecter',
      room: Room.KITCHEN,
      frequency: Frequency.MONTHLY,
      dueDate: new Date(2026, 11, 13, 12, 0, 0),
      assignee: { id: 10, name: 'Félix' } as any,
    },
    {
      id: 2,
      title: 'Passer la balayeuse',
      description: 'Tapis et planchers',
      room: Room.LIVING_ROOM,
      frequency: Frequency.WEEKLY,
      dueDate: new Date(2026, 11, 15, 12, 0, 0),
      assignee: null,
      claimedBy: null,
    },
    {
      id: 3,
      title: 'Laver les draps',
      description: 'Cycle chaud',
      room: Room.BEDROOM,
      frequency: Frequency.BIWEEKLY,
      dueDate: new Date(2026, 11, 19, 12, 0, 0),
      assignee: null,
      claimedBy: { id: 10, name: 'Félix' } as any,
    },
  ];

  it('normalizes accents and whitespace for search', () => {
    expect(normalizeTaskSearchText('  Ménage Cuisine  ')).toBe('menage cuisine');
  });

  it('matches tasks by title, French room name, or assignee ignoring accents', () => {
    expect(filterDashboardTasks(sampleTasks, 'refrigerateur', 'ALL', 10, refNow).map((t) => t.id)).toEqual([1]);
    expect(filterDashboardTasks(sampleTasks, 'cuisine', 'ALL', 10, refNow).map((t) => t.id)).toEqual([1]);
    expect(filterDashboardTasks(sampleTasks, 'salon', 'ALL', 10, refNow).map((t) => t.id)).toEqual([2]);
  });

  it('filters by quick status filters cleanly', () => {
    expect(filterDashboardTasks(sampleTasks, '', 'MINE', 10, refNow).map((t) => t.id)).toEqual([1, 3]);
    expect(filterDashboardTasks(sampleTasks, '', 'AVAILABLE', 10, refNow).map((t) => t.id)).toEqual([2]);
    expect(filterDashboardTasks(sampleTasks, '', 'OVERDUE', 10, refNow).map((t) => t.id)).toEqual([1]);
  });

  it('computes overdue, due-today, and room labels accurately', () => {
    expect(isTaskOverdue(sampleTasks[0].dueDate, refNow)).toBe(true);
    expect(isTaskDueToday(sampleTasks[1].dueDate, refNow)).toBe(true);
    expect(formatTaskRoom(Room.KITCHEN)).toBe('Cuisine');
  });

  it('gives one-time claimedBy precedence over permanent assignee in effective owner', () => {
    const reassignedOnce: Task = {
      id: 4,
      title: 'Sortir le recyclage',
      assignee: { id: 10, name: 'Félix' } as any,
      claimedBy: { id: 20, name: 'Alex' } as any,
    };
    expect(effectiveTaskOwnerId(reassignedOnce)).toBe(20);
    expect(filterDashboardTasks([reassignedOnce], '', 'MINE', 20, refNow).map((t) => t.id)).toEqual([4]);
    expect(filterDashboardTasks([reassignedOnce], '', 'MINE', 10, refNow)).toEqual([]);
  });
});
