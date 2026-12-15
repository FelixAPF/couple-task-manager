import { afterEach, expect, it, vi } from 'vitest';
import { DashboardLayout } from './dashboard-layout';

afterEach(() => vi.unstubAllGlobals());

it('restores order and visibility independently for each household member and resets defaults', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const prefs = new DashboardLayout();
  const original = prefs.visible();
  prefs.loadLayout('one');
  prefs.customize(1, -1);
  prefs.customize(4, 0);
  expect(prefs.showTransfers()).toBe(false);
  const again = new DashboardLayout();
  again.loadLayout('one');
  expect(again.visible()).toEqual(prefs.visible());
  expect(again.visible()[0].id).toBe('trip');
  again.loadLayout('two');
  expect(again.visible()).toEqual(original);
  again.loadLayout('one');
  again.customize(-1, 0);
  expect(again.visible()).toEqual(original);
});
