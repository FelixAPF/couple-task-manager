import { Frequency, Room, Task } from '../model/task';

export type TaskQuickFilter = 'ALL' | 'MINE' | 'AVAILABLE' | 'OVERDUE';

const ROOM_LABELS: Record<string, string> = {
  [Room.LIVING_ROOM]: 'Salon',
  [Room.KITCHEN]: 'Cuisine',
  [Room.BATHROOM]: 'Salle de bain',
  [Room.BEDROOM]: 'Chambre',
  [Room.OFFICE]: 'Bureau',
  [Room.HALLWAY]: 'Couloir',
  [Room.BALCONY]: 'Balcon',
  [Room.OUTSIDE]: 'Extérieur',
  [Room.EVERYWHERE]: 'Partout',
  [Room.OTHER]: 'Autre',
};

const FREQUENCY_LABELS: Record<string, string> = {
  [Frequency.DAILY]: 'Quotidien',
  [Frequency.BIWEEKLY]: 'Aux 2 sem.',
  [Frequency.WEEKLY]: 'Hebdo',
  [Frequency.MONTHLY]: 'Mensuel',
  [Frequency.QUARTERLY]: 'Trimestriel',
  [Frequency.BIYEARLY]: 'Semestriel',
  [Frequency.YEARLY]: 'Annuel',
};

export function normalizeTaskSearchText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function formatTaskRoom(room: Room | string | null | undefined): string {
  if (!room) return '';
  return ROOM_LABELS[room] || room;
}

export function formatTaskFrequency(freq: Frequency | string | null | undefined): string {
  if (!freq) return '';
  return FREQUENCY_LABELS[freq] || freq;
}

export function isTaskOverdue(dueDate: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const todayAtMidnight = new Date(now);
  todayAtMidnight.setHours(0, 0, 0, 0);
  return new Date(dueDate) < todayAtMidnight;
}

export function isTaskDueToday(dueDate: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const d = new Date(dueDate);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function filterDashboardTasks(
  tasks: Task[],
  query: string,
  quickFilter: TaskQuickFilter,
  currentUserId: number | null | undefined,
  now: Date = new Date()
): Task[] {
  const normalizedQuery = normalizeTaskSearchText(query);
  const terms = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  return (tasks || []).filter((task) => {
    if (quickFilter === 'MINE') {
      const assignedToMe = task.assignee?.id != null && task.assignee.id === currentUserId;
      const claimedByMe = !task.assignee && task.claimedBy?.id != null && task.claimedBy.id === currentUserId;
      if (!assignedToMe && !claimedByMe) return false;
    } else if (quickFilter === 'AVAILABLE') {
      if (task.assignee || task.claimedBy) return false;
    } else if (quickFilter === 'OVERDUE') {
      if (!isTaskOverdue(task.dueDate, now)) return false;
    }

    if (terms.length === 0) {
      return true;
    }

    const haystack = normalizeTaskSearchText(
      [
        task.title,
        task.description,
        formatTaskRoom(task.room),
        task.room,
        formatTaskFrequency(task.frequency),
        task.assignee?.name,
        task.claimedBy?.name,
        task.procedure?.name,
      ]
        .filter(Boolean)
        .join(' ')
    );

    return terms.every((term) => haystack.includes(term));
  });
}
