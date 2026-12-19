import {
  Component,
  inject,
  LOCALE_ID,
  Inject,
  OnInit,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HouseholdMember } from '../model/household';
import { SharedModule } from '../shared.module';
import {
  WeekDayContext,
  WeekNavigationControlComponent,
  WeekRangeEvent,
} from '../shared/week-navigation-control/week-navigation-control.component';
import { HouseholdService } from '../service/household.service';
import { FoodIntakeService } from '../service/food-intake.service';
import { ChartModule } from 'primeng/chart';
import { TooltipModule } from 'primeng/tooltip';
import { DialogModule } from 'primeng/dialog';
import { ButtonModule } from 'primeng/button';
import { RippleModule } from 'primeng/ripple';
import { finalize } from 'rxjs/operators';

export enum FoodIntakeMealType {
  BREAKFAST = 'breakfast',
  LUNCH = 'lunch',
  DINNER = 'dinner',
  SNACK = 'snack',
}

export interface FoodIntakeUnit {
  id?: number;
  date: string;
  assigneeId: number;
  description: string;
  mealType: FoodIntakeMealType;
  porteinPortion: number;
  vegetablePortion: number;
  carbohydratePortion: number;
  fatPortion: number;
  imageUrl?: string | null;
}

export interface FoodIntakeUnitGoal {
  id?: number;
  assigneeId: number;
  date?: string; // resolved date on reads; ignored by the server on writes (always applies from today)
  proteinTarget: number | null;
  vegetableTarget: number | null;
  carbohydrateTarget: number | null;
  fatTarget: number | null;
}

export type MacroKey = 'protein' | 'vegetable' | 'carbohydrate' | 'fat';
export type MealPortionField =
  | 'porteinPortion'
  | 'vegetablePortion'
  | 'carbohydratePortion'
  | 'fatPortion';
export type GoalTargetField =
  | 'proteinTarget'
  | 'vegetableTarget'
  | 'carbohydrateTarget'
  | 'fatTarget';

export interface MacroConfig {
  key: MacroKey;
  mealField: MealPortionField;
  goalField: GoalTargetField;
  label: string;
  shortLabel: string;
  icon: string;
  colorHex: string;
  barClass: string;
  softBgClass: string;
  badgeClass: string;
  textClass: string;
  borderClass: string;
  dialogBgClass: string;
}

export interface MealTypeConfig {
  type: FoodIntakeMealType;
  label: string;
  icon: string;
  tileClass: string;
  iconWrapClass: string;
  chipClass: string;
  order: number;
}

@Component({
  selector: 'app-food-intake-tracking-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ChartModule,
    SharedModule,
    WeekNavigationControlComponent,
    TooltipModule,
    DialogModule,
    ButtonModule,
    RippleModule,
  ],
  templateUrl: './food-intake-tracking-dashboard.component.html',
  styleUrl: './food-intake-tracking-dashboard.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [DatePipe],
})
export class FoodIntakeTrackingDashboardComponent implements OnInit {
  public FoodIntakeMealType = FoodIntakeMealType;

  readonly macros: MacroConfig[] = [
    {
      key: 'protein',
      mealField: 'porteinPortion',
      goalField: 'proteinTarget',
      label: 'Protéines',
      shortLabel: 'P',
      icon: 'fa-solid fa-drumstick-bite',
      colorHex: '#f43f5e',
      barClass: 'bg-rose-500',
      softBgClass: 'bg-rose-50 dark:bg-rose-950/35',
      badgeClass:
        'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200/70 dark:border-rose-800/50',
      textClass: 'text-rose-600 dark:text-rose-400',
      borderClass: 'border-rose-100 dark:border-rose-900/40',
      dialogBgClass:
        'bg-rose-50/80 dark:bg-rose-950/25 border-rose-100 dark:border-rose-900/40',
    },
    {
      key: 'vegetable',
      mealField: 'vegetablePortion',
      goalField: 'vegetableTarget',
      label: 'Légumes',
      shortLabel: 'L',
      icon: 'fa-solid fa-carrot',
      colorHex: '#10b981',
      barClass: 'bg-emerald-500',
      softBgClass: 'bg-emerald-50 dark:bg-emerald-950/35',
      badgeClass:
        'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-800/50',
      textClass: 'text-emerald-600 dark:text-emerald-400',
      borderClass: 'border-emerald-100 dark:border-emerald-900/40',
      dialogBgClass:
        'bg-emerald-50/80 dark:bg-emerald-950/25 border-emerald-100 dark:border-emerald-900/40',
    },
    {
      key: 'carbohydrate',
      mealField: 'carbohydratePortion',
      goalField: 'carbohydrateTarget',
      label: 'Glucides',
      shortLabel: 'G',
      icon: 'fa-solid fa-wheat-awn',
      colorHex: '#f59e0b',
      barClass: 'bg-amber-500',
      softBgClass: 'bg-amber-50 dark:bg-amber-950/35',
      badgeClass:
        'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-800/50',
      textClass: 'text-amber-600 dark:text-amber-400',
      borderClass: 'border-amber-100 dark:border-amber-900/40',
      dialogBgClass:
        'bg-amber-50/80 dark:bg-amber-950/25 border-amber-100 dark:border-amber-900/40',
    },
    {
      key: 'fat',
      mealField: 'fatPortion',
      goalField: 'fatTarget',
      label: 'Lipides',
      shortLabel: 'Lip',
      icon: 'fa-solid fa-droplet',
      colorHex: '#3b82f6',
      barClass: 'bg-blue-500',
      softBgClass: 'bg-blue-50 dark:bg-blue-950/35',
      badgeClass:
        'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200/70 dark:border-blue-800/50',
      textClass: 'text-blue-600 dark:text-blue-400',
      borderClass: 'border-blue-100 dark:border-blue-900/40',
      dialogBgClass:
        'bg-blue-50/80 dark:bg-blue-950/25 border-blue-100 dark:border-blue-900/40',
    },
  ];

  readonly mealTypes: MealTypeConfig[] = [
    {
      type: FoodIntakeMealType.BREAKFAST,
      label: 'Déjeuner',
      icon: 'pi pi-sun',
      tileClass:
        'bg-orange-50/90 dark:bg-orange-950/30 text-orange-700 dark:text-orange-300 border-orange-200/70 dark:border-orange-800/40 hover:bg-orange-100/90 dark:hover:bg-orange-900/40',
      iconWrapClass:
        'bg-white dark:bg-orange-900/50 text-orange-500 dark:text-orange-300',
      chipClass:
        'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300',
      order: 0,
    },
    {
      type: FoodIntakeMealType.LUNCH,
      label: 'Dîner',
      icon: 'pi pi-clock',
      tileClass:
        'bg-emerald-50/90 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-800/40 hover:bg-emerald-100/90 dark:hover:bg-emerald-900/40',
      iconWrapClass:
        'bg-white dark:bg-emerald-900/50 text-emerald-500 dark:text-emerald-300',
      chipClass:
        'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
      order: 1,
    },
    {
      type: FoodIntakeMealType.DINNER,
      label: 'Souper',
      icon: 'pi pi-moon',
      tileClass:
        'bg-indigo-50/90 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 border-indigo-200/70 dark:border-indigo-800/40 hover:bg-indigo-100/90 dark:hover:bg-indigo-900/40',
      iconWrapClass:
        'bg-white dark:bg-indigo-900/50 text-indigo-500 dark:text-indigo-300',
      chipClass:
        'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300',
      order: 2,
    },
    {
      type: FoodIntakeMealType.SNACK,
      label: 'Collation',
      icon: 'pi pi-apple',
      tileClass:
        'bg-pink-50/90 dark:bg-pink-950/30 text-pink-700 dark:text-pink-300 border-pink-200/70 dark:border-pink-800/40 hover:bg-pink-100/90 dark:hover:bg-pink-900/40',
      iconWrapClass:
        'bg-white dark:bg-pink-900/50 text-pink-500 dark:text-pink-300',
      chipClass:
        'bg-pink-100 dark:bg-pink-950/60 text-pink-700 dark:text-pink-300',
      order: 3,
    },
  ];

  private householdService: HouseholdService = inject(HouseholdService);
  private foodIntakeService: FoodIntakeService = inject(FoodIntakeService);

  initialSelectedDay: Date | null = null;
  selectedDay: WeekDayContext | null = null;
  weekDays: WeekDayContext[] = [];
  formatedTodayDate: string = '';
  householdMembers: HouseholdMember[] = [];
  householdMembersBirthdays: Date[] = [];
  selectedMember: HouseholdMember | null = null;
  options: any;
  currentStartDate: Date | null = null;
  currentEndDate: Date | null = null;

  intakeData: FoodIntakeUnit[] = [];
  chartData: any;

  // Goals: keyed by ISO date string for the currently viewed week + selected member
  goalsData: Record<string, FoodIntakeUnitGoal> = {};

  // Loading / saving flags
  isLoadingMeals = false;
  isSavingMeal = false;
  isSavingGoal = false;

  // Add/Edit Meal Dialog State
  displayMealDialog: boolean = false;
  isEditMode: boolean = false;
  editingMeal: Partial<FoodIntakeUnit> = {};

  // Add/Edit Goal Dialog State
  displayGoalDialog: boolean = false;
  editingGoal: Partial<FoodIntakeUnitGoal> = {};

  // Photo Viewer State
  displayImageViewer: boolean = false;
  viewerImageUrl: string = '';

  constructor(
    private datePipe: DatePipe,
    @Inject(LOCALE_ID) private locale: string
  ) {}

  get filteredIntakeData() {
    if (!this.selectedMember || !this.selectedMember.id) return [];
    return this.intakeData.filter(
      (m) => m.assigneeId === this.selectedMember!.id
    );
  }

  get proteinCount() {
    return this.round1(
      this.filteredIntakeData.reduce(
        (prev, current) => prev + (current.porteinPortion || 0),
        0
      )
    );
  }
  get vegetableCount() {
    return this.round1(
      this.filteredIntakeData.reduce(
        (prev, current) => prev + (current.vegetablePortion || 0),
        0
      )
    );
  }
  get carbohydrateCount() {
    return this.round1(
      this.filteredIntakeData.reduce(
        (prev, current) => prev + (current.carbohydratePortion || 0),
        0
      )
    );
  }
  get fatCount() {
    return this.round1(
      this.filteredIntakeData.reduce(
        (prev, current) => prev + (current.fatPortion || 0),
        0
      )
    );
  }

  get weeklyTotalPortions(): number {
    return this.round1(
      this.proteinCount +
        this.vegetableCount +
        this.carbohydrateCount +
        this.fatCount
    );
  }

  get weeklyLoggedDaysCount(): number {
    const dates = new Set(this.filteredIntakeData.map((m) => m.date));
    return dates.size;
  }

  /** Goal that applies to the currently selected day, for the selected member. */
  get selectedDayGoal(): FoodIntakeUnitGoal | null {
    const iso = this.selectedDay?.isoDate;
    if (!iso) return null;
    return this.goalsData[iso] ?? null;
  }

  get selectedDayMeals(): FoodIntakeUnit[] {
    if (!this.selectedDay?.isoDate) return [];
    return this.getMealsForDay(this.selectedDay.isoDate);
  }

  get selectedDayTotals(): Record<MacroKey, number> {
    return this.getDailyTotals(this.selectedDayMeals);
  }

  get selectedDayTotalPortions(): number {
    const t = this.selectedDayTotals;
    return this.round1(t.protein + t.vegetable + t.carbohydrate + t.fat);
  }

  get editingMealTotalPortions(): number {
    return this.round1(
      (this.editingMeal.porteinPortion || 0) +
        (this.editingMeal.vegetablePortion || 0) +
        (this.editingMeal.carbohydratePortion || 0) +
        (this.editingMeal.fatPortion || 0)
    );
  }

  get editingGoalTotalPortions(): number {
    return this.round1(
      (this.editingGoal.proteinTarget || 0) +
        (this.editingGoal.vegetableTarget || 0) +
        (this.editingGoal.carbohydrateTarget || 0) +
        (this.editingGoal.fatTarget || 0)
    );
  }

  ngOnInit(): void {
    if (this.initialSelectedDay) {
      this.selectedDay = {
        id: -1,
        date: this.initialSelectedDay,
        formattedDate:
          this.datePipe.transform(
            this.initialSelectedDay,
            'EEEE d MMMM',
            this.locale
          ) || '',
        isoDate:
          this.datePipe.transform(this.initialSelectedDay, 'yyyy-MM-dd') || '',
        isBirthday: false,
        isToday: false,
      };
    }

    this.formatedTodayDate =
      this.datePipe.transform(new Date(), 'EEEE d MMMM', this.locale) || '';

    this.householdService.retrieveHousehold().subscribe((household) => {
      if (household?.members && household.members.length > 0) {
        this.householdMembers = household.members;
        this.selectedMember = household.currentUser ?? household.members[0];

        this.householdMembersBirthdays = household.members
          .map((member: HouseholdMember) => {
            if (!member.birthDay) return null;
            try {
              const birthday = new Date(member.birthDay);
              if (isNaN(birthday.getTime())) return null;
              birthday.setFullYear(new Date().getFullYear());
              birthday.setHours(0, 0, 0, 0);
              return birthday;
            } catch {
              return null;
            }
          })
          .filter((date): date is Date => date !== null);

        this.updateChartData();

        if (this.currentStartDate && this.currentEndDate) {
          const startStr = this.datePipe.transform(
            this.currentStartDate,
            'yyyy-MM-dd'
          )!;
          const endStr = this.datePipe.transform(
            this.currentEndDate,
            'yyyy-MM-dd'
          )!;
          this.loadGoals(startStr, endStr);
        }
      } else {
        this.householdMembersBirthdays = [];
      }
    });
  }

  loadMeals(): void {
    if (!this.currentStartDate || !this.currentEndDate) return;

    const startStr = this.datePipe.transform(
      this.currentStartDate,
      'yyyy-MM-dd'
    )!;
    const endStr = this.datePipe.transform(this.currentEndDate, 'yyyy-MM-dd')!;

    this.isLoadingMeals = true;
    this.foodIntakeService
      .getIntakeUnits(startStr, endStr)
      .pipe(finalize(() => (this.isLoadingMeals = false)))
      .subscribe({
        next: (data: FoodIntakeUnit[]) => {
          this.intakeData = data || [];
          this.updateChartData();
        },
        error: (err: unknown) =>
          console.error('Failed to load intake data', err),
      });

    this.loadGoals(startStr, endStr);
  }

  loadGoals(startStr: string, endStr: string): void {
    if (!this.selectedMember?.id) return;

    this.foodIntakeService
      .getGoals(this.selectedMember.id, startStr, endStr)
      .subscribe({
        next: (data: Record<string, FoodIntakeUnitGoal>) =>
          (this.goalsData = data || {}),
        error: (err: unknown) => console.error('Failed to load goals', err),
      });
  }

  updateChartData(): void {
    const isDark =
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('dark') ||
        document.documentElement.classList.contains('my-app-dark'));
    const surfaceBg = isDark ? '#1e293b' : '#ffffff';
    const textColor =
      (typeof document !== 'undefined' &&
        getComputedStyle(document.documentElement)
          .getPropertyValue('--p-text-color')
          .trim()) ||
      (isDark ? '#e2e8f0' : '#334155');

    this.chartData = {
      labels: this.macros.map((m) => m.label),
      datasets: [
        {
          data: this.macros.map((m) => this.getWeeklyMacroTotal(m.key)),
          backgroundColor: this.macros.map((m) => m.colorHex),
          hoverOffset: 8,
          borderColor: surfaceBg,
          borderWidth: 3,
          borderRadius: 6,
        },
      ],
    };

    this.options = {
      cutout: '66%',
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: isDark ? '#0f172a' : '#1e293b',
          titleColor: '#f8fafc',
          bodyColor: textColor === '#334155' ? '#e2e8f0' : textColor,
          padding: 12,
          cornerRadius: 12,
          callbacks: {
            label: (ctx: any) => {
              const val = Number(ctx.raw || 0);
              const pct = this.getWeeklyMacroShare(val);
              return ` ${val.toFixed(1)} portion${val > 1 ? 's' : ''} (${pct}%)`;
            },
          },
        },
      },
    };
  }

  onWeekChanged(event: WeekRangeEvent): void {
    this.currentStartDate = event.startDate;
    this.currentEndDate = event.endDate;
    this.weekDays = event.days;
    this.selectedDay = event.days.find((d) => d.isToday) || event.days[0];
    this.loadMeals();
  }

  onDaySelectFromCalendar(day: WeekDayContext): void {
    this.selectedDay = day;
  }

  onHouseholdMemberSelected(householdMember: HouseholdMember | null) {
    this.selectedMember = householdMember;
    this.updateChartData();

    if (this.currentStartDate && this.currentEndDate) {
      const startStr = this.datePipe.transform(
        this.currentStartDate,
        'yyyy-MM-dd'
      )!;
      const endStr = this.datePipe.transform(
        this.currentEndDate,
        'yyyy-MM-dd'
      )!;
      this.loadGoals(startStr, endStr);
    }
  }

  // --- Photo Viewer Logic ---
  openImageViewer(imageUrl: string, event: Event) {
    event.stopPropagation();
    event.preventDefault();
    this.viewerImageUrl = imageUrl;
    this.displayImageViewer = true;
  }

  // --- Meal Dialog & Form Logic ---

  openAddMealDialog(mealType: FoodIntakeMealType, event?: Event) {
    event?.preventDefault();
    if (!this.selectedMember || !this.selectedMember.id) return;

    this.isEditMode = false;
    const targetDate = this.selectedDay
      ? this.selectedDay.isoDate
      : this.datePipe.transform(new Date(), 'yyyy-MM-dd')!;

    this.editingMeal = {
      date: targetDate,
      assigneeId: this.selectedMember.id,
      mealType: mealType,
      description: '',
      porteinPortion: 0.0,
      vegetablePortion: 0.0,
      carbohydratePortion: 0.0,
      fatPortion: 0.0,
      imageUrl: null,
    };
    this.displayMealDialog = true;
  }

  openQuickSuggestedMeal(event?: Event) {
    const hour = new Date().getHours();
    let suggested = FoodIntakeMealType.SNACK;
    if (hour < 10) suggested = FoodIntakeMealType.BREAKFAST;
    else if (hour < 15) suggested = FoodIntakeMealType.LUNCH;
    else if (hour < 20) suggested = FoodIntakeMealType.DINNER;
    this.openAddMealDialog(suggested, event);
  }

  openEditMealDialog(meal: FoodIntakeUnit, event?: Event) {
    event?.stopPropagation();
    this.isEditMode = true;
    this.editingMeal = { ...meal };
    this.displayMealDialog = true;
  }

  setEditingMealType(type: FoodIntakeMealType) {
    this.editingMeal.mealType = type;
  }

  adjustPortion(macro: MealPortionField, delta: number) {
    const currentValue = this.editingMeal[macro] || 0;
    const newValue = this.round1(currentValue + delta);
    if (newValue >= 0) {
      this.editingMeal[macro] = newValue;
    }
  }

  onImagePicked(event: any) {
    const file = event.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e: any) => {
        this.editingMeal.imageUrl = e.target.result;
      };
      reader.readAsDataURL(file);
    }
  }

  removeImage(event: Event) {
    event.stopPropagation();
    this.editingMeal.imageUrl = null;
  }

  saveMeal(addAnotherSnack = false) {
    if (this.isSavingMeal) return;
    this.isSavingMeal = true;
    const targetDate =
      this.editingMeal.date ||
      this.selectedDay?.isoDate ||
      this.datePipe.transform(new Date(), 'yyyy-MM-dd')!;
    const assigneeId = this.editingMeal.assigneeId ?? this.selectedMember?.id;

    this.foodIntakeService
      .saveIntakeUnit(this.editingMeal as FoodIntakeUnit)
      .pipe(finalize(() => (this.isSavingMeal = false)))
      .subscribe({
        next: () => {
          this.loadMeals();
          if (addAnotherSnack && assigneeId) {
            this.isEditMode = false;
            this.editingMeal = {
              date: targetDate,
              assigneeId,
              mealType: FoodIntakeMealType.SNACK,
              description: '',
              porteinPortion: 0.0,
              vegetablePortion: 0.0,
              carbohydratePortion: 0.0,
              fatPortion: 0.0,
              imageUrl: null,
            };
            this.displayMealDialog = true;
          } else {
            this.displayMealDialog = false;
          }
        },
        error: (err: unknown) => console.error('Error saving meal:', err),
      });
  }

  deleteMeal() {
    if (this.editingMeal.id && !this.isSavingMeal) {
      this.isSavingMeal = true;
      this.foodIntakeService
        .deleteIntakeUnit(this.editingMeal.id)
        .pipe(finalize(() => (this.isSavingMeal = false)))
        .subscribe({
          next: () => {
            this.displayMealDialog = false;
            this.loadMeals();
          },
          error: (err: unknown) => console.error('Error deleting meal:', err),
        });
    }
  }

  // --- Goal Dialog & Form Logic ---

  /** Objectives are only editable for the current day — editing "today" always shifts the global goal forward. */
  canEditGoal(): boolean {
    return !!this.selectedDay?.isToday;
  }

  openGoalDialog(event?: Event) {
    event?.preventDefault();
    if (!this.selectedMember?.id) return;

    const existing = this.selectedDayGoal;
    const localTodayIso =
      this.selectedDay?.isoDate ||
      this.datePipe.transform(new Date(), 'yyyy-MM-dd')!;
    this.editingGoal = {
      assigneeId: this.selectedMember.id,
      date: localTodayIso,
      proteinTarget: existing?.proteinTarget ?? 0,
      vegetableTarget: existing?.vegetableTarget ?? 0,
      carbohydrateTarget: existing?.carbohydrateTarget ?? 0,
      fatTarget: existing?.fatTarget ?? 0,
    };
    this.displayGoalDialog = true;
  }

  adjustGoal(macro: GoalTargetField, delta: number) {
    const currentValue = this.editingGoal[macro] || 0;
    const newValue = this.round1(currentValue + delta);
    if (newValue >= 0) {
      this.editingGoal[macro] = newValue;
    }
  }

  saveGoal() {
    if (this.isSavingGoal) return;
    this.isSavingGoal = true;
    this.foodIntakeService
      .upsertGoal(this.editingGoal as FoodIntakeUnitGoal)
      .pipe(finalize(() => (this.isSavingGoal = false)))
      .subscribe({
        next: (saved) => {
          this.displayGoalDialog = false;
          if (saved?.date) {
            this.goalsData = { ...this.goalsData, [saved.date]: saved };
          }
          if (this.currentStartDate && this.currentEndDate) {
            const startStr = this.datePipe.transform(
              this.currentStartDate,
              'yyyy-MM-dd'
            )!;
            const endStr = this.datePipe.transform(
              this.currentEndDate,
              'yyyy-MM-dd'
            )!;
            this.loadGoals(startStr, endStr);
          }
        },
        error: (err: unknown) => console.error('Error saving goal:', err),
      });
  }

  // --- Helper Methods for Template Display ---

  getMealsForDay(isoDate: string): FoodIntakeUnit[] {
    return this.filteredIntakeData
      .filter((meal) => meal.date === isoDate)
      .sort((a, b) => {
        const orderDiff =
          this.getMealTypeConfig(a.mealType).order -
          this.getMealTypeConfig(b.mealType).order;
        if (orderDiff !== 0) return orderDiff;
        return (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER);
      });
  }

  getMealCountForSelectedDay(type: FoodIntakeMealType): number {
    return this.selectedDayMeals.filter((meal) => meal.mealType === type).length;
  }

  getMealDisplayLabel(
    meal: FoodIntakeUnit,
    dayMeals: FoodIntakeUnit[]
  ): string {
    const baseLabel = this.getMealTypeConfig(meal.mealType).label;
    const sameType = dayMeals.filter((m) => m.mealType === meal.mealType);
    if (sameType.length <= 1) return baseLabel;
    const index = sameType.findIndex((m) => m === meal || (m.id != null && m.id === meal.id));
    return index >= 0 ? `${baseLabel} ${index + 1}` : baseLabel;
  }

  get mealDialogHeader(): string {
    if (this.editingMeal.mealType === FoodIntakeMealType.SNACK) {
      return this.isEditMode ? 'Modifier la collation' : 'Ajouter une collation';
    }
    return this.isEditMode ? 'Modifier le repas' : 'Ajouter un repas';
  }

  getDailyTotals(meals: FoodIntakeUnit[]): Record<MacroKey, number> {
    const totals = meals.reduce(
      (acc, curr) => {
        acc.protein += curr.porteinPortion || 0;
        acc.vegetable += curr.vegetablePortion || 0;
        acc.carbohydrate += curr.carbohydratePortion || 0;
        acc.fat += curr.fatPortion || 0;
        return acc;
      },
      { protein: 0, vegetable: 0, carbohydrate: 0, fat: 0 }
    );
    return {
      protein: this.round1(totals.protein),
      vegetable: this.round1(totals.vegetable),
      carbohydrate: this.round1(totals.carbohydrate),
      fat: this.round1(totals.fat),
    };
  }

  getGoalForDay(isoDate: string): FoodIntakeUnitGoal | null {
    return this.goalsData[isoDate] ?? null;
  }

  getWeeklyMacroTotal(key: MacroKey): number {
    switch (key) {
      case 'protein':
        return this.proteinCount;
      case 'vegetable':
        return this.vegetableCount;
      case 'carbohydrate':
        return this.carbohydrateCount;
      case 'fat':
        return this.fatCount;
    }
  }

  getWeeklyMacroTarget(macro: MacroConfig): number | null {
    if (this.weekDays.length === 0) return null;
    let sum = 0;
    let hasAny = false;
    for (const day of this.weekDays) {
      const target = this.goalsData[day.isoDate]?.[macro.goalField];
      if (typeof target === 'number' && target > 0) {
        sum += target;
        hasAny = true;
      }
    }
    return hasAny ? this.round1(sum) : null;
  }

  getWeeklyMacroShare(value: number): number {
    const total = this.weeklyTotalPortions;
    if (total <= 0) return 0;
    return Math.round((value / total) * 100);
  }

  getProgressPercent(value: number, target: number | null | undefined): number {
    if (!target || target <= 0) return 0;
    return Math.min(100, Math.round((value / target) * 100));
  }

  getRemaining(value: number, target: number | null | undefined): number | null {
    if (!target || target <= 0) return null;
    return this.round1(target - value);
  }

  isGoalMet(value: number, target: number | null | undefined): boolean {
    return typeof target === 'number' && target > 0 && value >= target;
  }

  hasAnyMealOnDay(isoDate: string): boolean {
    return this.filteredIntakeData.some((m) => m.date === isoDate);
  }

  getDayShortLabel(day: WeekDayContext): string {
    return (
      this.datePipe.transform(day.date, 'EEEEE', this.locale)?.toUpperCase() ||
      ''
    );
  }

  getMealPortionBadges(
    meal: FoodIntakeUnit
  ): Array<{ macro: MacroConfig; value: number }> {
    return this.macros
      .map((macro) => ({ macro, value: this.round1(meal[macro.mealField] || 0) }))
      .filter((item) => item.value > 0);
  }

  getMealTypeConfig(mealType: FoodIntakeMealType): MealTypeConfig {
    return (
      this.mealTypes.find((m) => m.type === mealType) ?? this.mealTypes[0]
    );
  }

  getMealIcon(mealType: FoodIntakeMealType): string {
    switch (mealType) {
      case FoodIntakeMealType.BREAKFAST:
        return 'pi-sun text-orange-500';
      case FoodIntakeMealType.LUNCH:
        return 'pi-clock text-emerald-500';
      case FoodIntakeMealType.DINNER:
        return 'pi-moon text-indigo-500';
      case FoodIntakeMealType.SNACK:
        return 'pi-apple text-pink-500';
      default:
        return 'pi-calendar text-surface-500';
    }
  }

  getMealName(mealType: FoodIntakeMealType): string {
    return this.getMealTypeConfig(mealType).label;
  }

  getSelectedMemberName(): string {
    return this.selectedMember?.name || '';
  }

  private round1(val: number): number {
    return Math.round((val + Number.EPSILON) * 10) / 10;
  }
}
