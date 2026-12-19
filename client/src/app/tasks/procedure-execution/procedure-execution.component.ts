import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { DynamicDialogRef, DynamicDialogConfig } from 'primeng/dynamicdialog';
import { TaskOfflineService } from '../../service/task-offline.service';
import { HouseholdMember } from '../../model/household';
import { Task } from '../../model/task';
import { ProcedureStep } from '../../model/procedure';

interface ExecutableStep extends ProcedureStep {
  state: 'IDLE' | 'PROCESSING' | 'COMPLETED';
}

@Component({
  selector: 'app-procedure-execution',
  standalone: true,
  imports: [CommonModule, ButtonModule],
  templateUrl: './procedure-execution.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./procedure-execution.component.css'],
})
export class ProcedureExecutionComponent implements OnInit {
  task!: Task;
  assigneeId!: number;
  steps: ExecutableStep[] = [];
  currentStepIndex: number = 0;
  isFinished: boolean = false;

  constructor(
    private ref: DynamicDialogRef,
    private config: DynamicDialogConfig,
    private taskOfflineService: TaskOfflineService
  ) {}

  ngOnInit() {
    this.task = this.config.data.task;
    this.assigneeId = this.config.data.assigneeId;

    if (this.task?.procedure?.steps) {
      this.steps = [...this.task.procedure.steps]
        .sort((a, b) => a.stepOrder - b.stepOrder)
        .map((s) => ({ ...s, state: 'IDLE' }));
    }
  }

  completeCurrentStep() {
    if (this.currentStepIndex >= this.steps.length) return;

    const step = this.steps[this.currentStepIndex];
    step.state = 'PROCESSING';

    setTimeout(() => {
      step.state = 'COMPLETED';

      setTimeout(() => {
        this.currentStepIndex++;
        if (this.currentStepIndex >= this.steps.length) {
          this.finalizeTask();
        }
      }, 1400);
    }, 600);
  }

  finalizeTask() {
    if (!this.task?.id) return;
    this.isFinished = true;
    const targetMember =
      this.assigneeId != null
        ? ({ id: this.assigneeId } as HouseholdMember)
        : null;
    this.taskOfflineService.completeTask(this.task, targetMember).subscribe({
      next: () => {},
      error: (err) => {
        console.error('Error completing task via procedure', err);
      },
    });
  }

  close() {
    this.ref.close(this.isFinished);
  }

  cancel() {
    this.ref.close(false);
  }
}
