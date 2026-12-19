import { DashboardLayout } from './dashboard-layout';
import {
  Component,
  EventEmitter,
  Input,
  Output,
  Inject,
  LOCALE_ID,
  computed,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { TaskService } from '../../../service/task-service.service';
import { SharedModule } from '../../../shared.module';
import { MyTasksComponent } from '../../../tasks/my-tasks/my-tasks.component';
import { WarningTasksDueComponent } from '../../../warning-tasks-due/warning-tasks-due.component';
import { Task, TaskWithCompletedDate } from '../../../model/task';
import { CompletedTasksComponent } from '../../../tasks/completed-tasks/completed-tasks.component';
import { TaskAssignment, TaskAssignmentDto } from '../../../model/task-period';
import { FormsModule } from '@angular/forms';
import { Meal } from '../../../model/meals';
import { MealOfflineService } from '../../../service/meal-offline.service';
import { OfflineStateService } from '../../../service/offline-state.service';
import { Subscription } from 'rxjs';
import { MealCardComponent } from '../../../meal-planning/meal-card/meal-card.component';
import { RecipeDialogComponent } from '../../../meal-planning/recipe-dialog/recipe-dialog.component';
import { DialogService } from 'primeng/dynamicdialog';
import { DatePipe, CommonModule } from '@angular/common';
import { BalloonContainerComponent } from '../../../container/balloon-container/balloon-container.component';
import { HouseholdService } from '../../../service/household.service';
import { FinanceService } from '../../../service/finance.service';
import { RouterModule } from '@angular/router';
import { TravelService, Trip } from '../../../service/services/travel.service';
import { CountdownTimerComponent } from '../../../service/components/travel/countdown-timer/countdown-timer.component';

export function areTwoDatesEqual(date1: Date, date2: Date): boolean {
  return (
    date1.getMonth() === date2.getMonth() && date1.getDate() === date2.getDate()
  );
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    SharedModule,
    MyTasksComponent,
    WarningTasksDueComponent,
    CompletedTasksComponent,
    FormsModule,
    MealCardComponent,
    CommonModule,
    RouterModule,
    CountdownTimerComponent,
  ],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [DatePipe],
})
export class DashboardComponent {
  readonly preferences = new DashboardLayout();
  ngOnDestroy() {
    this.todayMealSub?.unsubscribe();
    this.tripsSub?.unsubscribe();
    this.subscription.unsubscribe();
  }

  expiredTasks: TaskWithCompletedDate[] = [];
  tasks: Task[] = [];
  completedTasks: TaskAssignment[] = [];
  taskAssignments: TaskAssignmentDto[] = [];
  todayDate: Date = new Date();
  todayNormalizedDate: Date = new Date();
  formattedTodayDate: string = '';
  isTodayBirthday: boolean = false;
  hideCompletedTasks: boolean = false;
  collapseCompletedTasks: string = '0';
  todayMeals: Meal[] = [];
  private dialogService = inject(DialogService);
  private mealOfflineService = inject(MealOfflineService);
  readonly offlineState = inject(OfflineStateService);
  subscription: Subscription = new Subscription();
  private todayMealSub?: Subscription;
  private tripsSub?: Subscription;
  private prefetchedHouseholdId: number | null = null;

  // --- Voyages & Compte à rebours ---
  private travelService = inject(TravelService);
  nextUpcomingTrip: Trip | null = null;

  // --- Finances & Transferts ---
  private financeService = inject(FinanceService);
  householdMembers = this.financeService.householdMembers;
  pendingTransfers = this.financeService.pendingTransfers;
  unpaidTransfersCount = computed(
    () => this.financeService.pendingTransfers().filter((t) => t.status !== 'PAID').length
  );
  pendingValidationsForMeCount = computed(
    () => this.financeService.pendingTransfers().filter((t) => t.canValidate).length
  );
  currentUserFirstName: string | null = null;
  currentUserAvatar: string | null = null;
  householdName: string | null = null;

  get timeGreeting(): string {
    const hour = new Date().getHours();
    if (hour < 12) return 'Bonjour';
    if (hour < 18) return 'Bon après-midi';
    return 'Bonsoir';
  }

  currentGroceryBalance = computed(
    () => this.financeService.groceryFund()?.balance || 0
  );
  grocerySpentThisMonth = computed(() => {
    const txs = this.financeService.groceryTransactions();
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    return txs
      .filter((tx) => {
        const txDate = new Date(tx.date);
        return (
          tx.transactionType === 'SPEND' &&
          txDate.getMonth() === currentMonth &&
          txDate.getFullYear() === currentYear
        );
      })
      .reduce((sum, tx) => sum + tx.amount, 0);
  });

  constructor(
    private taskService: TaskService,
    private householdService: HouseholdService,
    private datePipe: DatePipe,
    @Inject(LOCALE_ID) private locale: string
  ) {}

  ngOnInit(): void {
    this.financeService.loadFinanceData();
    this.subscription.add(this.householdService.currentUser$.subscribe((user) => {
      if (user?.name) {
        this.currentUserFirstName = user.name.trim().split(/\s+/)[0];
        this.currentUserAvatar = user.imageUrl || null;
      }
    }));
    this.subscription.add(this.householdService.household$.subscribe((household) => {
      this.householdName = household?.name || null;
      this.preferences.loadLayout(household?.id && household?.currentUser ? 'dashboard:v1:' + household.id + ':' + household.currentUser.id : '');
      if (household?.id && household.id !== this.prefetchedHouseholdId) {
        this.prefetchedHouseholdId = household.id;
        void this.mealOfflineService.prefetchTwoWeeks();
        this.retrieveTodayMeal();
      }
    }));
    this.todayNormalizedDate.setHours(0, 0, 0, 0);
    this.formattedTodayDate =
      this.datePipe.transform(
        this.todayNormalizedDate,
        'EEEE d MMMM',
        this.locale
      ) || '';
    this.formattedTodayDate =
      this.formattedTodayDate.charAt(0).toUpperCase() +
      this.formattedTodayDate.slice(1);

    if (typeof localStorage !== 'undefined') {
      const storedHideCompletedTasks = localStorage.getItem('hideCompletedTasks');
      if (storedHideCompletedTasks !== null) {
        this.hideCompletedTasks = JSON.parse(storedHideCompletedTasks);
      }
      const storedCollapseCompletedTasks = localStorage.getItem(
        'collapseCompletedTasks'
      );
      if (storedCollapseCompletedTasks !== null) {
        this.collapseCompletedTasks = JSON.parse(storedCollapseCompletedTasks)
          ? '0'
          : '1';
      }
    }

    this.retrieveTodayMeal();
    this.retrieveNextUpcomingTrip();

    this.subscription.add(
      this.mealOfflineService.mealsUpdated$.subscribe(() => {
        this.retrieveTodayMeal();
      })
    );

    this.subscription.add(
      this.offlineState.online$.subscribe(() => {
        void this.mealOfflineService.prefetchTwoWeeks();
        this.retrieveTodayMeal();
        this.retrieveNextUpcomingTrip();
        this.financeService.loadFinanceData();
      })
    );

    this.subscription.add(
      this.householdService
        .getHouseholdMembersBirthdays()
        .subscribe((birthdays) => {
          this.isTodayBirthday = birthdays.some((birthday) => {
            if (!birthday) return false;
            const birthdayDate = new Date(birthday);
            return areTwoDatesEqual(birthdayDate, this.todayDate);
          });
        })
    );
  }

  retrieveNextUpcomingTrip(): void {
    this.tripsSub?.unsubscribe();
    this.tripsSub = this.travelService.getTrips().subscribe({
      next: (trips: Trip[]) => {
        if (!trips || trips.length === 0) {
          this.nextUpcomingTrip = null;
          return;
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const futureTrips = trips
          .filter((t: Trip) => {
            if (!t.departureDate) return false;
            const cleanStr =
              typeof t.departureDate === 'string'
                ? t.departureDate.split('T')[0]
                : '';
            const [y, m, d] = cleanStr.split('-').map(Number);
            if (!y || !m || !d) return false;
            const tripDate = new Date(y, m - 1, d);
            tripDate.setHours(0, 0, 0, 0);
            return tripDate.getTime() >= today.getTime();
          })
          .sort(
            (a: Trip, b: Trip) =>
              new Date(a.departureDate).getTime() -
              new Date(b.departureDate).getTime()
          );

        this.nextUpcomingTrip =
          futureTrips.length > 0 ? futureTrips[0] : null;
      },
      error: () => {
        // Keep cached trip state if network fails without cache.
      },
    });
  }

  retrieveTodayMeal(): void {
    this.todayMealSub?.unsubscribe();
    this.todayMealSub = this.mealOfflineService.getMealsForToday().subscribe({
      next: ({ meals }) => {
        this.todayMeals = meals || [];
      },
      error: () => {
        // Preserve already-rendered cached meals on transient errors.
      },
    });
  }

  openRecipeDialog(meal: Meal): void {
    if (!meal?.recipe) return;
    this.dialogService.open(RecipeDialogComponent, {
      dismissableMask: true,
      width: '92vw',
      style: {
        'max-width': '600px',
        'max-height': '85dvh',
        margin: 'auto',
      },
      modal: true,
      showHeader: false,
      contentStyle: {
        'max-height': '85dvh',
        height: '85dvh',
        overflow: 'hidden',
        padding: '0',
        'border-radius': '1.5rem',
      },
      baseZIndex: 10000,
      data: {
        recipe: meal.recipe,
      },
    });
  }

  saveHideStorage(arg0: string, arg1: boolean) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(arg0, arg1.toString());
    }
  }

  onHideCompletedTasks(value: any) {
    this.hideCompletedTasks = value.checked;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        'hideCompletedTasks',
        this.hideCompletedTasks.toString()
      );
    }
    this.taskAssignments = [];
  }

  refreshExpiredTasks(_taskId: number) {
    // Legacy expired/by-date task endpoints were retired; keep binding safe without firing 404s.
  }

  retrieveExpiredTasks() {
    this.expiredTasks = [];
    this.tasks = [];
  }

  retrieveTaskAssignmentsByDate() {
    this.taskAssignments = [];
  }
}
