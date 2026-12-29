import { Component, Directive, ElementRef, EventEmitter, Input, Output, inject } from '@angular/core';
import { CardCrop } from '../model/blind-box.model';

export const DEFAULT_CROP: Readonly<CardCrop> = { zoom: 1, offsetX: 50, offsetY: 0 };

export function sameCrop(a: CardCrop | null | undefined, b: CardCrop | null | undefined): boolean {
  const left = a ?? DEFAULT_CROP, right = b ?? DEFAULT_CROP;
  return !!left.fit === !!right.fit && left.zoom === right.zoom && left.offsetX === right.offsetX && left.offsetY === right.offsetY;
}

// Anchor both cover and zoom at the same point, even in a differently sized thumbnail.
// Individual scale leaves the pack-opening transform animations intact.
@Directive({
  selector: 'img[cardCrop]',
  host: {
    '[style.object-fit]': "cardCrop?.fit ? 'contain' : 'cover'",
    '[style.object-position]': 'anchor',
    '[style.transform-origin]': 'anchor',
    '[style.scale]': 'zoom',
  },
})
export class CardCropDirective {
  @Input() cardCrop?: CardCrop | null;

  get anchor(): string {
    const crop = this.cardCrop ?? DEFAULT_CROP;
    return crop.offsetX + '% ' + crop.offsetY + '%';
  }

  get zoom(): number | null {
    return this.cardCrop && this.cardCrop.zoom !== 1 ? this.cardCrop.zoom : null;
  }
}

export function draggedOffset(start: number, distance: number, overflow: number): number {
  return Math.abs(overflow) <= 1 ? start : Math.max(0, Math.min(100, Math.round(start - distance * 100 / overflow)));
}

@Directive({
  selector: '[cropSurface]',
  host: {
    '(pointerdown)': 'start($event)',
    '(pointermove)': 'move($event)',
    '(pointerup)': 'stop($event)',
    '(pointercancel)': 'stop($event)',
    '(lostpointercapture)': 'stop($event)',
  },
})
export class CropSurfaceDirective {
  @Input({ required: true }) cropSurface!: CardCrop;
  @Output() cropMoved = new EventEmitter<CardCrop>();
  private readonly stage = inject(ElementRef<HTMLElement>).nativeElement;
  private drag?: {
    id: number; startX: number; startY: number; offsetX: number; offsetY: number;
    overflowX: number; overflowY: number;
  };

  start(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) return;
    const image = this.stage.querySelector('img');
    if (!image?.naturalWidth || !image.naturalHeight) return;
    const { clientWidth: width, clientHeight: height } = this.stage;
    const { zoom, offsetX, offsetY } = this.cropSurface;
    // When fitting the entire image, spare space reverses the pan direction.
    const size = this.cropSurface.fit ? Math.min : Math.max;
    const scale = size(width / image.naturalWidth, height / image.naturalHeight) * zoom;
    this.drag = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY, offsetX, offsetY,
      overflowX: image.naturalWidth * scale - width,
      overflowY: image.naturalHeight * scale - height,
    };
    this.stage.setPointerCapture(event.pointerId);
  }

  move(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    const next = {
      fit: this.cropSurface.fit,
      zoom: this.cropSurface.zoom,
      offsetX: draggedOffset(drag.offsetX, event.clientX - drag.startX, drag.overflowX),
      offsetY: draggedOffset(drag.offsetY, event.clientY - drag.startY, drag.overflowY),
    };
    if (!sameCrop(next, this.cropSurface)) this.cropMoved.emit(next);
  }

  stop(event: PointerEvent): void {
    if (this.drag?.id === event.pointerId) this.drag = undefined;
  }
}

@Component({
  selector: 'app-crop-controls',
  template: `
    <div class="modes" role="group" aria-label="Cadrage">
      <button type="button" [attr.aria-pressed]="!crop.fit" (click)="reset()">Remplir</button>
      <button type="button" [attr.aria-pressed]="!!crop.fit" (click)="fitImage()">Image entière</button>
    </div>
    @for (field of fields; track field.key) {
      <label>
        <span>{{ field.label }} <b>{{ percent(field.key) }} %</b></span>
        <input #slider type="range" [min]="field.min" [max]="field.max" [step]="field.step"
          [attr.aria-label]="field.label" [attr.aria-valuetext]="percent(field.key) + ' %'"
          [value]="percent(field.key)" (pointerdown)="focusSlider(slider)"
          (input)="update(field.key, slider.valueAsNumber)">
      </label>
    }
    <button type="button" class="reset" (click)="reset()">Réinitialiser</button>
  `,
  styles: [`
    :host { display: grid; min-width: 0; gap: .35rem; margin-top: .75rem; font-size: .82rem; }
    .modes { display: flex; gap: .25rem; margin-bottom: .4rem; padding: .2rem; border-radius: .8rem;
      background: color-mix(in srgb, currentColor 7%, transparent); }
    button { font: inherit; font-weight: 650; color: inherit; border: none; padding: .55rem .3rem;
      background: transparent; border-radius: .65rem; cursor: pointer; touch-action: manipulation; }
    .modes button { flex: 1; }
    button[aria-pressed="true"] { background: #5146cd; color: white; }
    .reset { justify-self: center; padding: .35rem .8rem; text-decoration: underline; text-underline-offset: .2em; }
    label { min-width: 0; display: grid; gap: .1rem; }
    span { display: flex; gap: .3rem; justify-content: space-between; align-items: center; }
    b { flex-shrink: 0; font-variant-numeric: tabular-nums; }
    input { display: block; margin: 0; width: 100%; min-width: 0; height: 1.75rem; cursor: pointer;
      touch-action: none; accent-color: #635bdf; }
    @media (max-height: 790px) {
      :host { gap: .2rem; font-size: .75rem; }
      .modes { margin-bottom: .2rem; }
      input { height: 1.45rem; }
    }
  `],
})
export class CropControlsComponent {
  @Input({ required: true }) crop!: CardCrop;
  @Output() cropChange = new EventEmitter<CardCrop>();
  readonly fields = [
    { key: 'zoom', label: 'Zoom', min: 100, max: 300, step: 5 },
    { key: 'offsetX', label: 'Position horizontale', min: 0, max: 100, step: 1 },
    { key: 'offsetY', label: 'Position verticale', min: 0, max: 100, step: 1 },
  ] as const;

  percent(key: 'zoom' | 'offsetX' | 'offsetY'): number {
    return key === 'zoom' ? Math.round(this.crop.zoom * 100) : this.crop[key];
  }

  update(key: 'zoom' | 'offsetX' | 'offsetY', value: number): void {
    const { zoom, offsetX, offsetY } = this.crop;
    this.cropChange.emit({ zoom, offsetX, offsetY, ...(this.crop.fit && { fit: true }), [key]: key === 'zoom' ? value / 100 : value });
  }

  focusSlider(slider: HTMLInputElement): void {
    // Move focus off any text/number field without scrolling the dialog.
    slider.focus({ preventScroll: true });
  }

  fitImage(): void {
    this.cropChange.emit({ zoom: 1, offsetX: 50, offsetY: 50, fit: true });
  }

  reset(): void {
    this.cropChange.emit({ ...DEFAULT_CROP });
  }
}
