import { CommonModule } from '@angular/common';
import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  selector: 'app-privacy',
  imports: [CommonModule],
  templateUrl: './privacy.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './privacy.component.css',
})
export class PrivacyComponent {
  currentDate = new Date();
  // Centralize your support email
  supportEmail = 'staff.weblead@gmail.com';
}
