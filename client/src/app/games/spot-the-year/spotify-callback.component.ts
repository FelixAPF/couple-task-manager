import { Component, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { filter, firstValueFrom } from 'rxjs';
import { AuthService } from '../../service/auth.service';
import { SpotifyGameService } from './spotify-game.service';

@Component({
  selector: 'app-spotify-callback',
  standalone: true,
  imports: [CommonModule, RouterModule, ButtonModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="min-h-[75vh] flex items-center justify-center p-4">
      <div class="w-full max-w-md rounded-3xl bg-white/95 dark:bg-surface-900/95 border border-surface-200/80 dark:border-surface-800 p-7 text-center shadow-xl">
        @if (!errorMessage) {
          <div class="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-white flex items-center justify-center shadow-lg shadow-emerald-500/25">
            <i class="pi pi-spin pi-spinner text-2xl"></i>
          </div>
          <h2 class="text-xl font-black text-surface-900 dark:text-white m-0 mb-2">
            Connexion Spotify en cours…
          </h2>
          <p class="text-sm text-surface-500 dark:text-surface-400 m-0">
            Sauvegarde sécurisée de votre session pour ne plus avoir à vous reconnecter.
          </p>
        } @else {
          <div class="w-16 h-16 mx-auto mb-4 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-500 flex items-center justify-center">
            <i class="pi pi-exclamation-triangle text-2xl"></i>
          </div>
          <h2 class="text-xl font-black text-surface-900 dark:text-white m-0 mb-2">
            Échec de connexion Spotify
          </h2>
          <p class="text-sm text-rose-600 dark:text-rose-400 m-0 mb-5">
            {{ errorMessage }}
          </p>
          <p-button
            label="Retour à Spot the Year"
            icon="pi pi-arrow-left"
            routerLink="/games/spot-the-year"
            [rounded]="true">
          </p-button>
        }
      </div>
    </div>
  `,
})
export class SpotifyCallbackComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private authService = inject(AuthService);
  private spotifyGameService = inject(SpotifyGameService);

  errorMessage: string | null = null;

  async ngOnInit(): Promise<void> {
    const params = this.route.snapshot.queryParamMap;
    const error = params.get('error');
    const code = params.get('code');

    if (error) {
      this.errorMessage = `Spotify a refusé la connexion : ${error}`;
      return;
    }
    if (!code) {
      this.errorMessage = "Code d'autorisation Spotify manquant.";
      return;
    }

    try {
      await firstValueFrom(this.authService.isLoggedIn$.pipe(filter(Boolean)));
      await this.spotifyGameService.handleWebCallback(code);
      await this.router.navigate(['/games/spot-the-year'], { replaceUrl: true });
    } catch (err: any) {
      this.errorMessage = err?.message || 'Erreur inattendue lors de la connexion Spotify.';
    }
  }
}
