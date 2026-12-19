import {
  ChangeDetectionStrategy,
  Component,
  Inject,
  LOCALE_ID,
  OnDestroy,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { MessageService } from 'primeng/api';
import { Subscription } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { SharedModule } from '../../shared.module';
import { Meal } from '../../model/meals';
import { MealOfflineService, toLocalIsoDate } from '../../service/meal-offline.service';

interface CompactDayRow {
  isoDate: string;
  date: Date;
  shortLabel: string;
  isToday: boolean;
  isSourceDay: boolean;
  meals: Meal[];
}

@Component({
  selector: 'app-move-meal',
  standalone: true,
  imports: [CommonModule, FormsModule, SharedModule],
  templateUrl: './move-meal.component.html',
  styleUrl: './move-meal.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService, DatePipe],
})
export class MoveMealComponent implements OnInit, OnDestroy {
  private config = inject(DynamicDialogConfig);
  private mealOfflineService = inject(MealOfflineService);
  private ref = inject(DynamicDialogRef);
  private messageService = inject(MessageService);
  private datePipe = inject(DatePipe);
  private weekSub?: Subscription;

  constructor(@Inject(LOCALE_ID) private locale: string) {}

  providedMeal: Meal | null = null;
  sourceIsoDate = '';

  currentWeekStart!: Date;
  formattedWeekRange = '';
  weekRows: CompactDayRow[] = [];

  selectedIsoDate: string | null = null;
  selectedDate: Date | null = null;
  selectedMeal: Meal | null = null;

  isLoadingWeek = signal<boolean>(false);
  isSubmitting = signal<boolean>(false);

  ngOnInit(): void {
    const data = this.config.data || {};
    if (!data.meal) {
      this.ref.close(false);
      return;
    }

    this.providedMeal = data.meal;
    const baseDate = data.meal.date
      ? new Date(data.meal.date)
      : data.date
        ? new Date(data.date)
        : new Date();
    this.sourceIsoDate =
      toLocalIsoDate(baseDate) ||
      this.datePipe.transform(baseDate, 'yyyy-MM-dd') ||
      '';

    this.goToWeek(baseDate);
  }

  ngOnDestroy(): void {
    this.weekSub?.unsubscribe();
  }

  public goToWeek(anchor: Date): void {
    const start = new Date(anchor);
    start.setHours(0, 0, 0, 0);
    const dayOfWeek = start.getDay(); // 0=Sun..6=Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    start.setDate(start.getDate() + diffToMonday);
    this.currentWeekStart = start;
    this.loadWeek();
  }

  public previousWeek(): void {
    const prev = new Date(this.currentWeekStart);
    prev.setDate(prev.getDate() - 7);
    this.currentWeekStart = prev;
    this.loadWeek();
  }

  public nextWeek(): void {
    const next = new Date(this.currentWeekStart);
    next.setDate(next.getDate() + 7);
    this.currentWeekStart = next;
    this.loadWeek();
  }

  public goToCurrentWeek(): void {
    this.goToWeek(new Date());
  }

  private loadWeek(): void {
    const start = new Date(this.currentWeekStart);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    end.setHours(23, 59, 59, 999);

    const startFmt =
      this.datePipe.transform(start, 'd MMM', undefined, this.locale) || '';
    const endFmt =
      this.datePipe.transform(end, 'd MMM yyyy', undefined, this.locale) || '';
    this.formattedWeekRange = `${startFmt} – ${endFmt}`;

    const todayIso = this.datePipe.transform(new Date(), 'yyyy-MM-dd') || '';

    this.weekSub?.unsubscribe();
    this.isLoadingWeek.set(true);
    let hasEmitted = false;
    this.weekSub = this.mealOfflineService
      .getMealsForDateRange(start.getTime(), end.getTime() + 1)
      .pipe(finalize(() => this.isLoadingWeek.set(false)))
      .subscribe({
        next: ({ meals }) => {
          hasEmitted = true;
          this.isLoadingWeek.set(false);
          const byIso = new Map<string, Meal[]>();
          for (const m of meals || []) {
            const iso =
              toLocalIsoDate(m.date) ||
              this.datePipe.transform(new Date(m.date), 'yyyy-MM-dd') ||
              '';
            if (!iso) continue;
            const list = byIso.get(iso) || [];
            list.push(m);
            byIso.set(iso, list);
          }

          const rows: CompactDayRow[] = [];
          for (let i = 0; i < 7; i++) {
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            const iso = this.datePipe.transform(d, 'yyyy-MM-dd') || '';
            rows.push({
              isoDate: iso,
              date: d,
              shortLabel:
                this.datePipe.transform(d, 'EEE d MMM', undefined, this.locale) ||
                iso,
              isToday: iso === todayIso,
              isSourceDay: iso === this.sourceIsoDate,
              meals: byIso.get(iso) || [],
            });
          }
          this.weekRows = rows;
        },
        error: () => {
          if (!hasEmitted) {
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de charger les repas de cette semaine.',
            });
          }
        },
      });
  }

  public isSourceMeal(dish: Meal): boolean {
    return !!this.providedMeal?.id && dish.id === this.providedMeal.id;
  }

  public selectDayRow(row: CompactDayRow): void {
    const candidateDishes = row.meals.filter((d) => !this.isSourceMeal(d));
    if (row.isSourceDay && candidateDishes.length === 0) {
      return;
    }

    this.selectedIsoDate = row.isoDate;
    this.selectedDate = row.date;
    // Highlight existing dish automatically if the day has one so user sees what will swap
    this.selectedMeal = candidateDishes.length > 0 ? candidateDishes[0] : null;
  }

  public selectDishForSwap(
    row: CompactDayRow,
    dish: Meal,
    event: Event
  ): void {
    event.stopPropagation();
    if (this.isSourceMeal(dish)) return;

    this.selectedIsoDate = row.isoDate;
    this.selectedDate = row.date;
    this.selectedMeal = dish;
  }

  public selectDayAsAdditional(row: CompactDayRow, event: Event): void {
    event.stopPropagation();
    if (row.isSourceDay) return;

    this.selectedIsoDate = row.isoDate;
    this.selectedDate = row.date;
    this.selectedMeal = null;
  }

  public submitMove(): void {
    if (!this.selectedDate || !this.providedMeal || this.isSubmitting()) return;

    this.isSubmitting.set(true);
    const targetDate = this.selectedDate;
    const meal = this.providedMeal;
    this.mealOfflineService
      .moveMeal(meal, targetDate)
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: (response) => {
          this.ref.close(response.meal ?? { ...meal, date: targetDate });
        },
        error: () => {
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Le déplacement du repas a échoué.',
          });
        },
      });
  }

  public swapMeal(): void {
    if (!this.providedMeal || !this.selectedDate || this.isSubmitting()) return;

    this.isSubmitting.set(true);
    const targetDate = this.selectedDate;
    const meal = this.providedMeal;
    const req$ = this.selectedMeal
      ? this.mealOfflineService.swapMeals(meal, this.selectedMeal)
      : this.mealOfflineService.swapMeal(meal, targetDate);

    req$.pipe(finalize(() => this.isSubmitting.set(false))).subscribe({
      next: (result) => {
        this.ref.close(result.meal ?? { ...meal, date: targetDate });
      },
      error: () => {
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: "Impossible d'échanger ces repas.",
        });
      },
    });
  }

  public cancelMove(): void {
    this.ref.close(false);
  }
}
