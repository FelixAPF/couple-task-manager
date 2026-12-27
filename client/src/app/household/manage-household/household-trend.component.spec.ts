import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { HouseholdTrendComponent } from './household-trend.component';
import type { HouseholdTrendDto } from '../../model/household';

const sample: HouseholdTrendDto = {
  labels: ['Lun', 'Mar', 'Mer'],
  series: [
    { memberId: 10, name: 'Alice', counts: [0, 1, 1], cumulativeCounts: [0, 1, 2] },
    { memberId: 20, name: 'Bob', counts: [0, 0, 1], cumulativeCounts: [0, 0, 1] },
  ],
};

function chart(kind: 'meal' | 'task', trend: HouseholdTrendDto | null = sample) {
  const component = runInInjectionContext(Injector.create({ providers: [] }), () => new HouseholdTrendComponent());
  Object.assign(component, {
    kind: signal(kind), trend: signal(trend), selectedPeriod: signal('WEEK'), periodTitleLabel: signal('cette semaine'),
  });
  return component;
}

describe('Household trends', () => {
  it('switches task views independently and skips percentages before the first completion', () => {
    const task = chart('task');
    const meal = chart('meal');
    expect(task.trendChartData()?.datasets[0].data).toEqual([0, 1, 2]);
    expect(task.trendChartLegend().map(member => member.total)).toEqual([2, 1]);
    task.mode.set('PERIOD');
    expect(task.trendChartData()?.datasets[0].data).toEqual([0, 1, 1]);
    expect(task.trendChartSubtitle()).toContain('tâches accomplies chaque jour');
    expect(task.trendChartOptions().plugins.tooltip.callbacks.label({ dataset: { label: 'Alice' }, raw: 1 })).toContain('1 tâche');
    task.mode.set('SHARE');
    expect(task.trendChartData()?.datasets.map(d => d.data)).toEqual([[null, 100, 67], [null, 0, 33]]);
    expect(meal.mode()).toBe('CUMULATIVE');
    expect(meal.trendChartSubtitle()).toContain('repas');
  });

  it('handles missing server data and periods without completions', () => {
    expect(chart('task', null).hasTrendData()).toBe(false);
    expect(chart('task', { labels: ['Lun'], series: [
      { memberId: 10, name: 'Alice', counts: [0], cumulativeCounts: [0] },
    ] }).hasTrendData()).toBe(false);
  });
});
