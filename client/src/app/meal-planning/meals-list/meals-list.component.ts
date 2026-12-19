import {
  Component,
  OnInit,
  OnDestroy,
  LOCALE_ID,
  Inject,
  EventEmitter,
  Input,
  Output,
  ChangeDetectionStrategy,
  inject,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { Subscription } from 'rxjs';
import { SharedModule } from '../../shared.module';
import { Meal } from '../../model/meals';
import { MealService } from '../../service/meal.service';
import { MealOfflineService, toLocalIsoDate } from '../../service/meal-offline.service';
import { OfflineStateService } from '../../service/offline-state.service';
import { ConfirmationService, MessageService } from 'primeng/api';
import { MealAssignDialogComponent } from '../meal-assign-dialog/meal-assign-dialog.component';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ToastModule } from 'primeng/toast';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { MessageModule } from 'primeng/message';
import { Router } from '@angular/router';
import { DialogService, DynamicDialogRef } from 'primeng/dynamicdialog';
import { AssignMealComponent } from '../assign-meal/assign-meal.component';
import { Recipe } from '../../model/recipes';
import { MealCardComponent } from '../meal-card/meal-card.component';
import { RecipeDialogComponent } from '../recipe-dialog/recipe-dialog.component';
import { MoveMealComponent } from '../move-meal/move-meal.component';
import { HouseholdService } from '../../service/household.service';
import { HouseholdMember } from '../../model/household';
import {
  WeekNavigationControlComponent,
  WeekDayContext,
  WeekRangeEvent,
} from '../../shared/week-navigation-control/week-navigation-control.component';
import {
  AiMealPlannerDialogComponent,
} from '../../ai-meal-planner-dialog/ai-meal-planner-dialog.component';
import { BulkMealShoppingDialogComponent } from '../bulk-meal-shopping-dialog/bulk-meal-shopping-dialog.component';

import {
  CdkDragDrop,
  CdkDrag,
  CdkDropList,
  CdkDropListGroup,
  CdkDragPreview,
  CdkDragPlaceholder,
} from '@angular/cdk/drag-drop';

@Component({
  selector: 'app-meals-list',
  standalone: true,
  imports: [
    CommonModule,
    SharedModule,
    ConfirmDialogModule,
    ToastModule,
    ProgressSpinnerModule,
    MessageModule,
    MealCardComponent,
    WeekNavigationControlComponent,
    CdkDropListGroup,
    CdkDropList,
    CdkDrag,
    CdkDragPreview,
    CdkDragPlaceholder,
  ],
  templateUrl: './meals-list.component.html',
  styleUrls: ['./meals-list.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [ConfirmationService, MessageService, DatePipe],
})
export class MealsListComponent implements OnInit, OnDestroy {
  readonly mealOfflineService = inject(MealOfflineService);
  private readonly offlineState = inject(OfflineStateService);
  private readonly subscriptions = new Subscription();
  private weekLoadSub?: Subscription;
  private hasScrolledToToday = false;
  @Output() weekDaySelect: EventEmitter<WeekDayContext | null> =
    new EventEmitter();
  @Input() enableDateSelection: boolean = false;
  @Input() enableCardModification: boolean = true;
  @Input() initialSelectedDay: Date | null = null;

  selectedDay: WeekDayContext | null = null;
  errorLoading: boolean = false;

  isDraggingCard: boolean = false;
  isLoadingTwoWeekIngredients: boolean = false;

  private mealsMap = new Map<string, Meal[]>();
  private currentStartDate: Date | null = null;
  private currentEndDate: Date | null = null;

  householdMembersBirthdays: Date[] = [];
  householdMembers: HouseholdMember[] = [];
  today: string = new Date().toISOString().slice(0, 10);

  constructor(
    private mealService: MealService,
    private confirmationService: ConfirmationService,
    private messageService: MessageService,
    private datePipe: DatePipe,
    private router: Router,
    private dialogService: DialogService,
    private householdService: HouseholdService,
    @Inject(LOCALE_ID) private locale: string
  ) {}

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

    this.subscriptions.add(
      this.householdService.retrieveHousehold().subscribe((household) => {
        if (household?.id) {
          void this.mealOfflineService.prefetchTwoWeeks();
        }
        if (household?.members) {
          this.householdMembers = household.members;
          this.householdMembersBirthdays = household.members
            .map((member: HouseholdMember) => {
              if (!member.birthDay) return null;
              try {
                const birthday = new Date(member.birthDay);
                if (isNaN(birthday.getTime())) return null;
                birthday.setFullYear(new Date().getFullYear());
                birthday.setHours(0, 0, 0, 0);
                return birthday;
              } catch (error) {
                return null;
              }
            })
            .filter((date): date is Date => date !== null);
        } else {
          this.householdMembersBirthdays = [];
        }
      })
    );

    this.subscriptions.add(
      this.mealOfflineService.mealsUpdated$.subscribe(() => {
        this.loadMealsForWeek(false);
      })
    );

    this.subscriptions.add(
      this.offlineState.online$.subscribe(() => {
        void this.mealOfflineService.prefetchTwoWeeks();
        this.loadMealsForWeek(false);
      })
    );
  }

  ngOnDestroy(): void {
    this.weekLoadSub?.unsubscribe();
    this.subscriptions.unsubscribe();
  }

  onWeekChanged(event: WeekRangeEvent): void {
    this.currentStartDate = event.startDate;
    this.currentEndDate = event.endDate;
    this.loadMealsForWeek(true);
  }

  loadMealsForWeek(scrollToToday: boolean = true): void {
    if (!this.currentStartDate || !this.currentEndDate) return;

    this.weekLoadSub?.unsubscribe();
    this.selectedDay = null;
    this.errorLoading = false;

    const startDateMillis = this.currentStartDate.getTime();
    const endDateMillis = this.currentEndDate.getTime() + 24 * 60 * 60 * 1000;
    let hasEmittedMeals = false;

    this.weekLoadSub = this.mealOfflineService
      .getMealsForDateRange(startDateMillis, endDateMillis)
      .subscribe({
        next: ({ meals }) => {
          hasEmittedMeals = true;
          this.errorLoading = false;
          this.mealsMap.clear();
          meals.forEach((meal) => {
            const mealIsoDate =
              toLocalIsoDate(meal.date) ||
              this.datePipe.transform(new Date(meal.date), 'yyyy-MM-dd');
            if (mealIsoDate) {
              const dayMeals = this.mealsMap.get(mealIsoDate) || [];
              dayMeals.push(meal);
              this.mealsMap.set(mealIsoDate, dayMeals);
            }
          });

          if (scrollToToday && !this.hasScrolledToToday) {
            this.hasScrolledToToday = true;
            setTimeout(() => {
              const el = document.getElementById('today');
              if (el) {
                el.scrollIntoView({ behavior: 'smooth' });
              }
            }, 400);
          }
        },
        error: (err) => {
          if (!hasEmittedMeals) {
            this.errorLoading = true;
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de charger le plan de repas.',
            });
          }
          console.error('Error loading meals:', err);
        },
      });
  }

  getMealsForDay(isoDate: string): Meal[] {
    return this.mealsMap.get(isoDate) || [];
  }

  getMealForDay(isoDate: string): Meal | undefined {
    const meals = this.getMealsForDay(isoDate);
    return meals.length > 0 ? meals[0] : undefined;
  }

  openRecipeView(meal: Meal, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    if (!this.enableCardModification || !meal?.recipe) return;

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

  getBorderClass(day: WeekDayContext): string {
    if (!this.enableCardModification) {
      if (day.id === this.selectedDay?.id) {
        return 'selected';
      }
      return '';
    }
    return this.getPositionInCycle(day.date) || '';
  }

  getPositionInCycle(date: Date): 'first' | 'today' | 'last' | null {
    const cycleStartUTC = Date.UTC(2024, 0, 1);
    const dateUTC = Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate()
    );
    let compareDate = date.toISOString().slice(0, 10);

    if (compareDate === this.today) return 'today';

    const msInDay = 24 * 60 * 60 * 1000;
    const daysSinceStart = Math.floor((dateUTC - cycleStartUTC) / msInDay);

    if (daysSinceStart < 0) return null;

    const cycleLength = 14;
    const position = daysSinceStart % cycleLength;

    if (position === 0) return 'first';
    if (position === cycleLength - 1) return 'last';
    return null;
  }

  selectDay(day: WeekDayContext): void {
    if (this.enableDateSelection) {
      this.selectedDay = day;
      this.weekDaySelect.emit(day);
    } else {
      this.selectedDay = null;
    }
  }

  confirmAssignMeal(day: WeekDayContext): void {
    const meal = this.getMealForDay(day.isoDate);
    if (meal === undefined) return;

    this.dialogService
      .open(MealAssignDialogComponent, {
        data: { householdMembers: this.householdMembers },
        dismissableMask: true,
        modal: true,
      })
      ?.onClose.subscribe((result) => {
        if (result !== null && !result) return;

        meal.isThawingNeeded = result.isThawingNeeded;
        this.mealService
          .assignMeal(meal, result === null ? 0 : result)
          .subscribe(() => {
            this.loadMealsForWeek();
          });
      });
  }
  assignMeal(date: Date, existingMeal?: Meal): void {
    const dialogRef: DynamicDialogRef | null = this.dialogService.open(
      AssignMealComponent,
      {
        width: '92vw',
        style: { maxWidth: '580px', maxHeight: '88dvh', margin: 'auto' },
        modal: true,
        showHeader: false,
        dismissableMask: true,
        contentStyle: {
          'max-height': '88dvh',
          height: '88dvh',
          overflow: 'hidden',
          padding: '0',
          'border-radius': '1.5rem',
        },
        baseZIndex: 10000,
        data: {
          date: date,
          meal: existingMeal,
        },
      }
    );

    if (dialogRef) {
      dialogRef?.onClose.subscribe(
        (result?: {
          recipe: Recipe;
          date: Date;
          location: string;
          isThawingNeeded: boolean;
          assignee: any;
        }) => {
          if (
            result &&
            result.recipe &&
            result.date &&
            result.location !== undefined
          ) {
            const mealToSave: Meal = {
              id: existingMeal?.id,
              recipe: result.recipe,
              date: result.date,
              location: result.location,
              assignedUser: result.assignee,
              isThawingNeeded: result.isThawingNeeded,
            };
            this.saveAssignedMeal(mealToSave);
          }
        }
      );
    }
  }

  openAiPlannerDialog(): void {
    const aiRef = this.dialogService.open(AiMealPlannerDialogComponent, {
      header: 'Planificateur IA de la semaine',
      width: '90%',
      modal: true,
      dismissableMask: true,
      contentStyle: { 'max-height': '80vh', overflow: 'auto' },
      baseZIndex: 10001,
      data: {
        startDate: this.currentStartDate,
      },
    });

    aiRef?.onClose.subscribe((success: boolean) => {
      if (success) {
        this.loadMealsForWeek();
      }
    });
  }

  openTwoWeekShoppingDialog(): void {
    const weekStart = this.currentStartDate ? new Date(this.currentStartDate) : new Date();
    weekStart.setHours(0, 0, 0, 0);

    const weekOneEnd = new Date(weekStart);
    weekOneEnd.setDate(weekOneEnd.getDate() + 6);
    weekOneEnd.setHours(23, 59, 59, 999);

    const twoWeekEnd = new Date(weekStart);
    twoWeekEnd.setDate(twoWeekEnd.getDate() + 13);
    twoWeekEnd.setHours(23, 59, 59, 999);

    const periodMode =
      this.householdService.getCurrentHousehold()?.groceryBatchPeriodMode || 'CURRENT_WEEK';

    this.isLoadingTwoWeekIngredients = true;
    this.mealService
      .getMealsByDateRange(weekStart.getTime(), twoWeekEnd.getTime() + 1)
      .subscribe({
        next: (meals) => {
          this.isLoadingTwoWeekIngredients = false;
          const sortedMeals = [...(meals || [])].sort(
            (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
          );

          const dialogRef = this.dialogService.open(BulkMealShoppingDialogComponent, {
            width: '94vw',
            style: { maxWidth: '820px', maxHeight: '90dvh', margin: 'auto' },
            modal: true,
            showHeader: false,
            dismissableMask: true,
            contentStyle: {
              'max-height': '90dvh',
              overflow: 'hidden',
              padding: '0',
              'border-radius': '1.5rem',
            },
            baseZIndex: 10002,
            data: {
              meals: sortedMeals,
              weekOneEndTimestamp: weekOneEnd.getTime(),
              periodMode,
            },
          });

          dialogRef?.onClose.subscribe((result?: { addedCount?: number; markedCount?: number }) => {
            if (result) {
              this.messageService.add({
                severity: 'success',
                summary: 'Épicerie mise à jour',
                detail: `${result.addedCount || 0} article(s) ajouté(s) et ${result.markedCount || 0} repas marqué(s) comme achetés.`,
              });
              this.loadMealsForWeek();
            }
          });
        },
        error: () => {
          this.isLoadingTwoWeekIngredients = false;
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Impossible de charger les repas des 2 prochaines semaines.',
          });
        },
      });
  }

  private saveAssignedMeal(meal: Meal): void {
    const saveObservable = meal.id
      ? this.mealService.updateMeal(meal)
      : this.mealService.addMeal(meal);

    saveObservable.subscribe({
      next: () => {
        const action = meal.id ? 'mis à jour' : 'assigné';
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: `Repas "${meal.recipe.name}" ${action}.`,
        });
        this.loadMealsForWeek();
      },
      error: (err) => {
        const action = meal.id ? 'mettre à jour' : 'assigner';
        console.error(`Error ${action} meal:`, err);
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: `Impossible de ${action} le repas.`,
        });
      },
    });
  }

  moveMeal(date: Date, meal?: Meal): void {
    const ref = this.dialogService.open(MoveMealComponent, {
      width: '94vw',
      style: { maxWidth: '600px', maxHeight: '90dvh', margin: 'auto' },
      modal: true,
      showHeader: false,
      dismissableMask: true,
      contentStyle: {
        'max-height': '90dvh',
        overflow: 'hidden',
        padding: '0',
        'border-radius': '1.5rem',
      },
      data: { date: date, meal: meal },
    });
    ref?.onClose.subscribe((result: Meal | null) => {
      if (result) {
        this.loadMealsForWeek();
      }
    });
  }

  confirmRemoveMeal(event: Event, meal: Meal | undefined): void {
    if (!meal || !meal.id) return;

    const formattedDate =
      this.datePipe.transform(meal.date, 'EEEE d MMMM', this.locale) ||
      'cette date';
    this.confirmationService.confirm({
      target: event.target as EventTarget,
      message: `Êtes-vous sûr de vouloir supprimer le repas "${
        meal.recipe?.name || 'ce repas'
      }" prévu pour le ${formattedDate} ?`,
      header: 'Confirmation de suppression',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Oui',
      rejectLabel: 'Non',
      accept: () => {
        this.removeMeal(meal);
      },
    });
  }

  private removeMeal(meal: Meal): void {
    if (!meal.id) return;
    this.mealOfflineService.deleteMeal(meal).subscribe({
      next: (res) => {
        this.messageService.add({
          severity: res.mode === 'queued' ? 'info' : 'success',
          summary: res.mode === 'queued' ? 'Hors ligne' : 'Succès',
          detail:
            res.mode === 'queued'
              ? 'Repas supprimé hors ligne — sera synchronisé dès le retour en ligne.'
              : 'Repas supprimé.',
        });
        const mealIsoDate =
          toLocalIsoDate(meal.date) ||
          this.datePipe.transform(new Date(meal.date), 'yyyy-MM-dd') ||
          '';
        if (mealIsoDate) {
          const remaining = (this.mealsMap.get(mealIsoDate) || []).filter(
            (m) => m.id !== meal.id
          );
          if (remaining.length > 0) {
            this.mealsMap.set(mealIsoDate, remaining);
          } else {
            this.mealsMap.delete(mealIsoDate);
          }
        }
      },
      error: (err) => {
        console.error('Error deleting meal:', err);
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de supprimer le repas.',
        });
      },
    });
  }

  onDragStarted() {
    this.isDraggingCard = true;
  }

  onDragEnded() {
    this.isDraggingCard = false;
  }

  onDrop(event: CdkDragDrop<any>) {
    if (
      event.previousContainer === event.container ||
      event.container.data === 'cancel'
    ) {
      return;
    }

    const sourceMeal = event.item.data as Meal;
    const targetDay = event.container.data as WeekDayContext;
    const sourceDay = event.previousContainer.data as WeekDayContext;

    if (!sourceMeal || !targetDay || !sourceDay) return;

    const sourceMeals = [...this.getMealsForDay(sourceDay.isoDate)];
    const targetMeals = [...this.getMealsForDay(targetDay.isoDate)];
    const shouldSwapSingleDay = sourceMeals.length === 1 && targetMeals.length === 1;
    const swapTargetMeal = shouldSwapSingleDay ? targetMeals[0] : undefined;

    const updatedSourceMeals = sourceMeals.filter((m) => m.id !== sourceMeal.id);
    if (swapTargetMeal) {
      updatedSourceMeals.push({
        ...swapTargetMeal,
        date: new Date(sourceDay.date),
      });
    }
    if (updatedSourceMeals.length > 0) {
      this.mealsMap.set(sourceDay.isoDate, updatedSourceMeals);
    } else {
      this.mealsMap.delete(sourceDay.isoDate);
    }

    const updatedTargetMeals = swapTargetMeal
      ? []
      : targetMeals.filter((m) => m.id !== sourceMeal.id);
    updatedTargetMeals.push({
      ...sourceMeal,
      date: new Date(targetDay.date),
    });
    this.mealsMap.set(targetDay.isoDate, updatedTargetMeals);

    const requestDate = new Date(targetDay.date);

    if (swapTargetMeal) {
      this.mealOfflineService.swapMeals(sourceMeal, swapTargetMeal).subscribe({
        next: (res) => {
          if (res.mode === 'queued') {
            this.messageService.add({
              severity: 'info',
              summary: 'Hors ligne',
              detail: 'Échange enregistré hors ligne. Synchronisation au retour du réseau.',
            });
          } else {
            this.messageService.add({
              severity: 'success',
              summary: 'Succès',
              detail: 'Repas échangés !',
            });
          }
        },
        error: (err) => {
          console.error(err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: "Échec de l'échange.",
          });
          this.loadMealsForWeek(false);
        },
      });
    } else {
      this.mealOfflineService.moveMeal(sourceMeal, requestDate).subscribe({
        next: (res) => {
          if (res.mode === 'queued') {
            this.messageService.add({
              severity: 'info',
              summary: 'Hors ligne',
              detail: 'Déplacement enregistré hors ligne. Synchronisation au retour du réseau.',
            });
          } else {
            this.messageService.add({
              severity: 'success',
              summary: 'Succès',
              detail: 'Repas déplacé !',
            });
          }
        },
        error: (err) => {
          console.error(err);
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Échec du déplacement.',
          });
          this.loadMealsForWeek(false);
        },
      });
    }
  }
}
