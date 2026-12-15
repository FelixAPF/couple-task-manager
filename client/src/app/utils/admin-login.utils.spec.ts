import { describe, expect, it } from 'vitest';
import { AdminUserDto } from '../service/admin.service';
import {
  canConfirmUserDeletion,
  computeLoginMetrics,
  formatLastLoginRelative,
  getLastLoginSeverity,
  sortAdminUsers,
} from './admin-login.utils';

function makeUser(id: number, name: string, lastLoginAt: string | null): AdminUserDto {
  return {
    id,
    name,
    email: `${name.toLowerCase()}@example.com`,
    role: 'USER',
    householdId: 1,
    householdName: 'Foyer',
    rewardPoints: 0,
    activeSessionsCount: 1,
    pushDevicesCount: 1,
    lastLoginAt,
  };
}

describe('admin-login.utils', () => {
  const now = Date.parse('2026-12-15T15:00:00Z');

  it('formats relative last login labels across time ranges', () => {
    expect(formatLastLoginRelative(null, now)).toBe('Jamais enregistrée');
    expect(formatLastLoginRelative('2026-12-15T14:59:40Z', now)).toBe("À l'instant");
    expect(formatLastLoginRelative('2026-12-15T14:45:00Z', now)).toBe('Il y a 15 min');
    expect(formatLastLoginRelative('2026-12-15T11:00:00Z', now)).toBe('Il y a 4 h');
    expect(formatLastLoginRelative('2026-12-12T15:00:00Z', now)).toBe('Il y a 3 j');
  });

  it('assigns Tag severity by login recency', () => {
    expect(getLastLoginSeverity('2026-12-15T12:00:00Z', now)).toBe('success');
    expect(getLastLoginSeverity('2026-12-11T15:00:00Z', now)).toBe('info');
    expect(getLastLoginSeverity('2026-12-01T15:00:00Z', now)).toBe('warn');
    expect(getLastLoginSeverity(null, now)).toBe('secondary');
  });

  it('sorts users by recent or oldest login and computes activity metrics', () => {
    const alice = makeUser(1, 'Alice', '2026-12-15T14:00:00Z');
    const bob = makeUser(2, 'Bob', '2026-12-10T10:00:00Z');
    const carol = makeUser(3, 'Carol', null);
    const dave = makeUser(4, 'Dave', '2026-11-01T09:00:00Z');

    const recentSorted = sortAdminUsers([bob, carol, dave, alice], 'RECENT_LOGIN');
    expect(recentSorted.map((u) => u.name)).toEqual(['Alice', 'Bob', 'Dave', 'Carol']);

    const oldestSorted = sortAdminUsers([bob, carol, dave, alice], 'OLDEST_LOGIN');
    expect(oldestSorted.map((u) => u.name)).toEqual(['Carol', 'Dave', 'Bob', 'Alice']);

    const metrics = computeLoginMetrics([alice, bob, carol, dave], now);
    expect(metrics.activeLast24h).toBe(1);
    expect(metrics.activeLast7d).toBe(2);
    expect(metrics.neverLoggedIn).toBe(1);
    expect(metrics.recentUsers.map((u) => u.name)).toEqual(['Alice', 'Bob', 'Dave']);
  });

  it('validates explicit email confirmation and blocks self or admin deletion', () => {
    const target = makeUser(5, 'TestBot', null);
    target.email = 'TestAccount@example.com';

    expect(canConfirmUserDeletion(target, 'testaccount@example.com', 'admin@example.com')).toBe(true);
    expect(canConfirmUserDeletion(target, 'wrong@example.com', 'admin@example.com')).toBe(false);
    expect(canConfirmUserDeletion(target, '', 'admin@example.com')).toBe(false);
    expect(canConfirmUserDeletion(target, 'TestAccount@example.com', 'testaccount@example.com')).toBe(false);

    target.role = 'ADMIN';
    expect(canConfirmUserDeletion(target, 'TestAccount@example.com', 'admin@example.com')).toBe(false);
    expect(canConfirmUserDeletion(null, 'anything', 'admin@example.com')).toBe(false);
  });
});
