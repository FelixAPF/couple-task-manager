import {
  Component,
  inject,
  OnInit,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { finalize } from 'rxjs';
import { AUTH_SERVER_KEY, AuthService } from '../../service/auth.service';
import { AuthRequest } from '../../model/auth';
import { SharedModule } from '../../shared.module';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import { PushNotificationService } from '../../service/push.notification.service';
import { Capacitor } from '@capacitor/core';
import { TranslateService } from '@ngx-translate/core';

@Component({
  selector: 'app-login',
  imports: [SharedModule, ReactiveFormsModule],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class LoginComponent implements OnInit {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private router = inject(Router);
  private messageService = inject(MessageService);
  private route = inject(ActivatedRoute);
  private pushService = inject(PushNotificationService);
  private translate = inject(TranslateService);

  loginForm = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  isSubmitting = signal(false);
  loginError = signal<string | null>(null);
  sessionExpiredBanner = signal(false);

  isBiometricAvailable = false;
  hasSavedCredentials = false;

  get email() {
    return this.loginForm.get('email');
  }
  get password() {
    return this.loginForm.get('password');
  }
  get currentLang() {
    return this.translate.currentLang || 'fr';
  }

  async ngOnInit() {
    this.route.queryParams.subscribe((params) => {
      if (params['sessionExpired'] === 'true') {
        this.sessionExpiredBanner.set(true);
        this.messageService.add({
          severity: 'warn',
          summary: this.currentLang === 'en' ? 'Session expired' : 'Déconnexion',
          detail:
            this.currentLang === 'en'
              ? 'Your session has expired. Please sign in again.'
              : 'Votre session a expiré, veuillez vous reconnecter.',
          life: 4000,
        });
      } else {
        this.sessionExpiredBanner.set(false);
      }
    });

    this.loginForm.valueChanges.subscribe(() => {
      if (this.loginError()) {
        this.loginError.set(null);
      }
    });

    if (Capacitor.isNativePlatform()) {
      try {
        const result = await NativeBiometric.isAvailable();
        this.isBiometricAvailable = result.isAvailable;

        if (this.isBiometricAvailable) {
          const creds = await NativeBiometric.getCredentials({
            server: AUTH_SERVER_KEY,
          });
          if (creds && creds.username) {
            this.hasSavedCredentials = true;
          }
        }
      } catch {
        this.hasSavedCredentials = false;
      }
    }
  }

  onSubmit(): void {
    this.loginError.set(null);
    this.loginForm.markAllAsTouched();

    if (this.loginForm.invalid) {
      const validationMsg =
        this.currentLang === 'en'
          ? 'Please enter a valid email and password.'
          : 'Veuillez entrer un courriel et un mot de passe valides.';
      this.loginError.set(validationMsg);
      return;
    }

    const credentials = this.loginForm.getRawValue();
    if (!credentials.email || !credentials.password) return;

    const authRequest: AuthRequest = {
      email: credentials.email.trim(),
      password: credentials.password,
    };

    this.executeLogin(authRequest);
  }

  async loginWithBiometric() {
    this.loginError.set(null);
    try {
      await NativeBiometric.verifyIdentity({
        reason: this.currentLang === 'en' ? 'Log in' : 'Connectez-vous',
        title: this.currentLang === 'en' ? 'Quick Login' : 'Connexion Rapide',
        subtitle:
          this.currentLang === 'en'
            ? 'Use your biometrics'
            : 'Utilisez votre biométrie',
      });

      const creds = await NativeBiometric.getCredentials({
        server: AUTH_SERVER_KEY,
      });

      this.loginForm.patchValue({
        email: creds.username,
        password: creds.password,
      });

      this.executeLogin({
        email: creds.username,
        password: creds.password,
      });
    } catch (error) {
      console.log('Biometric verification failed or cancelled by user', error);
    }
  }

  private executeLogin(authRequest: AuthRequest): void {
    this.isSubmitting.set(true);
    this.authService
      .login(authRequest)
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: () => {
          this.sessionExpiredBanner.set(false);
          this.pushService.sendTokenToBackend();

          if (this.isBiometricAvailable) {
            NativeBiometric.setCredentials({
              username: authRequest.email,
              password: authRequest.password,
              server: AUTH_SERVER_KEY,
            }).catch((err) =>
              console.error('Failed to save biometric creds', err)
            );
          }

          const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
          const returnPath = returnUrl?.split(/[?#]/, 1)[0];
          const internalUrl = returnPath && /^\/(?![\/\\])/.test(returnPath) &&
            !/[\\\u0000-\u001f\u007f]|%2f|%5c/i.test(returnPath);
          this.router.navigateByUrl(internalUrl && returnUrl ? returnUrl : '/dashboard');
        },
        error: (err) => {
          const errorMessage = this.resolveLoginErrorMessage(err);
          this.loginError.set(errorMessage);
          this.messageService.add({
            severity: 'error',
            summary:
              this.currentLang === 'en'
                ? 'Sign in failed'
                : 'Échec de connexion',
            detail: errorMessage,
            life: 4500,
          });
        },
      });
  }

  private resolveLoginErrorMessage(err: any): string {
    const isEn = this.currentLang === 'en';
    const status = err?.status;

    if (status === 401 || status === 403) {
      return isEn
        ? 'Invalid email or password.'
        : 'Courriel ou mot de passe incorrect.';
    }
    if (status === 429) {
      return isEn
        ? 'Too many sign-in attempts. Please try again in a minute.'
        : 'Trop de tentatives de connexion. Réessayez dans une minute.';
    }
    if (status === 0) {
      return isEn
        ? 'Unable to reach the server. Check your internet connection.'
        : 'Impossible de joindre le serveur. Vérifiez votre connexion.';
    }
    if (status >= 500) {
      return isEn
        ? 'Temporary server error. Please try again in a moment.'
        : 'Erreur temporaire du serveur. Veuillez réessayer dans un moment.';
    }

    return (
      err?.error?.message ||
      (isEn
        ? 'Unable to sign in. Please check your credentials.'
        : 'Impossible de se connecter. Vérifiez vos identifiants.')
    );
  }
}
