import { AdminUserDto } from '../service/admin.service';

export type UserSortOrder = 'RECENT_LOGIN' | 'OLDEST_LOGIN' | 'NAME' | 'DEFAULT';

export interface AdminLoginMetrics {
  activeLast24h: number;
  activeLast7d: number;
  neverLoggedIn: number;
  recentUsers: AdminUserDto[];
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function parseLoginTimestamp(iso?: string | null): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatLastLoginRelative(iso?: string | null, now = Date.now()): string {
  const ts = parseLoginTimestamp(iso);
  if (ts === null) {
    return 'Jamais enregistrée';
  }

  const diffMs = Math.max(0, now - ts);
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "À l'instant";
  if (diffMin < 60) return `Il y a ${diffMin} min`;

  const diffHours = Math.floor(diffMs / HOUR_MS);
  if (diffHours < 24) return `Il y a ${diffHours} h`;

  const diffDays = Math.floor(diffMs / DAY_MS);
  if (diffDays < 30) return `Il y a ${diffDays} j`;

  const diffMonths = Math.floor(diffDays / 30);
  return `Il y a ${diffMonths} mois`;
}

export function getLastLoginSeverity(
  iso?: string | null,
  now = Date.now()
): 'success' | 'info' | 'warn' | 'secondary' {
  const ts = parseLoginTimestamp(iso);
  if (ts === null) return 'secondary';

  const diffMs = Math.max(0, now - ts);
  if (diffMs <= DAY_MS) return 'success';
  if (diffMs <= 7 * DAY_MS) return 'info';
  return 'warn';
}

export function sortAdminUsers(users: AdminUserDto[], order: UserSortOrder): AdminUserDto[] {
  const copy = [...users];
  if (order === 'DEFAULT') {
    return copy;
  }
  if (order === 'NAME') {
    return copy.sort((a, b) =>
      (a.name || a.email || '').localeCompare(b.name || b.email || '', 'fr', {
        sensitivity: 'base',
      })
    );
  }
  if (order === 'RECENT_LOGIN') {
    return copy.sort((a, b) => {
      const tsA = parseLoginTimestamp(a.lastLoginAt);
      const tsB = parseLoginTimestamp(b.lastLoginAt);
      if (tsA === null && tsB === null) return a.id - b.id;
      if (tsA === null) return 1;
      if (tsB === null) return -1;
      return tsB - tsA;
    });
  }
  // OLDEST_LOGIN: never logged in or oldest first
  return copy.sort((a, b) => {
    const tsA = parseLoginTimestamp(a.lastLoginAt);
    const tsB = parseLoginTimestamp(b.lastLoginAt);
    if (tsA === null && tsB === null) return a.id - b.id;
    if (tsA === null) return -1;
    if (tsB === null) return 1;
    return tsA - tsB;
  });
}

export function computeLoginMetrics(users: AdminUserDto[], now = Date.now()): AdminLoginMetrics {
  let activeLast24h = 0;
  let activeLast7d = 0;
  let neverLoggedIn = 0;

  for (const user of users) {
    const ts = parseLoginTimestamp(user.lastLoginAt);
    if (ts === null) {
      neverLoggedIn++;
      continue;
    }
    const age = Math.max(0, now - ts);
    if (age <= DAY_MS) activeLast24h++;
    if (age <= 7 * DAY_MS) activeLast7d++;
  }

  const recentUsers = sortAdminUsers(
    users.filter((u) => parseLoginTimestamp(u.lastLoginAt) !== null),
    'RECENT_LOGIN'
  ).slice(0, 5);

  return { activeLast24h, activeLast7d, neverLoggedIn, recentUsers };
}

export function canConfirmUserDeletion(
  user: AdminUserDto | null | undefined,
  confirmationInput: string,
  currentUserEmail: string
): boolean {
  if (!user || !user.email) return false;
  if (user.role === 'ADMIN') return false;
  if (user.email.trim().toLowerCase() === (currentUserEmail || '').trim().toLowerCase()) {
    return false;
  }
  return confirmationInput.trim().toLowerCase() === user.email.trim().toLowerCase();
}
