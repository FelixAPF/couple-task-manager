import {
  Component,
  inject,
  OnInit,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { SharedModule } from '../../shared.module';
import { finalize } from 'rxjs';
import { AuthService } from '../../service/auth.service';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { RegisterRequest } from '../../model/auth';
import { TranslateService } from '@ngx-translate/core';

export const passwordMatchValidator: ValidatorFn = (
  control: AbstractControl
): ValidationErrors | null => {
  const password = control.get('password');
  const confirmPassword = control.get('confirmPassword');

  // If controls haven't been initialized yet, or password hasn't been touched, don't validate yet
  if (
    !password ||
    !confirmPassword ||
    !password.value ||
    !confirmPassword.value
  ) {
    return null;
  }

  // Set error on confirmPassword if they don't match
  if (password.value !== confirmPassword.value) {
    confirmPassword.setErrors({
      ...confirmPassword.errors,
      passwordMismatch: true,
    });
    return { passwordMismatch: true }; // Return error at the form group level as well if needed
  } else {
    // Clear the mismatch error if they now match, but preserve other potential errors
    const errors = { ...confirmPassword.errors };
    delete errors['passwordMismatch'];
    confirmPassword.setErrors(Object.keys(errors).length > 0 ? errors : null);
    return null;
  }
};

export const getAge = (dateOfBirth: Date) => {
  const currentDate = new Date();

  const currentYearDifference =
    currentDate.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  return dateOfBirth.getUTCMonth() <= currentDate.getUTCMonth() &&
    dateOfBirth.getUTCDate() <= currentDate.getUTCDate()
    ? currentYearDifference
    : currentYearDifference - 1;
};

export const dateOfBirthValidator: ValidatorFn = (
  control: AbstractControl
): ValidationErrors | null => {
  const dateOfBirth = control.get('birthDay');
  if (!dateOfBirth) return null;

  if (getAge(new Date(dateOfBirth.value)) < 13 || !dateOfBirth.touched) {
    dateOfBirth.setErrors({ age: true });
    return { age: true };
  }
  return {};
};

@Component({
  selector: 'app-register',
  imports: [SharedModule, ReactiveFormsModule],
  templateUrl: './register.component.html',
  styleUrl: './register.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService], // Provide MessageService for this component
})
export class RegisterComponent implements OnInit {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private router = inject(Router);
  private messageService = inject(MessageService);
  private translate = inject(TranslateService);

  isSubmitting = signal(false);
  registerError = signal<string | null>(null);

  get currentLang() {
    return this.translate.currentLang || 'fr';
  }

  // --- Form Definition ---
  registerForm = this.fb.group(
    {
      name: ['', [Validators.required]],
      email: ['', [Validators.required, Validators.email]],
      householdToken: ['', [Validators.required]],
      createNewHousehold: [false],
      birthDay: [null, [Validators.required]],
      newHouseholdName: ['', []], // Add householdName, not required by default
      password: ['', [Validators.required, (control: AbstractControl) => {
        const text = String(control.value ?? '');
        return text.trim() && Array.from(text).length >= 15 && new TextEncoder().encode(text).length <= 72
          ? null : { minlength: true };
      }]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [passwordMatchValidator, dateOfBirthValidator] }
  ); // Apply the custom validator at the group level

  // --- Getters for easier template access ---
  get name() {
    return this.registerForm.get('name');
  }
  get email() {
    return this.registerForm.get('email');
  }
  get householdToken() {
    return this.registerForm.get('householdToken');
  }
  get createNewHousehold() {
    return this.registerForm.get('createNewHousehold');
  } // Added getter
  get newHouseholdName() {
    return this.registerForm.get('newHouseholdName');
  } // Added getter
  get password() {
    return this.registerForm.get('password');
  }
  get birthDay() {
    return this.registerForm.get('birthDay');
  } // Added getter for birthDay
  get confirmPassword() {
    return this.registerForm.get('confirmPassword');
  }

  ngOnInit(): void {
    this.createNewHousehold?.valueChanges.subscribe((isCreatingNew) => {
      this.householdToken?.setValidators(isCreatingNew ? null : Validators.required);
      this.householdToken?.reset('');
      this.newHouseholdName?.setValidators(isCreatingNew ? Validators.required : null);
      this.newHouseholdName?.reset('');
    });

    this.registerForm.valueChanges.subscribe(() => {
      if (this.registerError()) {
        this.registerError.set(null);
      }
    });
  }
  // --- Methods ---
  onSubmit(): void {
    this.registerError.set(null);
    this.registerForm.markAllAsTouched();

    if (this.registerForm.invalid) {
      this.registerError.set(
        this.currentLang === 'en'
          ? 'Please fill in all required fields correctly and ensure passwords match.'
          : 'Veuillez remplir correctement tous les champs requis et vérifier vos mots de passe.'
      );
      return;
    }

    // Exclude confirmPassword before sending to backend
    const { confirmPassword, ...registrationData } =
      this.registerForm.getRawValue();
    if (
      registrationData.email === null ||
      registrationData.password === null ||
      registrationData.name === null ||
      registrationData.birthDay === null
    )
      return;
    const registerRequest: RegisterRequest = {
      name: registrationData.name,
      email: registrationData.email,
      password: registrationData.password,
      birthDay: registrationData.birthDay, // Include birthDay in the request
      newHouseholdName: registrationData.createNewHousehold
        ? registrationData.newHouseholdName
        : null, // Only include if creating a new household
      createNewHousehold: registrationData.createNewHousehold || false,
      householdToken: registrationData.createNewHousehold ? null : registrationData.householdToken?.trim() || null,
    };

    this.isSubmitting.set(true);
    this.authService
      .register(registerRequest)
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary:
              this.currentLang === 'en'
                ? 'Registration submitted'
                : 'Inscription soumise',
            detail:
              this.currentLang === 'en'
                ? 'You can now try signing in.'
                : 'Vous pouvez maintenant essayer de vous connecter.',
            life: 4000,
          });
          this.router.navigate(['/login']);
        },
        error: () => {
          const msg = this.currentLang === 'en'
            ? 'Could not complete registration. Check the information you entered and try again.'
            : 'Impossible de terminer l’inscription. Vérifiez les informations saisies et réessayez.';
          this.registerError.set(msg);
          this.messageService.add({
            severity: 'error',
            summary:
              this.currentLang === 'en'
                ? 'Registration Failed'
                : "Échec de l'inscription",
            detail: msg,
            life: 5000,
          });
        },
      });
  }
}
