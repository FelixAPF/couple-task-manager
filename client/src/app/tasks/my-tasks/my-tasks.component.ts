import {
  Component,
  OnInit,
  EventEmitter,
  Output,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { SharedModule } from '../../shared.module';
import { TaskService } from '../../service/task-service.service';
import { Frequency, Room, Task } from '../../model/task';
import { HouseholdService } from '../../service/household.service';
import { HouseholdMember } from '../../model/household';
import { ConfirmationService, MessageService } from 'primeng/api';
import confetti from 'canvas-confetti';
import { TaskHistoryDto } from '../../model/task-history';
import { ProcedureExecutionComponent } from '../procedure-execution/procedure-execution.component';
import { DialogService } from 'primeng/dynamicdialog';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { HoldClickDirective } from './hold-click.directive';
import {
  effectiveTaskOwnerId,
  filterDashboardTasks,
  formatTaskFrequency,
  formatTaskRoom,
  isTaskDueToday,
  isTaskOverdue,
  TaskQuickFilter,
} from '../../utils/task-search.utils';

@Component({
  selector: 'app-my-tasks',
  standalone: true,
  imports: [
    SharedModule,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    HoldClickDirective,
  ],
  templateUrl: './my-tasks.component.html',
  styleUrl: './my-tasks.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [ConfirmationService, MessageService, DialogService],
})
export class MyTasksComponent implements OnInit {
  @Output() taskCompleteEmitter: EventEmitter<number> =
    new EventEmitter<number>();

  tasks: Task[] = [];
  householdMembers: HouseholdMember[] = [];
  selectedAssignee: HouseholdMember | null = null;
  today: Date = new Date();
  todayCompleted: TaskHistoryDto[] = [];
  formGroup!: FormGroup;
  searchQuery = '';
  quickFilter: TaskQuickFilter = 'ALL';

  // Hold-to-act member picker & action menu state
  holdDialogVisible = false;
  holdTask: Task | null = null;
  holdSelectedMember: HouseholdMember | null = null;
  holdActionLoading = false;

  get filteredTasks(): Task[] {
    return filterDashboardTasks(
      this.tasks,
      this.searchQuery,
      this.quickFilter,
      this.selectedAssignee?.id
    );
  }

  get overdueCount(): number {
    return this.tasks.filter((t) => isTaskOverdue(t.dueDate)).length;
  }

  get dueTodayCount(): number {
    return this.tasks.filter((t) => isTaskDueToday(t.dueDate)).length;
  }

  get myTasksCount(): number {
    const id = this.selectedAssignee?.id;
    return this.tasks.filter((t) => effectiveTaskOwnerId(t) === id).length;
  }

  get availableTasksCount(): number {
    return this.tasks.filter((t) => !t.assignee && !t.claimedBy).length;
  }

  get currentHorizon(): string {
    return this.formGroup?.get('displayDuration')?.value || 'MONTH';
  }

  get options() {
    return [
      { label: 'Cette semaine', value: 'WEEK' },
      { label: 'Deux semaines', value: 'BIWEEKLY' },
      { label: '1 mois', value: 'MONTH' },
      { label: '3 mois', value: 'QUARTER' },
      { label: '6 mois', value: 'HALFYEAR' },
      { label: '1 an', value: 'YEAR' },
    ];
  }

  constructor(
    private fb: FormBuilder,
    private taskService: TaskService,
    private householdService: HouseholdService,
    private messageService: MessageService,
    private dialogService: DialogService
  ) {}

  ngOnInit(): void {
    this.formGroup = this.fb.group({
      displayDuration: ['MONTH'],
    });

    this.householdService.retrieveHousehold().subscribe((household) => {
      this.householdMembers = household?.members || [];
      this.selectedAssignee = household?.currentUser || null;

      const selectedHorizon = localStorage.getItem('myTasksHorizon');
      if (selectedHorizon != null) {
        this.formGroup.get('displayDuration')?.setValue(selectedHorizon);
      } else {
        this.formGroup.get('displayDuration')?.setValue('MONTH');
        localStorage.setItem('myTasksHorizon', 'MONTH');
      }

      this.loadDashboardTasks();
      this.checkForSurpriseThanks();
    });
  }

  checkForSurpriseThanks() {
    this.taskService.getUnseenThanks().subscribe((thanks) => {
      if (thanks && thanks.length > 0) {
        const message =
          thanks.length === 1
            ? `Votre partenaire vous remercie pour : ${thanks[0].taskTitle} !`
            : `Votre partenaire vous remercie pour ${thanks.length} tâches accomplies !`;

        this.messageService.add({
          severity: 'success',
          summary: '👋 Coucou !',
          detail: message,
          life: 5000,
        });

        confetti({
          particleCount: 200,
          spread: 100,
          origin: { y: 0.3 },
          colors: ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899', '#a855f7'],
        });

        this.taskService.markThanksAsSeen().subscribe();
      }
    });
  }

  sendThankYou(log: TaskHistoryDto) {
    if (log.isThanked) return;

    this.taskService.sendThankYou(log.id).subscribe(() => {
      log.isThanked = true;
      this.messageService.add({
        severity: 'success',
        summary: 'Envoyé!',
        detail: 'Votre partenaire a été remercié.',
      });
    });
  }

  loadDashboardTasks() {
    const horizon = this.formGroup.get('displayDuration')?.value || 'MONTH';
    localStorage.setItem('myTasksHorizon', horizon);

    this.taskService.getDashboardTasks(horizon).subscribe((tasks) => {
      this.tasks = tasks.sort((a, b) => {
        if (!a.dueDate || !b.dueDate) return 0;
        return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
      });
    });

    this.taskService.getTodayHistory().subscribe((history) => {
      this.todayCompleted = history;
    });
  }

  onFrequencySelectChange({ value }: any) {
    this.loadDashboardTasks();
  }

  completeTask(task: Task) {
    if (!task.id) return;
    this.taskService.completeTask(task.id).subscribe(() => {
      confetti({
        particleCount: 150,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899'],
      });

      this.messageService.add({
        severity: 'success',
        summary: 'Bravo!',
        detail: 'Tâche complétée!',
      });
      this.loadDashboardTasks();
      this.taskCompleteEmitter.emit(task.id);
    });
  }

  skipTask(task: Task) {
    if (!task.id) return;
    this.taskService.skipTask(task.id).subscribe(() => {
      this.messageService.add({
        severity: 'info',
        summary: 'Ignorée',
        detail: 'Tâche repoussée à la prochaine date.',
      });
      this.loadDashboardTasks();
    });
  }

  datePastDeadline(dueDate: any): boolean {
    return isTaskOverdue(dueDate);
  }

  isDueToday(dueDate: any): boolean {
    return isTaskDueToday(dueDate);
  }

  formatRoom(room: Room | string | undefined): string {
    return formatTaskRoom(room);
  }

  formatFrequency(freq: Frequency | string | undefined): string {
    return formatTaskFrequency(freq);
  }

  setQuickFilter(filter: TaskQuickFilter): void {
    this.quickFilter = filter;
  }

  clearSearch(): void {
    this.searchQuery = '';
  }

  clearFilters(): void {
    this.searchQuery = '';
    this.quickFilter = 'ALL';
  }

  expandHorizonToYear(): void {
    this.formGroup.get('displayDuration')?.setValue('YEAR');
    this.loadDashboardTasks();
  }

  startProcedure(task: Task): void {
    const ref = this.dialogService.open(ProcedureExecutionComponent, {
      header: `Procedure: ${task.procedure?.name}`,
      width: '95%',
      data: { task: task },
      baseZIndex: 10000,
      closable: false,
      showHeader: true,
    });

    ref?.onClose.subscribe((completed: boolean) => {
      if (completed) {
        this.messageService.add({
          severity: 'success',
          summary: 'Procedure Done',
          detail: 'Task has been completed via procedure.',
        });
        this.loadDashboardTasks();
      }
    });
  }

  claimTask(task: Task) {
    if (!task.id) return;
    this.taskService.claimTask(task.id).subscribe(() => {
      this.messageService.add({
        severity: 'success',
        summary: 'Réclamée',
        detail: 'Vous avez pris en charge cette tâche pour cette fois !',
      });
      this.loadDashboardTasks();
    });
  }

  unclaimTask(task: Task) {
    if (!task.id) return;
    this.taskService.unclaimTask(task.id).subscribe(() => {
      this.messageService.add({
        severity: 'info',
        summary: 'Relâchée',
        detail: 'La tâche est de nouveau disponible pour tous.',
      });
      this.loadDashboardTasks();
    });
  }

  onTaskHold(task: Task): void {
    if (this.householdMembers.length === 0) return;
    if (Capacitor.isNativePlatform()) {
      void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    }
    this.holdTask = task;
    this.holdSelectedMember = null;
    this.holdActionLoading = false;
    this.holdDialogVisible = true;
  }

  selectHoldMember(member: HouseholdMember): void {
    if (this.holdActionLoading) return;
    this.holdSelectedMember = member;
  }

  clearHoldMember(): void {
    if (this.holdActionLoading) return;
    this.holdSelectedMember = null;
  }

  closeHoldDialog(): void {
    if (this.holdActionLoading) return;
    this.holdDialogVisible = false;
    this.holdTask = null;
    this.holdSelectedMember = null;
  }

  completeHoldTaskForMember(): void {
    const task = this.holdTask;
    const member = this.holdSelectedMember;
    if (!task?.id || !member?.id || this.holdActionLoading) return;

    this.holdActionLoading = true;
    this.taskService.completeTask(task.id, member.id).subscribe({
      next: () => {
        this.holdActionLoading = false;
        this.holdDialogVisible = false;
        this.holdTask = null;
        this.holdSelectedMember = null;

        confetti({
          particleCount: 150,
          spread: 80,
          origin: { y: 0.6 },
          colors: ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899'],
        });

        this.messageService.add({
          severity: 'success',
          summary: 'Bravo!',
          detail: `Tâche complétée au nom de ${member.name} !`,
        });
        this.loadDashboardTasks();
        this.taskCompleteEmitter.emit(task.id);
      },
      error: () => {
        this.holdActionLoading = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: `Impossible de compléter la tâche au nom de ${member.name}.`,
        });
      },
    });
  }

  assignHoldTaskForOnce(): void {
    const task = this.holdTask;
    const member = this.holdSelectedMember;
    if (!task?.id || !member?.id || this.holdActionLoading) return;

    this.holdActionLoading = true;
    this.taskService.claimTask(task.id, member.id).subscribe({
      next: () => {
        this.holdActionLoading = false;
        this.holdDialogVisible = false;
        this.holdTask = null;
        this.holdSelectedMember = null;

        this.messageService.add({
          severity: 'success',
          summary: 'Assignée pour cette fois',
          detail: `${member.name} a été assigné(e) à « ${task.title} » pour cette fois.`,
        });
        this.loadDashboardTasks();
      },
      error: () => {
        this.holdActionLoading = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: `Impossible d'assigner la tâche à ${member.name}.`,
        });
      },
    });
  }
}
