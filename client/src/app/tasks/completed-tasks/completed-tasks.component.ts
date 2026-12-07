import {
  Component,
  Input,
  OnInit,
  ChangeDetectionStrategy,
} from '@angular/core';
import { TaskAssignmentDto } from '../../model/task-period';
import { SharedModule } from '../../shared.module';

@Component({
  selector: 'app-completed-tasks',
  imports: [SharedModule],
  templateUrl: './completed-tasks.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './completed-tasks.component.css',
})
export class CompletedTasksComponent implements OnInit {
  @Input() completedDate: Date = new Date();
  @Input() taskAssignments: TaskAssignmentDto[] = [];

  constructor() {}

  ngOnInit() {}
}
