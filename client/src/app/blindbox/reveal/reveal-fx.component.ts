import {
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  ViewChild,
  inject,
} from '@angular/core';
import type { CardEffectType } from '../../model/blind-box.model';
import type { RevealTier } from '../../utils/blindbox-tier.utils';
import { durationMs } from './effect-library';
import { createRenderer } from './renderer';

@Component({
  selector: 'app-reveal-fx',
  template: '<canvas #surface aria-hidden="true"></canvas>',
  styles: [
    `
      :host {
        position: absolute;
        width: 214.286%;
        aspect-ratio: 1;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        pointer-events: none;
        z-index: 4;
      }
      canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
    `,
  ],
})
export class RevealFxComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input({ required: true }) effects: CardEffectType[] = [];
  @Input({ required: true }) tier: RevealTier = 3;
  @Input() accent = '#f8c977';
  @Input() preview = false;
  @Input() still = false;
  @Input() replay = 0;
  @ViewChild('surface') private surface?: ElementRef<HTMLCanvasElement>;
  private zone = inject(NgZone);
  private frame = 0;

  ngAfterViewInit() {
    this.start();
  }
  ngOnChanges() {
    if (this.surface) this.start();
  }
  ngOnDestroy() {
    cancelAnimationFrame(this.frame);
  }

  private start() {
    cancelAnimationFrame(this.frame);
    const canvas = this.surface!.nativeElement;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    // Bounded raster size and one clock for both layers, even on high-DPI phones.
    canvas.width = canvas.height = Math.min(
      960,
      Math.max(600, Math.round(canvas.clientWidth * devicePixelRatio))
    );
    const paint = createRenderer(canvas, this.tier, this.effects, this.accent);
    if (!paint) return;
    const duration = durationMs(this.tier);
    this.zone.runOutsideAngular(() => {
      const start = performance.now();
      let last = -Infinity;
      const tick = (now: number) => {
        const elapsed = Math.max(0, now - start);
        if (this.still || motion.matches) {
          if (this.preview) paint(0.4, 1.2);
          else canvas.style.opacity = '0';
          return;
        }
        // Leave previews on a fully drawn frame without fading out and flashing back.
        const progress = Math.min(1, elapsed / duration);
        if (progress === 1 || now - last >= 1000 / 30 - 1) {
          paint(this.preview ? 0.6 * progress : progress, progress * duration / 1000);
          last = now;
        }
        if (progress < 1) this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    });
  }
}
