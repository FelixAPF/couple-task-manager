import { Directive, HostListener, input, OnDestroy, output } from '@angular/core';

@Directive({
  selector: '[appHoldClick]',
  standalone: true,
})
export class HoldClickDirective implements OnDestroy {
  holdTime = input<number>(450);
  onHold = output<void>();

  private timeoutId: ReturnType<typeof setTimeout> | null = null;
  private startX = 0;
  private startY = 0;
  private lastTouchAt = 0;
  private holdTriggered = false;

  @HostListener('touchstart', ['$event'])
  onTouchStart(event: TouchEvent): void {
    this.lastTouchAt = Date.now();
    if (this.isInteractiveTarget(event.target)) {
      return;
    }
    const touch = event.touches?.[0];
    this.startX = touch ? touch.clientX : 0;
    this.startY = touch ? touch.clientY : 0;
    this.startTimer();
  }

  @HostListener('touchmove', ['$event'])
  onTouchMove(event: TouchEvent): void {
    if (!this.timeoutId) return;
    const touch = event.touches?.[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - this.startX);
    const dy = Math.abs(touch.clientY - this.startY);
    if (dx > 10 || dy > 10) {
      this.cancelTimeout();
    }
  }

  @HostListener('mousedown', ['$event'])
  onMouseDown(event: MouseEvent): void {
    // Skip synthetic mouse events fired right after touch gestures
    if (Date.now() - this.lastTouchAt < 600 || event.button !== 0) {
      return;
    }
    if (this.isInteractiveTarget(event.target)) {
      return;
    }
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.startTimer();
  }

  @HostListener('mousemove', ['$event'])
  onMouseMove(event: MouseEvent): void {
    if (!this.timeoutId) return;
    const dx = Math.abs(event.clientX - this.startX);
    const dy = Math.abs(event.clientY - this.startY);
    if (dx > 10 || dy > 10) {
      this.cancelTimeout();
    }
  }

  @HostListener('mouseup')
  @HostListener('mouseleave')
  @HostListener('touchend')
  @HostListener('touchcancel')
  onRelease(): void {
    this.cancelTimeout();
  }

  @HostListener('contextmenu', ['$event'])
  onContextMenu(event: Event): void {
    if (this.holdTriggered) {
      event.preventDefault();
      this.holdTriggered = false;
    }
  }

  ngOnDestroy(): void {
    this.cancelTimeout();
  }

  private startTimer(): void {
    this.cancelTimeout();
    this.holdTriggered = false;
    this.timeoutId = setTimeout(() => {
      this.timeoutId = null;
      this.holdTriggered = true;
      this.onHold.emit();
    }, this.holdTime());
  }

  private cancelTimeout(): void {
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('button, a, input, select, textarea, p-button, [role="button"]'));
  }
}
