import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../service/auth.service';
import { HouseholdService } from '../../service/household.service';
import { OfflineStateService } from '../../service/offline-state.service';
import { VersionControlService } from '../../service/version-control.service';
import { ManageHouseholdComponent } from './manage-household.component';
import type { HouseholdStatsDto, StatPeriod } from '../../model/household';

function setup(firstYear = 2024) {
  let current = 2026;
  const household = { id: 7, members: [] };
  const getHouseholdStats = vi.fn((_period: StatPeriod, year?: number) => of({
    currentYear: current, earliestYear: firstYear, year: year ?? current,
    totalTasksDone: (year ?? current) - 2020,
  } as HouseholdStatsDto));
  const injector = Injector.create({ providers: [
    { provide: HouseholdService, useValue: {
      household$: of(household), getCurrentHousehold: () => household, getHouseholdStats,
    } },
    { provide: VersionControlService, useValue: { retrieveVersion: () => of('3.75') } },
    { provide: OfflineStateService, useValue: { online$: NEVER } },
    ...[Router, AuthService, MessageService].map(provide => ({ provide, useValue: {} })),
  ] });
  const view = runInInjectionContext(injector, () => new ManageHouseholdComponent());
  view.ngOnInit();
  return { view, getHouseholdStats, nextYear: () => { current++; } };
}

describe('Household year selector', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T04:59:30Z')); // Dec 31 in Montréal
  });
  afterEach(() => vi.useRealTimers());

  it('navigates all years and cannot request past either limit', () => {
    const { view, getHouseholdStats } = setup();
    expect(view.selectedYear()).toBe(2026);
    view.changeYear(1);
    view.changeYear(-1);
    expect(view.periodTitleLabel()).toBe('en 2025');
    view.changeYear(-1);
    view.changeYear(-1);
    expect(view.selectedYear()).toBe(2024);
    expect(view.tasksDoneThisPeriod()).toBe(4);
    expect(getHouseholdStats.mock.calls).toEqual([['YEAR', undefined], ['YEAR', 2025], ['YEAR', 2024]]);
    view.changeYear(1);
    view.changeYear(1);
    expect(view.periodBadgeLabel()).toBe('Année 2026');
    view.ngOnDestroy();
  });

  it('keeps week and month current while remembering a historical year', () => {
    const { view, getHouseholdStats } = setup();
    view.changeYear(-1);
    view.onPeriodChange('MONTH');
    view.changeYear(-1);
    expect(getHouseholdStats).toHaveBeenLastCalledWith('MONTH', undefined);
    view.onPeriodChange('WEEK');
    expect(getHouseholdStats).toHaveBeenLastCalledWith('WEEK', undefined);
    view.onPeriodChange('YEAR');
    expect(getHouseholdStats).toHaveBeenLastCalledWith('YEAR', 2025);
    view.ngOnDestroy();
  });

  it('unlocks the new year on an open page and preserves an older selection', () => {
    const latest = setup(2026);
    latest.view.changeYear(-1);
    expect(latest.view.selectedYear()).toBe(2026);
    const past = setup();
    past.view.changeYear(-1);
    latest.nextYear();
    past.nextYear();
    vi.advanceTimersByTime(60000);
    expect(latest.view.selectedYear()).toBe(2027);
    expect(past.view.currentYear()).toBe(2027);
    expect(past.view.selectedYear()).toBe(2025);
    latest.view.ngOnDestroy();
    past.view.ngOnDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a superseded response and allows retrying a failed year', () => {
    const { view, getHouseholdStats } = setup();
    const delayed = new Subject<HouseholdStatsDto>();
    getHouseholdStats.mockReturnValueOnce(delayed);
    view.changeYear(-1);
    view.changeYear(-1);
    delayed.next({ year: 2025, totalTasksDone: 99 } as HouseholdStatsDto);
    expect(view.tasksDoneThisPeriod()).toBe(4);
    getHouseholdStats.mockReturnValueOnce(throwError(() => new Error('Offline')));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    view.changeYear(1);
    log.mockRestore();
    expect(view.statsError()).toBe(true);
    view.loadHouseholdStats();
    expect(view.statsError()).toBe(false);
    expect(view.tasksDoneThisPeriod()).toBe(5);
    view.ngOnDestroy();
  });
});
