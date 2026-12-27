import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { NgClass } from '@angular/common';
import { ChartModule } from 'primeng/chart';
import type { HouseholdTrendDto, StatPeriod } from '../../model/household';

export type ChartMode = 'CUMULATIVE' | 'PERIOD' | 'SHARE';

const CHART_PALETTE = [
  { border: '#f97316', fill: 'rgba(249, 115, 22, 0.16)', dot: 'bg-orange-500' },
  { border: '#3b82f6', fill: 'rgba(59, 130, 246, 0.16)', dot: 'bg-blue-500' },
  { border: '#10b981', fill: 'rgba(16, 185, 129, 0.16)', dot: 'bg-emerald-500' },
  { border: '#8b5cf6', fill: 'rgba(139, 92, 246, 0.16)', dot: 'bg-violet-500' },
  { border: '#ec4899', fill: 'rgba(236, 72, 153, 0.16)', dot: 'bg-pink-500' },
];

@Component({
  selector: 'app-household-trend',
  imports: [ChartModule, NgClass],
  templateUrl: './household-trend.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class HouseholdTrendComponent {
  readonly kind = input.required<'meal' | 'task'>();
  readonly trend = input.required<HouseholdTrendDto | null>();
  readonly selectedPeriod = input.required<StatPeriod>();
  readonly periodTitleLabel = input.required<string>();
  readonly total = input.required<number>();
  readonly isTask = computed(() => this.kind() === 'task');
  readonly mode = model<ChartMode>('CUMULATIVE');

  readonly modes: { label: string; value: ChartMode; icon: string }[] = [
    { label: 'Progression', value: 'CUMULATIVE', icon: 'pi pi-chart-line' },
    { label: 'Par période', value: 'PERIOD', icon: 'pi pi-chart-bar' },
    { label: 'Tendance %', value: 'SHARE', icon: 'pi pi-percentage' },
  ];

  hasTrendData = computed(() => {
    const trend = this.trend();
    if (!trend || !trend.series.length) return false;
    return trend.series.some((s) => s.counts.some((c) => c > 0));
  });

  trendChartLegend = computed(() => {
    const trend = this.trend();
    if (!trend) return [];
    return trend.series.map((s, idx) => ({
      memberId: s.memberId,
      name: s.name,
      total: s.counts.reduce((sum, n) => sum + n, 0),
      color: CHART_PALETTE[idx % CHART_PALETTE.length],
    }));
  });

  trendChartData = computed(() => {
    const trend = this.trend();
    if (!trend || !trend.labels.length || !trend.series.length) {
      return null;
    }

    const mode = this.mode();
    const totalsPerBucket = trend.labels.map((_, idx) =>
      trend.series.reduce(
        (sum, s) => sum + (s.cumulativeCounts[idx] ?? 0),
        0
      )
    );

    return {
      labels: trend.labels,
      datasets: trend.series.map((s, idx) => {
        const color = CHART_PALETTE[idx % CHART_PALETTE.length];
        if (mode === 'PERIOD') {
          return {
            label: s.name,
            data: s.counts,
            backgroundColor: color.border,
            borderRadius: 6,
            maxBarThickness: 28,
          };
        }
        if (mode === 'SHARE') {
          return {
            label: s.name,
            data: s.cumulativeCounts.map((cum, i) => {
              const bucketTotal = totalsPerBucket[i];
              return bucketTotal > 0
                ? Math.round((cum / bucketTotal) * 100)
                : null;
            }),
            borderColor: color.border,
            backgroundColor: color.fill,
            fill: false,
            tension: 0.35,
            pointRadius: this.selectedPeriod() === 'MONTH' ? 2 : 4,
            pointHoverRadius: 6,
            borderWidth: 2.5,
            spanGaps: true,
          };
        }
        // CUMULATIVE
        return {
          label: s.name,
          data: s.cumulativeCounts,
          borderColor: color.border,
          backgroundColor: color.fill,
          fill: true,
          cubicInterpolationMode: 'monotone',
          pointRadius: this.selectedPeriod() === 'MONTH' ? 2 : 4,
          pointHoverRadius: 6,
          borderWidth: 2.5,
        };
      }),
    };
  });

  trendChartOptions = computed(() => {
    const mode = this.mode();
    const isDark =
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('dark') ||
        document.documentElement.classList.contains('my-app-dark'));
    const textColor = isDark ? '#cbd5e1' : '#475569';
    const gridColor = isDark
      ? 'rgba(148, 163, 184, 0.14)'
      : 'rgba(148, 163, 184, 0.22)';

    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index' as const,
        intersect: false,
      },
      plugins: {
        legend: {
          display: false,
        },
        tooltip: {
          backgroundColor: isDark ? '#0f172a' : '#1e293b',
          titleColor: '#f8fafc',
          bodyColor: '#e2e8f0',
          padding: 12,
          cornerRadius: 12,
          callbacks: {
            label: (ctx: any) => {
              const raw = ctx.raw;
              if (raw === null || raw === undefined) return;
              if (mode === 'SHARE') {
                return ` ${ctx.dataset.label} : ${raw}%`;
              }
              return ` ${ctx.dataset.label} : ${raw} ${this.isTask() ? (raw > 1 ? 'tâches' : 'tâche') : 'repas'}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: {
            color: textColor,
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: this.selectedPeriod() === 'WEEK' ? 7 : 10,
            font: { size: 11, weight: 600 },
          },
          grid: {
            display: false,
          },
        },
        y: {
          beginAtZero: true,
          suggestedMax: mode === 'SHARE' ? 100 : undefined,
          max: mode === 'SHARE' ? 100 : undefined,
          ticks: {
            color: textColor,
            precision: 0,
            font: { size: 11 },
            callback: (val: any) => (mode === 'SHARE' ? `${val}%` : val),
          },
          grid: {
            color: gridColor,
          },
        },
      },
    };
  });

  trendChartSubtitle = computed(() => {
    const period = this.periodTitleLabel();
    const activity = this.isTask() ? 'tâches accomplies' : 'repas cuisinés';
    switch (this.mode()) {
      case 'PERIOD':
        return this.selectedPeriod() === 'YEAR'
          ? `Nombre de ${activity} chaque mois (${period})`
          : `Nombre de ${activity} chaque jour (${period})`;
      case 'SHARE':
        return `Évolution de la part cumulée de chaque membre (${period})`;
      case 'CUMULATIVE':
      default:
        return `Progression cumulée des ${activity} (${period})`;
    }
  });
}
