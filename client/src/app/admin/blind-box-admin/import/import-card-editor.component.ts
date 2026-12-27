import { AsyncPipe, DecimalPipe } from '@angular/common';
import { ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, catchError, defer, of, shareReplay } from 'rxjs';
import { RevealFxComponent } from '../../../blindbox/reveal/reveal-fx.component';
import { canCombineEffects, effectChoices, resolveEffects } from '../../../blindbox/reveal/effect-library';
import { BlindBoxItem, BlindBoxRarity, CardEffectType } from '../../../model/blind-box.model';
import { RevealTier, resolveRevealTier } from '../../../utils/blindbox-tier.utils';
import { ImportArtService } from './import-art.service';
import { ImportCard } from './import.models';

@Component({
  selector: 'app-import-card-editor',
  standalone: true,
  imports: [AsyncPipe, DecimalPipe, FormsModule, RevealFxComponent],
  templateUrl: './import-card-editor.component.html',
  styleUrl: './import-card-editor.component.css',
})
export class ImportCardEditorComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) card!: ImportCard;
  @Input({ required: true }) rarities!: BlindBoxRarity[];
  @Input() position = 1;
  @Input() total = 1;

  @Output() changed = new EventEmitter<void>();
  @Output() step = new EventEmitter<number>();
  @Output() closed = new EventEmitter<void>();

  private readonly art = inject(ImportArtService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly previews = new Map<string, Observable<string>>();
  readonly effectChoices = effectChoices;
  readonly editOptions = { standalone: true };
  sources: { url: string; preview: Observable<string> }[] = [];
  preview$ = of('');
  rarity?: BlindBoxRarity;
  combining = false;
  effects: CardEffectType[] = [];
  tier: RevealTier = 3;
  showingEffects = false;
  replay = 0;
  uploadError = '';
  uploadBusy = false;
  imageFailed = false;
  private artworkRevision = 0;
  private drag?: { id: number; startX: number; startY: number; offsetX: number; offsetY: number; overflowX: number; overflowY: number };

  ngOnChanges(changes: SimpleChanges): void {
    this.syncEffects();
    if (!changes['card']) return;
    this.artworkRevision++;
    this.previews.clear();
    this.sources = this.card.images.map(url => ({ url, preview: this.preview(url) }));
    this.syncArtwork();
    this.showingEffects = false;
    this.uploadError = '';
    this.uploadBusy = false;
    this.drag = undefined;
  }

  ngOnDestroy(): void {
    this.artworkRevision++;
  }

  syncEffects(): void {
    this.rarity = this.rarities.find(rarity => rarity.id === this.card.rarityId);
    const item: BlindBoxItem = { ...this.card, rarity: this.rarity };
    const rankTier = resolveRevealTier(item, this.rarities);
    this.tier = rankTier >= 3 ? rankTier : 3;
    this.combining = canCombineEffects(item);
    this.effects = resolveEffects(item, this.tier);
  }

  updateEffects(): void {
    this.syncEffects();
    if (!this.combining) this.card.combineEffects = false;
    this.changed.emit();
  }

  selectSource(index: number): void {
    if ((index !== -1 && !this.sources[index]) || (index === this.card.imageIndex && !this.card.customImage)) return;
    this.card.imageIndex = index;
    delete this.card.customImage;
    this.syncArtwork();
    this.resetCrop();
  }

  async loadReplacement(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.uploadBusy) return;

    const revision = ++this.artworkRevision;
    this.uploadError = '';
    this.uploadBusy = true;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('La taille du fichier dépasse 25 Mo.');
      const url = URL.createObjectURL(file);
      let replacement: string;
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Le navigateur ne peut pas traiter cette image.');
        context.fillStyle = '#111827';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        replacement = canvas.toDataURL('image/jpeg', 0.93);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (this.artworkRevision !== revision) return;
      this.card.customImage = replacement;
      this.syncArtwork();
      this.resetCrop();
    } catch (error) {
      if (this.artworkRevision === revision) {
        this.uploadError = error instanceof Error && file.size > 25 * 1024 * 1024
          ? error.message
          : 'Cette image est illisible. Choisissez un autre fichier.';
      }
    } finally {
      if (this.artworkRevision === revision) {
        this.uploadBusy = false;
        this.changeDetector.markForCheck();
      }
    }
  }

  updateNumber(value: number | null): void {
    this.card.itemNumber = value ?? 0;
    this.changed.emit();
  }

  playEffects(): void {
    this.showingEffects = true;
    this.replay++;
  }

  cropChanged(): void {
    this.card.imageUrl = '';
    this.changed.emit();
  }

  resetCrop(): void {
    this.card.zoom = 1;
    this.card.offsetX = 50;
    this.card.offsetY = 50;
    this.cropChanged();
  }

  startDrag(event: PointerEvent, stage: HTMLDivElement): void {
    if (!event.isPrimary || event.button !== 0 || this.imageFailed) return;
    const image = stage.querySelector('img');
    if (!image?.naturalWidth || !image.naturalHeight) return;

    const width = stage.clientWidth;
    const height = stage.clientHeight;
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight) * this.card.zoom;
    this.drag = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: this.card.offsetX,
      offsetY: this.card.offsetY,
      overflowX: Math.max(0, image.naturalWidth * scale - width),
      overflowY: Math.max(0, image.naturalHeight * scale - height),
    };
    stage.setPointerCapture(event.pointerId);
  }

  moveDrag(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.overflowX > 1) {
      this.card.offsetX = Math.max(0, Math.min(100, Math.round(drag.offsetX - (event.clientX - drag.startX) * 100 / drag.overflowX)));
    }
    if (drag.overflowY > 1) {
      this.card.offsetY = Math.max(0, Math.min(100, Math.round(drag.offsetY - (event.clientY - drag.startY) * 100 / drag.overflowY)));
    }
    this.cropChanged();
  }

  stopDrag(event: PointerEvent): void {
    if (this.drag?.id === event.pointerId) this.drag = undefined;
  }

  private syncArtwork(): void {
    this.imageFailed = false;
    this.preview$ = this.card.customImage
      ? of(this.card.customImage)
      : this.sources[this.card.imageIndex]?.preview ?? of('');
  }

  private preview(url: string): Observable<string> {
    const cached = this.previews.get(url);
    if (cached) return cached;
    const result = defer(() => this.art.preview(url)).pipe(
      catchError(() => of('')),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.previews.set(url, result);
    return result;
  }
}
