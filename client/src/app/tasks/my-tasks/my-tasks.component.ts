import {
  Component,
  OnDestroy,
  OnInit,
  EventEmitter,
  Output,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { Subscription, timeout } from 'rxjs';
import { SharedModule } from '../../shared.module';
import { TaskService } from '../../service/task-service.service';
import {
  OptimisticTaskHistoryDto,
  TaskOfflineService,
} from '../../service/task-offline.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
  isTransientNetworkError,
} from '../../service/offline-state.service';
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
export class MyTasksComponent implements OnInit, OnDestroy {
  @Output() taskCompleteEmitter: EventEmitter<number> =
    new EventEmitter<number>();

  tasks: Task[] = [];
  householdMembers: HouseholdMember[] = [];
  selectedAssignee: HouseholdMember | null = null;
  today: Date = new Date();
  todayCompleted: OptimisticTaskHistoryDto[] = [];
  formGroup!: FormGroup;
  searchQuery = '';
  quickFilter: TaskQuickFilter = 'ALL';
  isTasksFromCache = false;
  isTasksStale = false;

  // Hold-to-act member picker & action menu state
  holdDialogVisible = false;
  holdTask: Task | null = null;
  holdSelectedMember: HouseholdMember | null = null;
  holdActionLoading = false;

  private readonly sub = new Subscription();
  private dashboardSub: Subscription | null = null;
  private historySub: Subscription | null = null;

  get isOffline(): boolean {
    return this.offlineState.isOffline();
  }

  get isTasksDomainStale(): boolean {
    return Boolean(this.offlineState.staleDomains()['tasks']) || this.isTasksStale;
  }

  get isTasksSyncing(): boolean {
    return Boolean(this.offlineState.syncingDomains()['tasks']);
  }

  get pendingTaskQueueCount(): number {
    return this.offlineState.pendingQueueCounts()['tasks'] ?? 0;
  }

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
    private taskOfflineService: TaskOfflineService,
    private offlineState: OfflineStateService,
    private householdService: HouseholdService,
    private messageService: MessageService,
    private dialogService: DialogService
  ) {}

  ngOnInit(): void {
    this.formGroup = this.fb.group({
      displayDuration: ['MONTH'],
    });

    // A read-only visit has no queued writes, so no sync event will follow.
    this.sub.add(this.offlineState.online$.subscribe(() => {
      if (!this.offlineState.syncingDomains()['tasks']) this.loadDashboardTasks();
    }));

    this.sub.add(
      this.taskOfflineService.syncEvents$.subscribe(({ applied, skipped }) => {
        this.loadDashboardTasks();
        if (applied > 0 && skipped > 0) {
          this.messageService.add({
            severity: 'info',
            summary: 'Synchronisation terminée',
            detail: `${applied} tâche(s) synchronisée(s), ${skipped} tâche(s) ignorée(s) après une modification ou une mise en pause.`,
          });
        } else if (applied > 0) {
          this.messageService.add({
            severity: 'success',
            summary: 'Synchronisation',
            detail: `${applied} tâche(s) synchronisée(s)`,
          });
        } else if (skipped > 0) {
          this.messageService.add({
            severity: 'info',
            summary: 'Synchronisation',
            detail: `${skipped} tâche(s) ignorée(s) après une modification ou une mise en pause`,
          });
        }
      })
    );

    this.sub.add(
      this.householdService.retrieveHousehold().subscribe({
        next: (household) => {
          this.householdMembers = household?.members || [];
          this.selectedAssignee = household?.currentUser || null;

          const selectedHorizon =
            typeof localStorage !== 'undefined'
              ? localStorage.getItem('myTasksHorizon')
              : null;
          if (selectedHorizon != null) {
            this.formGroup.get('displayDuration')?.setValue(selectedHorizon);
          } else {
            this.formGroup.get('displayDuration')?.setValue('MONTH');
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem('myTasksHorizon', 'MONTH');
            }
          }

          this.loadDashboardTasks();
          this.checkForSurpriseThanks();
        },
        error: () => {
          this.loadDashboardTasks();
        },
      })
    );
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
    this.dashboardSub?.unsubscribe();
    this.historySub?.unsubscribe();
  }

  checkForSurpriseThanks() {
    if (this.offlineState.isOffline()) return;
    this.taskService
      .getUnseenThanks()
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
        next: (thanks) => {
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

            this.taskService
              .markThanksAsSeen()
              .pipe(timeout(API_FAST_TIMEOUT_MS))
              .subscribe({ error: () => {} });
          }
        },
        error: () => {},
      });
  }

  sendThankYou(log: OptimisticTaskHistoryDto) {
    if (log.isThanked || log.pendingOffline || log.id <= 0) return;
    if (this.offlineState.isOffline()) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Hors ligne',
        detail: 'Connexion requise pour envoyer un remerciement.',
      });
      return;
    }

    this.taskService
      .sendThankYou(log.id)
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
        next: () => {
          log.isThanked = true;
          this.messageService.add({
            severity: 'success',
            summary: 'Envoyé!',
            detail: 'Votre partenaire a été remercié.',
          });
        },
        error: (err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
          }
        },
      });
  }

  loadDashboardTasks() {
    const horizon = this.formGroup.get('displayDuration')?.value || 'MONTH';
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('myTasksHorizon', horizon);
    }

    this.dashboardSub?.unsubscribe();
    this.dashboardSub = this.taskOfflineService
      .getDashboardTasks(horizon)
      .subscribe({
        next: ({ tasks, fromCache, stale }) => {
          this.isTasksFromCache = fromCache;
          this.isTasksStale = stale;
          this.tasks = [...tasks].sort((a, b) => {
            if (!a.dueDate || !b.dueDate) return 0;
            return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
          });
        },
        error: () => {},
      });

    this.historySub?.unsubscribe();
    this.historySub = this.taskOfflineService.getTodayHistory().subscribe({
      next: ({ history }) => {
        this.todayCompleted = history;
      },
      error: () => {},
    });
  }

  onFrequencySelectChange({ value }: any) {
    this.loadDashboardTasks();
  }

  completeTask(task: Task) {
    if (!task.id) return;
    this.taskOfflineService.completeTask(task).subscribe({
      next: (result) => {
        if (result.mode === 'skipped') {
          this.messageService.add({
            severity: 'info',
            summary: 'Déjà complétée',
            detail: 'Cette tâche avait déjà été complétée.',
          });
        } else {
          confetti({
            particleCount: 150,
            spread: 80,
            origin: { y: 0.6 },
            colors: ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899'],
          });

          this.messageService.add({
            severity: result.mode === 'queued' ? 'info' : 'success',
            summary:
              result.mode === 'queued' ? 'Enregistrée hors ligne' : 'Bravo!',
            detail:
              result.mode === 'queued'
                ? 'Tâche complétée localement. Synchronisation en attente.'
                : 'Tâche complétée!',
          });
        }
        this.loadDashboardTasks();
        this.taskCompleteEmitter.emit(task.id);
      },
      error: () => {
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de compléter la tâche.',
        });
      },
    });
  }

  skipTask(task: Task) {
    if (!task.id) return;
    this.taskOfflineService.skipTask(task).subscribe({
      next: (result) => {
        this.messageService.add({
          severity: 'info',
          summary: result.mode === 'queued' ? 'Ignorée hors ligne' : 'Ignorée',
          detail:
            result.mode === 'queued'
              ? 'Tâche repoussée localement. Synchronisation en attente.'
              : result.mode === 'skipped'
                ? 'Cette tâche avait déjà été traitée.'
                : 'Tâche repoussée à la prochaine date.',
        });
        this.loadDashboardTasks();
      },
      error: () => {
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de reporter la tâche.',
        });
      },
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
        const queued = this.offlineState.isOffline();
        this.messageService.add({
          severity: queued ? 'info' : 'success',
          summary: queued ? 'Enregistrée hors ligne' : 'Procedure Done',
          detail: queued
            ? 'Tâche complétée localement via la procédure. Synchronisation en attente.'
            : 'Task has been completed via procedure.',
        });
        this.loadDashboardTasks();
        if (task.id) {
          this.taskCompleteEmitter.emit(task.id);
        }
      }
    });
  }

  private showOfflineClaimRequiredToast(): void {
    this.messageService.add({
      severity: 'warn',
      summary: 'Hors ligne',
      detail: 'Connexion requise pour prendre ou relâcher une tâche.',
    });
  }

  claimTask(task: Task) {
    if (!task.id) return;
    if (this.offlineState.isOffline()) {
      this.showOfflineClaimRequiredToast();
      return;
    }
    this.taskService
      .claimTask(task.id)
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: 'Réclamée',
            detail: 'Vous avez pris en charge cette tâche pour cette fois !',
          });
          this.loadDashboardTasks();
        },
        error: (err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            this.showOfflineClaimRequiredToast();
            return;
          }
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Impossible de prendre en charge cette tâche.',
          });
        },
      });
  }

  unclaimTask(task: Task) {
    if (!task.id) return;
    if (this.offlineState.isOffline()) {
      this.showOfflineClaimRequiredToast();
      return;
    }
    this.taskService
      .unclaimTask(task.id)
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'info',
            summary: 'Relâchée',
            detail: 'La tâche est de nouveau disponible pour tous.',
          });
          this.loadDashboardTasks();
        },
        error: (err) => {
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            this.showOfflineClaimRequiredToast();
            return;
          }
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Impossible de relâcher cette tâche.',
          });
        },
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
    this.taskOfflineService.completeTask(task, member).subscribe({
      next: (result) => {
        this.holdActionLoading = false;
        this.holdDialogVisible = false;
        this.holdTask = null;
        this.holdSelectedMember = null;

        if (result.mode === 'skipped') {
          this.messageService.add({
            severity: 'info',
            summary: 'Déjà complétée',
            detail: 'Cette tâche avait déjà été complétée.',
          });
        } else {
          confetti({
            particleCount: 150,
            spread: 80,
            origin: { y: 0.6 },
            colors: ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899'],
          });

          this.messageService.add({
            severity: result.mode === 'queued' ? 'info' : 'success',
            summary:
              result.mode === 'queued' ? 'Enregistrée hors ligne' : 'Bravo!',
            detail:
              result.mode === 'queued'
                ? `Tâche complétée localement au nom de ${member.name} (synchronisation en attente).`
                : `Tâche complétée au nom de ${member.name} !`,
          });
        }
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
    if (this.offlineState.isOffline()) {
      this.showOfflineClaimRequiredToast();
      return;
    }

    this.holdActionLoading = true;
    this.taskService
      .claimTask(task.id, member.id)
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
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
        error: (err) => {
          this.holdActionLoading = false;
          if (isTransientNetworkError(err)) {
            this.offlineState.reportOutage();
            this.showOfflineClaimRequiredToast();
            return;
          }
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: `Impossible d'assigner la tâche à ${member.name}.`,
          });
        },
      });
  }
}
