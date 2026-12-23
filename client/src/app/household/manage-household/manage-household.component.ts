import {
  Component,
  inject,
  OnInit,
  OnDestroy,
  signal,
  computed,
  ChangeDetectionStrategy,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Observable, Subject } from 'rxjs';
import { takeUntil, finalize } from 'rxjs/operators';

// PrimeNG Modules
import { SharedModule } from '../../shared.module';
import {
  FileUpload,
  FileUploadModule,
  FileSelectEvent,
} from 'primeng/fileupload';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { AvatarModule } from 'primeng/avatar';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { CheckboxChangeEvent } from 'primeng/checkbox';
import { Router, RouterModule } from '@angular/router';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';
import { ButtonModule } from 'primeng/button';
import { SelectModule } from 'primeng/select';
import { ChartModule } from 'primeng/chart';

// App Services & Models
import { HouseholdService } from '../../service/household.service';
import { AuthService } from '../../service/auth.service';
import { VersionControlService } from '../../service/version-control.service';
import {
  GroceryBatchPeriodMode,
  Household,
  HouseholdMember,
  HouseholdStatsDto,
  MealTrendDto,
  TopMealDto,
  MemberTaskStatDto,
  MemberChefStatDto,
} from '../../model/household';
import versionData from '../../../../version.json';

enum HouseholdSettingNames {
  WISH_LIST = 'enableWishList',
  WAYS_TO_CARE = 'enableWaysToCare',
  TO_DO_LIST = 'enableToDoList',
  TRAVEL_CHECKLIST = 'enableTravelChecklist',
  FOOD_INTAKE = 'enableFoodIntakeTracking',
  MEALS = 'enableMeal',
  TASKS = 'enableTasks',
  SHOPPING_LIST = 'enableShoppingList',
}

export type StatPeriod = 'WEEK' | 'MONTH' | 'YEAR';
export type ChefChartMode = 'CUMULATIVE' | 'PERIOD' | 'SHARE';

const CHEF_CHART_PALETTE = [
  { border: '#f97316', fill: 'rgba(249, 115, 22, 0.16)', dot: 'bg-orange-500' },
  { border: '#3b82f6', fill: 'rgba(59, 130, 246, 0.16)', dot: 'bg-blue-500' },
  { border: '#10b981', fill: 'rgba(16, 185, 129, 0.16)', dot: 'bg-emerald-500' },
  { border: '#8b5cf6', fill: 'rgba(139, 92, 246, 0.16)', dot: 'bg-violet-500' },
  { border: '#ec4899', fill: 'rgba(236, 72, 153, 0.16)', dot: 'bg-pink-500' },
];

@Component({
  selector: 'app-manage-household',
  standalone: true,
  imports: [
    CommonModule,
    SharedModule,
    FileUploadModule,
    FormsModule,
    ReactiveFormsModule,
    ToastModule,
    AvatarModule,
    ProgressSpinnerModule,
    RouterModule,
    TagModule,
    TooltipModule,
    ButtonModule,
    SelectModule,
    ChartModule,
  ],
  templateUrl: './manage-household.component.html',
  styleUrls: ['./manage-household.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class ManageHouseholdComponent implements OnInit, OnDestroy {
  private householdService = inject(HouseholdService);
  private messageService = inject(MessageService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private versionControlService = inject(VersionControlService);

  SETTING_NAMES = HouseholdSettingNames;
  currentYear: number = new Date().getFullYear();

  household$: Observable<Household | null>;
  householdSignal = toSignal(this.householdService.household$, {
    initialValue: this.householdService.getCurrentHousehold(),
  });
  uploadingMemberId = signal<number | null>(null);
  selectedFiles: { [memberId: number]: File } = {};
  isUpdatingSettings = signal(false);
  private destroy$ = new Subject<void>();

  // --- Time Period Control (Current Year by default) ---
  selectedPeriod = signal<StatPeriod>('YEAR');

  periodOptions: { label: string; value: StatPeriod; icon: string }[] = [
    { label: 'Cette semaine', value: 'WEEK', icon: 'pi pi-calendar-minus' },
    { label: 'Ce mois-ci', value: 'MONTH', icon: 'pi pi-calendar' },
    { label: 'Cette année', value: 'YEAR', icon: 'pi pi-calendar-plus' },
  ];

  groceryBatchModeOptions: { label: string; value: GroceryBatchPeriodMode }[] = [
    { label: 'Semaine actuelle par défaut', value: 'CURRENT_WEEK' },
    { label: 'Répartition auto (Sem. 1 → Actuelle · Sem. 2 → Prochaine)', value: 'AUTO_SPLIT' },
  ];

  periodTitleLabel = computed(() => {
    switch (this.selectedPeriod()) {
      case 'WEEK':
        return 'cette semaine';
      case 'MONTH':
        return 'ce mois-ci';
      case 'YEAR':
      default:
        return `en ${this.currentYear}`;
    }
  });

  periodBadgeLabel = computed(() => {
    switch (this.selectedPeriod()) {
      case 'WEEK':
        return 'Semaine en cours';
      case 'MONTH':
        return 'Mois en cours';
      case 'YEAR':
      default:
        return `Année ${this.currentYear}`;
    }
  });

  // --- Statistics State ---
  isLoadingStats = signal<boolean>(true);
  tasksDoneThisPeriod = signal<number>(0);
  totalRegisteredTasks = signal<number>(0);
  grocerySpentThisPeriod = signal<number>(0);
  householdFundSavedThisPeriod = signal<number>(0);
  householdFundCurrentBalance = signal<number>(0);
  totalHydroCost = signal<number>(0);
  totalHydroKwh = signal<number>(0);
  totalMealsCount = signal<number>(0);
  topMealsThisPeriod = signal<TopMealDto[]>([]);
  memberTaskStats = signal<MemberTaskStatDto[]>([]);
  memberChefStats = signal<MemberChefStatDto[]>([]);
  topChef = signal<MemberChefStatDto | null>(null);
  mealTrend = signal<MealTrendDto | null>(null);
  chefChartMode = signal<ChefChartMode>('CUMULATIVE');

  readonly chefChartModes: { label: string; value: ChefChartMode; icon: string }[] = [
    { label: 'Progression', value: 'CUMULATIVE', icon: 'pi pi-chart-line' },
    { label: 'Par période', value: 'PERIOD', icon: 'pi pi-chart-bar' },
    { label: 'Tendance %', value: 'SHARE', icon: 'pi pi-percentage' },
  ];

  hasMealTrendData = computed(() => {
    const trend = this.mealTrend();
    if (!trend || !trend.series.length) return false;
    return trend.series.some((s) => s.counts.some((c) => c > 0));
  });

  chefChartType = computed<'line' | 'bar'>(() =>
    this.chefChartMode() === 'PERIOD' ? 'bar' : 'line'
  );

  chefChartLegend = computed(() => {
    const trend = this.mealTrend();
    if (!trend) return [];
    return trend.series.map((s, idx) => ({
      memberId: s.memberId,
      name: s.name,
      total: s.counts.reduce((sum, n) => sum + n, 0),
      color: CHEF_CHART_PALETTE[idx % CHEF_CHART_PALETTE.length],
    }));
  });

  chefChartData = computed(() => {
    const trend = this.mealTrend();
    if (!trend || !trend.labels.length || !trend.series.length) {
      return null;
    }

    const mode = this.chefChartMode();
    const totalsPerBucket = trend.labels.map((_, idx) =>
      trend.series.reduce(
        (sum, s) => sum + (s.cumulativeCounts[idx] ?? 0),
        0
      )
    );

    return {
      labels: trend.labels,
      datasets: trend.series.map((s, idx) => {
        const color = CHEF_CHART_PALETTE[idx % CHEF_CHART_PALETTE.length];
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
          tension: 0.32,
          pointRadius: this.selectedPeriod() === 'MONTH' ? 2 : 4,
          pointHoverRadius: 6,
          borderWidth: 2.5,
        };
      }),
    };
  });

  chefChartOptions = computed(() => {
    const mode = this.chefChartMode();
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
              return ` ${ctx.dataset.label} : ${raw} repas`;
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
            maxTicksLimit: this.selectedPeriod() === 'MONTH' ? 12 : 12,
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

  chefChartSubtitle = computed(() => {
    const period = this.periodTitleLabel();
    switch (this.chefChartMode()) {
      case 'PERIOD':
        return this.selectedPeriod() === 'YEAR'
          ? `Nombre de repas cuisinés chaque mois (${period})`
          : `Nombre de repas cuisinés chaque jour (${period})`;
      case 'SHARE':
        return `Évolution de la part cumulée de chaque membre (${period})`;
      case 'CUMULATIVE':
      default:
        return `Progression cumulée des repas cuisinés (${period})`;
    }
  });

  resolvedChefStats = computed<MemberChefStatDto[]>(() =>
    this.getResolvedChefStats(this.householdSignal()?.members)
  );
  resolvedTaskStats = computed<MemberTaskStatDto[]>(() =>
    this.getResolvedTaskStats(this.householdSignal()?.members)
  );

  appVersion = versionData.version || 'Inconnue';
  serverVersion = signal<string>('Chargement...');

  ngOnInit(): void {
    this.household$ = this.householdService.household$;

    if (!this.householdService.getCurrentHousehold()) {
      this.householdService
        .retrieveHousehold()
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          error: (err) => {
            console.error('Error loading household', err);
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de charger les informations du foyer.',
            });
          },
        });
    }

    this.versionControlService
      .retrieveVersion()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => this.serverVersion.set(res || 'Inconnue'),
        error: () => this.serverVersion.set('Inaccessible'),
      });

    this.loadHouseholdStats();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  onPeriodChange(period: StatPeriod): void {
    if (this.selectedPeriod() === period) return;
    this.selectedPeriod.set(period);
    this.loadHouseholdStats();
  }

  onChefChartModeChange(mode: ChefChartMode): void {
    this.chefChartMode.set(mode);
  }

  loadHouseholdStats(): void {
    this.isLoadingStats.set(true);
    this.householdService
      .getHouseholdStats(this.selectedPeriod(), this.currentYear)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.isLoadingStats.set(false))
      )
      .subscribe({
        next: (stats: HouseholdStatsDto) => {
          this.tasksDoneThisPeriod.set(stats.totalTasksDone || 0);
          this.totalRegisteredTasks.set(stats.totalActiveTasks || 0);
          this.grocerySpentThisPeriod.set(stats.totalGrocerySpent || 0);
          this.householdFundSavedThisPeriod.set(
            stats.totalHouseholdFundSaved || 0
          );
          this.householdFundCurrentBalance.set(stats.householdFundBalance || 0);
          this.totalHydroCost.set(stats.totalHydroCost || 0);
          this.totalHydroKwh.set(stats.totalHydroKwh || 0);
          this.totalMealsCount.set(stats.totalMealsCount || 0);
          this.topMealsThisPeriod.set(stats.topMeals || []);
          this.memberTaskStats.set(stats.memberTaskStats || []);
          this.memberChefStats.set(stats.memberChefStats || []);
          this.topChef.set(stats.topChef || null);
          this.mealTrend.set(stats.mealTrend || null);
        },
        error: (err) => {
          console.error('Error loading household stats:', err);
        },
      });
  }

  // Ensures both household members always show up with 0 if no meals cooked
  getResolvedChefStats(
    members: HouseholdMember[] | undefined
  ): MemberChefStatDto[] {
    if (!members || members.length === 0) return this.memberChefStats();
    const currentStats = this.memberChefStats();
    return members
      .map((m) => {
        const existing = currentStats.find((s) => s.memberId === m.id);
        return {
          memberId: m.id,
          name: m.name,
          imageUrl: m.imageUrl,
          count: existing ? existing.count : 0,
          percentage: existing ? existing.percentage : 0,
        };
      })
      .sort((a, b) => b.count - a.count);
  }

  // Ensures both household members always show up with 0 if no tasks done
  getResolvedTaskStats(
    members: HouseholdMember[] | undefined
  ): MemberTaskStatDto[] {
    if (!members || members.length === 0) return this.memberTaskStats();
    const currentStats = this.memberTaskStats();
    return members
      .map((m) => {
        const existing = currentStats.find((s) => s.memberId === m.id);
        return {
          memberId: m.id,
          name: m.name,
          imageUrl: m.imageUrl,
          count: existing ? existing.count : 0,
          percentage: existing ? existing.percentage : 0,
        };
      })
      .sort((a, b) => b.count - a.count);
  }

  onFileSelect(event: FileSelectEvent, memberId: number): void {
    const files = event.files?.length ? event.files : (event as any).currentFiles;
    if (files && files.length > 0) {
      this.selectedFiles[memberId] = files[0];
    } else {
      delete this.selectedFiles[memberId];
    }
  }

  triggerImageUpload(memberId: number, uploader?: FileUpload): void {
    const fileToUpload = this.selectedFiles[memberId];
    if (!fileToUpload) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Aucun fichier',
        detail: "Veuillez d'abord choisir un fichier.",
        life: 3000,
      });
      return;
    }
    this.uploadingMemberId.set(memberId);

    this.householdService
      .updateMemberImage(memberId, fileToUpload)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => {
          this.uploadingMemberId.set(null);
          delete this.selectedFiles[memberId];
          uploader?.clear();
        })
      )
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Succès',
            detail: 'Image mise à jour.',
            life: 3000,
          });
        },
        error: (err) => {
          console.error(`Error uploading image for member ${memberId}:`, err);
          this.messageService.add({
            severity: 'error',
            summary: 'Échec Upload',
            detail:
              err?.error?.message || "Impossible de mettre à jour l'image.",
            life: 5000,
          });
        },
      });
  }

  trackByMemberId(index: number, member: HouseholdMember): number {
    return member.id;
  }

  toggleWaysToCare(event: CheckboxChangeEvent, household: Household): void {
    const newState = event.checked;
    this.isUpdatingSettings.set(true);
    this.householdService
      .updateHouseholdSettings({ enableWaysToCare: newState })
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.isUpdatingSettings.set(false))
      )
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Succès',
            detail: 'Paramètre "Petites Attentions" mis à jour.',
            life: 3000,
          });
        },
        error: (err) => {
          console.error('Error updating household settings:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message ||
              'Impossible de mettre à jour le paramètre.',
            life: 5000,
          });
        },
      });
  }

  toggleNewSetting(
    event: CheckboxChangeEvent,
    household: Household,
    settingName: HouseholdSettingNames
  ): void {
    const newState = event.checked;
    this.isUpdatingSettings.set(true);
    if (!Object.values(HouseholdSettingNames).includes(settingName)) {
      console.error(`Invalid setting name: ${settingName}`);
      this.isUpdatingSettings.set(false);
      return;
    }
    this.householdService
      .updateHouseholdSettings({ [settingName]: newState })
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.isUpdatingSettings.set(false))
      )
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Succès',
            detail: 'Paramètre mis à jour.',
            life: 3000,
          });
        },
        error: (err) => {
          console.error('Error updating household settings:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message ||
              'Impossible de mettre à jour le paramètre.',
            life: 5000,
          });
        },
      });
  }

  togglToDoList(event: CheckboxChangeEvent, household: Household): void {
    const newState = event.checked;
    this.isUpdatingSettings.set(true);
    this.householdService
      .updateHouseholdSettings({ enableToDoList: newState })
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.isUpdatingSettings.set(false))
      )
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Succès',
            detail: 'Paramètre "Liste activités" mis à jour.',
            life: 3000,
          });
        },
        error: (err) => {
          console.error('Error updating household settings:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message ||
              'Impossible de mettre à jour le paramètre.',
            life: 5000,
          });
        },
      });
  }

  onGroceryBatchModeChange(mode: GroceryBatchPeriodMode): void {
    if (!mode) return;
    this.isUpdatingSettings.set(true);
    this.householdService
      .updateHouseholdSettings({ groceryBatchPeriodMode: mode })
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.isUpdatingSettings.set(false))
      )
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Succès',
            detail: 'Mode de période épicerie mis à jour.',
            life: 3000,
          });
        },
        error: (err) => {
          console.error('Error updating grocery period mode:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail:
              err?.error?.message ||
              'Impossible de mettre à jour ce paramètre.',
            life: 5000,
          });
        },
      });
  }

  confirmDeleteAccount() {
    if (
      confirm(
        'Êtes-vous absolument certain ? Toutes vos données seront définitivement supprimées.'
      )
    ) {
      this.authService.deleteAccount().subscribe({
        next: () => {
          this.authService.logout();
          this.router.navigate(['/login']);
        },
        error: (err) => {
          console.error('Failed to delete account', err);
          alert(
            'Une erreur est survenue lors de la suppression de votre compte.'
          );
        },
      });
    }
  }
}
