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
      householdToken: ['', []],
      createNewHousehold: [false],
      birthDay: [null, [Validators.required]],
      newHouseholdName: ['', []], // Add householdName, not required by default
      password: ['', [Validators.required, Validators.minLength(6)]], // Add minLength or other password rules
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
    // Dynamically update validators based on createNewHousehold changes
    this.createNewHousehold?.valueChanges.subscribe((isCreatingNew) => {
      if (isCreatingNew) {
        // Clear token validation/value
        this.householdToken?.clearValidators();
        this.householdToken?.setValue('');
        // Add householdName validation
        this.newHouseholdName?.setValidators([Validators.required]);
      } else {
        // Add token validation
        this.householdToken?.setValidators([Validators.required]);
        // Clear householdName validation/value
        this.newHouseholdName?.clearValidators();
        this.newHouseholdName?.setValue('');
      }
      // Trigger re-validation for both fields
      this.householdToken?.updateValueAndValidity();
      this.newHouseholdName?.updateValueAndValidity();
    });

    // Set initial validator states based on default value
    this.updateInitialValidators();

    this.registerForm.valueChanges.subscribe(() => {
      if (this.registerError()) {
        this.registerError.set(null);
      }
    });
  }
  updateInitialValidators() {
    if (!this.createNewHousehold?.value) {
      this.householdToken?.setValidators([Validators.required]);
      this.newHouseholdName?.clearValidators();
    } else {
      this.householdToken?.clearValidators();
      this.newHouseholdName?.setValidators([Validators.required]);
    }
    this.householdToken?.updateValueAndValidity();
    this.newHouseholdName?.updateValueAndValidity();
  }

  // --- Methods ---
  onSubmit(): void {
    this.registerError.set(null);
    this.registerForm.markAllAsTouched();

    if (!this.createNewHousehold?.value && !this.householdToken?.value) {
      // Manually set error on the control for UI feedback
      this.householdToken?.setErrors({
        ...this.householdToken?.errors,
        required: true,
      });
      this.registerError.set(
        this.currentLang === 'en'
          ? 'Household Token is required if you are not creating a new household.'
          : "La clé d'invitation est requise si vous ne créez pas un nouveau domicile."
      );
      return; // Stop submission
    } else if (!this.createNewHousehold?.value && this.householdToken?.value) {
      // If token has value and not creating new, ensure 'required' error is removed if it was manually set
      const errors = { ...this.householdToken?.errors };
      delete errors['required'];
      this.householdToken?.setErrors(
        Object.keys(errors).length > 0 ? errors : null
      );
    }

    // Check overall form validity *after* conditional check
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
      householdToken: registrationData.createNewHousehold
        ? null
        : registrationData.householdToken, // Only include if not creating a new household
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
                ? 'Registration Successful'
                : 'Inscription réussie',
            detail:
              this.currentLang === 'en'
                ? 'Account created! Please login.'
                : 'Compte créé ! Vous pouvez maintenant vous connecter.',
            life: 4000,
          });
          this.router.navigate(['/login']);
        },
        error: (err) => {
          console.error('Registration failed:', err);
          const msg =
            err?.error?.message ||
            (this.currentLang === 'en'
              ? 'Could not create account. Please try again.'
              : 'Impossible de créer le compte. Veuillez réessayer.');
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
