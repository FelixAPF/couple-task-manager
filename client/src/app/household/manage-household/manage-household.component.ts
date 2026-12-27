import { montrealDate } from '../../utils/task-activity';
import { OfflineStateService } from '../../service/offline-state.service';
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
import { interval, Observable, Subject, Subscription } from 'rxjs';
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
import { ChartMode, HouseholdTrendComponent } from './household-trend.component';

// App Services & Models
import { HouseholdService } from '../../service/household.service';
import { AuthService } from '../../service/auth.service';
import { VersionControlService } from '../../service/version-control.service';
import {
  GroceryBatchPeriodMode,
  Household,
  HouseholdMember,
  HouseholdStatsDto,
  HouseholdTrendDto,
  StatPeriod,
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
    HouseholdTrendComponent,
  ],
  templateUrl: './manage-household.component.html',
  styleUrls: ['./manage-household.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class ManageHouseholdComponent implements OnInit, OnDestroy {
  private householdService = inject(HouseholdService);
  private offlineState = inject(OfflineStateService);
  private messageService = inject(MessageService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private versionControlService = inject(VersionControlService);

  SETTING_NAMES = HouseholdSettingNames;
  readonly currentYear = signal(Number(montrealDate().slice(0, 4)));
  readonly earliestYear = signal(this.currentYear());
  readonly selectedYear = signal(this.currentYear());
  readonly statsError = signal(false);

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
    { label: 'Année', value: 'YEAR', icon: 'pi pi-calendar-plus' },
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
        return `en ${this.selectedYear()}`;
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
        return `Année ${this.selectedYear()}`;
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
  mealTrend = signal<HouseholdTrendDto | null>(null);
  taskTrend = signal<HouseholdTrendDto | null>(null);
  mealChartMode = signal<ChartMode>('CUMULATIVE');
  taskChartMode = signal<ChartMode>('CUMULATIVE');
  private statsRequest?: Subscription;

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

    // A tab can stay open across New Year. Recheck the server range once,
    // keeping an explicitly selected historical year in view.
    let calendarYear = montrealDate().slice(0, 4);
    interval(60_000).pipe(takeUntil(this.destroy$)).subscribe(() => {
      const next = montrealDate().slice(0, 4);
      if (next === calendarYear) return;
      calendarYear = next;
      this.loadHouseholdStats();
    });

    this.offlineState.online$.pipe(takeUntil(this.destroy$)).subscribe(() => this.loadHouseholdStats());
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

  changeYear(direction: -1 | 1): void {
    const year = this.selectedYear() + direction;
    if (this.selectedPeriod() !== 'YEAR' || year < this.earliestYear() || year > this.currentYear()) return;
    this.selectedYear.set(year);
    this.loadHouseholdStats();
  }

  loadHouseholdStats(): void {
    this.statsRequest?.unsubscribe();
    this.statsError.set(false);
    this.isLoadingStats.set(true);
    const period = this.selectedPeriod();
    const historical = this.selectedYear() < this.currentYear();
    const year = period === 'YEAR' && historical ? this.selectedYear() : undefined;
    this.statsRequest = this.householdService
      .getHouseholdStats(period, year)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.isLoadingStats.set(false))
      )
      .subscribe({
        next: (stats: HouseholdStatsDto) => {
          const current = stats.currentYear ?? stats.year;
          const earliest = stats.earliestYear ?? current;
          this.currentYear.set(current);
          this.earliestYear.set(earliest);
          this.selectedYear.set(period === 'YEAR' ? stats.year
            : historical ? Math.max(earliest, this.selectedYear()) : current);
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
          this.taskTrend.set(stats.taskTrend ?? null);
        },
        error: (err) => {
          this.statsError.set(true);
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
