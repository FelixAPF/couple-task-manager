import { Component, Input, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { isVideoSource, recipeSource } from './recipe-source';

@Component({
  selector: 'app-recipe-source-link',
  standalone: true,
  template: `
    @if (url) {
      <a [href]="url.href" target="_blank" rel="noopener noreferrer" (click)="open($event)"
        class="flex items-center gap-3 rounded-xl px-3 py-2.5 no-underline bg-primary-50 hover:bg-primary-100 dark:bg-primary-900/30 dark:hover:bg-primary-900/50 text-primary-700 dark:text-primary-200">
        <i [class]="video ? 'pi pi-play-circle text-xl' : 'pi pi-link text-lg'" aria-hidden="true"></i>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold">{{ video ? 'Voir la vidéo' : 'Voir la recette originale' }}</span>
          <span class="block truncate text-xs text-surface-600 dark:text-surface-300">{{ host }}</span>
        </span>
        <i class="pi pi-external-link text-xs" aria-hidden="true"></i>
      </a>
      @if (failed()) {
        <small role="alert">Impossible d’ouvrir le lien. Appuyez longuement pour le copier.</small>
      }
    }
  `,
})
export class RecipeSourceLinkComponent {
  url: URL | null = null;
  video = false;
  host = '';
  readonly failed = signal(false);

  @Input() set source(value: string | null | undefined) {
    this.url = recipeSource(value);
    this.host = this.url?.hostname.replace(/^www\./, '') ?? '';
    this.video = isVideoSource(this.host);
    this.failed.set(false);
  }

  async open(event: MouseEvent): Promise<void> {
    event.stopPropagation();
    if (!this.url || !Capacitor.isNativePlatform()) return;
    event.preventDefault();
    this.failed.set(false);
    try {
      await Browser.open({ url: this.url.href });
    } catch {
      this.failed.set(true);
    }
  }
}
