import { OfflineStateService } from '../service/offline-state.service';
import {
  Component,
  OnInit,
  OnDestroy,
  ChangeDetectionStrategy,
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { DialogService, DynamicDialogRef } from 'primeng/dynamicdialog';
import { ConfirmationService, MessageService } from 'primeng/api';
import { finalize, Subscription, timeout } from 'rxjs';

// PrimeNG Modules
import { MultiSelectModule } from 'primeng/multiselect';
import { DatePickerModule } from 'primeng/datepicker';

import { SharedModule } from '../shared.module';
import { CreateTaskDialogComponent } from './create-task-dialog/create-task-dialog.component';
import { TaskService } from '../service/task-service.service';
import { HouseholdService } from '../service/household.service';
import { TaskGroupService, TaskGroup } from '../service/task-group.service';
import { Task } from '../model/task';
import { HouseholdMember } from '../model/household';
import { FrequencyPipe } from '../shared/pipes/frequency-pipe';
import { RoomPipe } from '../shared/pipes/room-pipe';
import { DialogModule } from 'primeng/dialog';
import { TaskHistoryComponent } from './task-history/task-history.component';
import { montrealDate } from '../utils/task-activity';

type ActivityMode = NonNullable<Task['activityMode']>;
type ActivityFilter = 'ALL' | 'ACTIVE' | 'PAUSED';

interface AnnualDate {
  month: number;
  day: number;
}

interface RoomGroup {
  room: string;
  tasks: Task[];
}

@Component({
  selector: 'app-tasks',
  standalone: true,
  imports: [
    SharedModule,
    FormsModule,
    FrequencyPipe,
    RoomPipe,
    MultiSelectModule,
    DatePickerModule,
    DialogModule,
    TaskHistoryComponent,
  ],
  templateUrl: './tasks.component.html',
  styleUrls: ['./tasks.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [ConfirmationService, MessageService, DialogService],
})
export class TasksComponent implements OnInit, OnDestroy {
  allTasks: Task[] = [];
  loadingTasks = false;
  libraryError = false;
  supportsActivity = false;
  private libraryRequest?: Subscription;
  groupedTasks: RoomGroup[] = [];
  inactiveGroups: RoomGroup[] = [];
  inactiveCount = 0;
  householdMembers: HouseholdMember[] = [];
  taskSearchTerm: string = '';
  filteredCount: number = 0;

  activityFilter: ActivityFilter = 'ALL';
  showActivityDialog = false;
  activityTaskIds: number[] = [];
  activityTitle = '';
  activityMode: ActivityMode = 'DISABLED';
  pauseStart = '';
  resumeOn = '';
  annualStart: AnnualDate = { month: 11, day: 1 };
  annualResume: AnnualDate = { month: 5, day: 1 };
  savingActivity = false;
  activityError = '';
  readonly months = Array.from({ length: 12 }, (_, index) => ({
    value: index + 1,
    label: new Intl.DateTimeFormat('fr-CA', { month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2000, index, 1))),
  }));

  // Macros / Task Group State
  groups: TaskGroup[] = [];
  showGroupDialog: boolean = false;
  isEditGroupMode: boolean = false;
  editingGroupId: number | null = null;
  newGroupName: string = '';
  selectedTaskIdsForGroup: number[] = [];

  showHistoryDialog: boolean = false;
  selectedTaskIdForHistory: number | null = null;
  selectedTaskTitleForHistory: string = '';

  showTriggerDialog: boolean = false;
  selectedGroupToTrigger: TaskGroup | null = null;
  triggerDate: Date = new Date();

  ref: DynamicDialogRef | null;
  subscription: Subscription = new Subscription();

  constructor(
    private offlineState: OfflineStateService,
    private taskService: TaskService,
    private householdService: HouseholdService,
    private taskGroupService: TaskGroupService,
    public dialogService: DialogService,
    private confirmationService: ConfirmationService,
    private messageService: MessageService
  ) {}

  ngOnInit(): void {
    this.subscription.add(
      this.householdService.household$.subscribe((h) => {
        if (h) this.householdMembers = h.members;
      })
    );
    this.subscription.add(this.offlineState.online$.subscribe(() => {
      this.loadTasks();
      this.loadGroups();
    }));
    this.loadTasks();
    this.loadGroups();
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
    if (this.ref) this.ref.close();
  }

  // --- Task Library Logic ---
  openTaskHistory(task: Task, event: Event) {
    event.stopPropagation(); // Prevents card actions from conflicting
    if (task.id) {
      this.selectedTaskIdForHistory = task.id;
      this.selectedTaskTitleForHistory = task.title || '';
      this.showHistoryDialog = true;
    }
  }

  loadTasks() {
    this.libraryRequest?.unsubscribe();
    this.loadingTasks = true;
    this.libraryError = false;
    this.libraryRequest = this.taskService.getTaskLibrary()
      .pipe(timeout(10000), finalize(() => this.loadingTasks = false))
      .subscribe({
        next: (tasks) => {
          this.allTasks = tasks;
          this.supportsActivity = tasks.some(task => task.activityMode != null);
          if (!this.supportsActivity) this.activityFilter = 'ALL';
          this.filterTasks();
        },
        error: () => this.libraryError = true,
      });
    this.subscription.add(this.libraryRequest);
  }

  filterTasks() {
    let tasksToGroup = this.allTasks;

    if (this.taskSearchTerm) {
      const term = this.taskSearchTerm.toLowerCase();
      tasksToGroup = this.allTasks.filter(
        (t) =>
          (t.title && t.title.toLowerCase().includes(term)) ||
          (t.description && t.description.toLowerCase().includes(term))
      );
    }

    if (this.activityFilter !== 'ALL') {
      tasksToGroup = tasksToGroup.filter((task) =>
        this.activityFilter === 'PAUSED' ? task.active === false : task.active !== false
      );
    }

    this.filteredCount = tasksToGroup.length;

    const inactive = tasksToGroup.filter(task => task.active === false);
    this.inactiveCount = inactive.length;
    this.inactiveGroups = this.groupByRoom(inactive);
    this.groupedTasks = this.groupByRoom(tasksToGroup.filter(task => task.active !== false));
  }

  private groupByRoom(tasks: Task[]): RoomGroup[] {
    const groups: { [key: string]: Task[] } = {};
    tasks.forEach((task) => {
      const roomKey = task.room || 'OTHER';
      if (!groups[roomKey]) {
        groups[roomKey] = [];
      }
      groups[roomKey].push(task);
    });

    return Object.keys(groups)
      .map((room) => ({
        room,
        tasks: groups[room],
      }))
      .sort((a, b) => a.room.localeCompare(b.room));
  }

  openActivityDialog(task?: Task, group?: TaskGroup, resume = false): void {
    if (!this.supportsActivity || (task && task.id == null)) return;

    this.activityTaskIds = task ? [task.id!] : group ? group.tasks.map(({ id }) => id) : [];
    this.activityTitle = task?.title ?? group?.name ?? '';
    this.activityMode = resume ? 'ENABLED' : task?.activityMode && task.activityMode !== 'ENABLED'
      ? task.activityMode
      : 'DISABLED';
    this.pauseStart = task?.activityMode === 'PERIOD' ? task.pauseStart ?? '' : '';
    this.resumeOn = task?.activityMode === 'PERIOD' ? task.resumeOn ?? '' : '';
    this.annualStart = this.readAnnualDate(task?.activityMode === 'ANNUAL' ? task.pauseStart : null, 11);
    this.annualResume = this.readAnnualDate(task?.activityMode === 'ANNUAL' ? task.resumeOn : null, 5);
    this.activityError = '';
    this.showActivityDialog = true;
  }

  activityLabel(task: Task): string {
    if (task.active === false) {
      return task.activityMode === 'DISABLED' ? 'Désactivée' : 'En pause';
    }
    if (task.activityMode === 'ANNUAL') return 'Pause saisonnière';
    if (task.activityMode === 'PERIOD' && task.pauseStart && task.pauseStart > montrealDate()) {
      return 'Pause prévue';
    }
    return 'Active';
  }

  activityDates(task: Task): string {
    if (!task.pauseStart || !task.resumeOn) return '';
    const annual = task.activityMode === 'ANNUAL';
    if (!annual && task.activityMode !== 'PERIOD') return '';
    if (!annual && task.active !== false && task.resumeOn <= montrealDate()) {
      return `Reprise le ${this.displayDate(task.resumeOn, false)}`;
    }
    const start = this.displayDate(task.pauseStart, annual);
    const resume = this.displayDate(task.resumeOn, annual);
    return `Pause dès le ${start} · Reprise le ${resume}${annual ? ' · Chaque année' : ''}`;
  }

  daysInMonth(date: AnnualDate): number[] {
    const count = new Date(Date.UTC(2001, date.month, 0)).getUTCDate();
    return Array.from({ length: count }, (_, index) => index + 1);
  }

  setAnnualMonth(date: AnnualDate, month: number): void {
    date.month = month;
    date.day = Math.min(date.day, this.daysInMonth(date).length);
  }

  saveActivity(): void {
    if (!this.supportsActivity || !this.activityTaskIds.length || this.savingActivity) return;
    this.activityError = '';
    let start: string | null = null;
    let resume: string | null = null;

    if (this.activityMode === 'PERIOD') {
      start = this.pauseStart || montrealDate();
      resume = this.resumeOn;
      if (!resume || resume <= start || resume <= montrealDate()) {
        this.activityError = 'Choisissez une date de reprise future, après le début de la pause.';
        return;
      }
    } else if (this.activityMode === 'ANNUAL') {
      start = this.annualIsoDate(this.annualStart);
      resume = this.annualIsoDate(this.annualResume);
      if (start === resume) {
        this.activityError = 'Choisissez deux jours distincts pour le début de la pause et la reprise.';
        return;
      }
    }

    this.savingActivity = true;
    this.subscription.add(
      this.taskService.setActivity(this.activityTaskIds, this.activityMode, start, resume)
        .pipe(timeout(10000), finalize(() => this.savingActivity = false))
        .subscribe({
          next: (tasks) => {
            const changes = new Map(tasks.map((task) => [task.id, task]));
            this.allTasks = this.allTasks.map((task) => changes.get(task.id) ?? task);
            this.filterTasks();
            this.showActivityDialog = false;
            this.messageService.add({ severity: 'success', summary: 'Disponibilité enregistrée' });
          },
          error: () => {
            this.activityError = 'Impossible d’enregistrer la disponibilité. Réessayez.';
          },
        })
    );
  }

  private annualIsoDate(date: AnnualDate): string {
    return `2001-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
  }

  private readAnnualDate(value: string | null | undefined, fallbackMonth: number): AnnualDate {
    return value
      ? { month: Number(value.slice(5, 7)), day: Number(value.slice(8, 10)) }
      : { month: fallbackMonth, day: 1 };
  }

  private displayDate(value: string, annual: boolean): string {
    return new Intl.DateTimeFormat('fr-CA', {
      day: 'numeric',
      month: 'short',
      year: annual ? undefined : 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${value}T00:00:00Z`));
  }

  deleteGlobalTask(task: Task, event: Event) {
    event.stopPropagation();
    this.confirmationService.confirm({
      target: event.target as EventTarget,
      message: `Voulez-vous vraiment supprimer "${task.title}"?`,
      header: 'Supprimer la tâche',
      icon: 'pi pi-exclamation-triangle',
      acceptButtonStyleClass: 'p-button-danger p-button-text',
      rejectButtonStyleClass: 'p-button-text p-button-text',
      accept: () => {
        if (task.id) {
          this.taskService.deleteTask(task.id).subscribe(() => {
            this.loadTasks();
            this.loadGroups();
            this.messageService.add({
              severity: 'success',
              summary: 'Supprimée',
              detail: 'Tâche retirée',
            });
          });
        }
      },
    });
  }

  openCreateTaskDialog() {
    this.ref = this.dialogService.open(CreateTaskDialogComponent, {
      header: 'Créer une nouvelle tâche',
      width: '500px',
      breakpoints: { '640px': '95vw' },
      contentStyle: { 'max-height': '75vh', overflow: 'auto' },
      baseZIndex: 10000,
      modal: true,
      dismissableMask: true,
    });

    this.ref?.onClose.subscribe((task: any) => {
      if (task) {
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Tâche créée!',
        });
        this.loadTasks();
      }
    });
  }

  openEditTaskDialog(task: Task, event: Event) {
    event.stopPropagation();
    this.ref = this.dialogService.open(CreateTaskDialogComponent, {
      header: 'Modifier la tâche',
      width: '500px',
      breakpoints: { '640px': '95vw' },
      contentStyle: { 'max-height': '75vh', overflow: 'auto' },
      baseZIndex: 10000,
      modal: true,
      dismissableMask: true,
      data: { task: task },
    });

    this.ref?.onClose.subscribe((result: any) => {
      if (result) {
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: 'Tâche mise à jour!',
        });
        this.loadTasks();
        this.loadGroups();
      }
    });
  }

  // --- Macro / Task Group Logic ---

  loadGroups() {
    this.taskGroupService
      .getGroups()
      .subscribe((groups) => (this.groups = groups));
  }

  openCreateGroup() {
    this.isEditGroupMode = false;
    this.editingGroupId = null;
    this.newGroupName = '';
    this.selectedTaskIdsForGroup = [];
    this.showGroupDialog = true;
  }

  openEditGroup(group: TaskGroup) {
    this.isEditGroupMode = true;
    this.editingGroupId = group.id!;
    this.newGroupName = group.name;
    this.selectedTaskIdsForGroup = group.tasks.map((t) => t.id);
    this.showGroupDialog = true;
  }

  saveGroup() {
    if (this.isEditGroupMode && this.editingGroupId) {
      this.taskGroupService
        .updateGroup(
          this.editingGroupId,
          this.newGroupName,
          this.selectedTaskIdsForGroup
        )
        .subscribe(() => {
          this.showGroupDialog = false;
          this.loadGroups();
          this.messageService.add({
            severity: 'success',
            summary: 'Mis à jour',
            detail: 'Macro mise à jour avec succès',
          });
        });
    } else {
      this.taskGroupService
        .createGroup(this.newGroupName, this.selectedTaskIdsForGroup)
        .subscribe(() => {
          this.showGroupDialog = false;
          this.loadGroups();
          this.messageService.add({
            severity: 'success',
            summary: 'Créé',
            detail: 'Macro créée avec succès',
          });
        });
    }
  }

  deleteGroup(id: number) {
    this.confirmationService.confirm({
      message:
        'Voulez-vous supprimer cette macro ? (Les tâches ne seront pas supprimées)',
      header: 'Confirmation',
      icon: 'pi pi-info-circle',
      accept: () => {
        this.taskGroupService
          .deleteGroup(id)
          .subscribe(() => this.loadGroups());
      },
    });
  }

  openTriggerDialog(group: TaskGroup) {
    this.selectedGroupToTrigger = group;
    this.triggerDate = new Date();
    this.showTriggerDialog = true;
  }

  triggerGroup() {
    if (!this.selectedGroupToTrigger || !this.selectedGroupToTrigger.id) return;

    this.taskGroupService
      .triggerGroup(this.selectedGroupToTrigger.id, this.triggerDate)
      .subscribe(() => {
        this.showTriggerDialog = false;
        this.loadTasks();
        this.messageService.add({
          severity: 'success',
          summary: 'Déclenché!',
          detail: 'Seules les tâches actives ont été reprogrammées.',
        });
      });
  }
}
