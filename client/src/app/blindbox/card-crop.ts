import { Component, Directive, ElementRef, EventEmitter, Input, Output, inject } from '@angular/core';
import { CardCrop } from '../model/blind-box.model';

export const DEFAULT_CROP: Readonly<CardCrop> = { zoom: 1, offsetX: 50, offsetY: 0 };

export function sameCrop(a: CardCrop | null | undefined, b: CardCrop | null | undefined): boolean {
  const left = a ?? DEFAULT_CROP, right = b ?? DEFAULT_CROP;
  return left.zoom === right.zoom && left.offsetX === right.offsetX && left.offsetY === right.offsetY;
}

// Anchor both cover and zoom at the same point, even in a differently sized thumbnail.
// Individual scale leaves the pack-opening transform animations intact.
@Directive({
  selector: 'img[cardCrop]',
  host: {
    '[style.object-position]': 'anchor',
    '[style.transform-origin]': 'anchor',
    '[style.scale]': 'zoom',
  },
})
export class CardCropDirective {
  anchor = '50% 0%';
  zoom: number | null = null;

  @Input() set cardCrop(value: CardCrop | null | undefined) {
    const crop = value ?? DEFAULT_CROP;
    this.anchor = crop.offsetX + '% ' + crop.offsetY + '%';
    this.zoom = crop.zoom === 1 ? null : crop.zoom;
  }
}

export function draggedOffset(start: number, distance: number, overflow: number): number {
  return overflow <= 1 ? start : Math.max(0, Math.min(100, Math.round(start - distance * 100 / overflow)));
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
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight) * zoom;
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
    <div class="heading">
      <strong>Recadrage</strong>
      <button type="button" (click)="reset()">Réinitialiser</button>
    </div>
    <p>Glissez l’image pour la repositionner. Zoomez pour pouvoir la déplacer davantage.</p>
    @for (field of fields; track field.key) {
      <label>
        <span>{{ field.label }} <output>{{ percent(field.key) }} %</output></span>
        <input #slider type="range" [min]="field.min" [max]="field.max" [step]="field.step"
          [value]="percent(field.key)" (input)="update(field.key, slider.valueAsNumber)">
      </label>
    }
  `,
  styles: [`
    :host { display: grid; gap: .45rem; margin-top: .75rem; font-size: .82rem; }
    .heading, span { display: flex; justify-content: space-between; align-items: center; }
    strong { font-size: .95rem; }
    button { font: inherit; font-weight: 600; color: inherit; border: 1px solid var(--p-content-border-color, #94a3b8);
      padding: .5rem .65rem; background: transparent; border-radius: .65rem; cursor: pointer; }
    p { margin: 0 0 .25rem; line-height: 1.4; color: var(--p-text-muted-color, #64748b); }
    output { font-variant-numeric: tabular-nums; }
    input { margin: 0; width: 100%; height: 1.65rem; cursor: pointer; accent-color: var(--p-primary-color, #4f46e5); }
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

  percent(key: keyof CardCrop): number {
    return key === 'zoom' ? Math.round(this.crop.zoom * 100) : this.crop[key];
  }

  update(key: keyof CardCrop, value: number): void {
    const { zoom, offsetX, offsetY } = this.crop;
    this.cropChange.emit({ zoom, offsetX, offsetY, [key]: key === 'zoom' ? value / 100 : value });
  }

  reset(): void {
    this.cropChange.emit({ ...DEFAULT_CROP });
  }
}
