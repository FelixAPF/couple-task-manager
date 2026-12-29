import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Injectable, Input, OnChanges, OnDestroy, inject } from '@angular/core';
import { Observable, Subscription, catchError, firstValueFrom, map, of, shareReplay, switchMap, timeout } from 'rxjs';
import { environment } from '../../../environment';
import { FileService } from '../../../service/file-upload.service';
import type { ImportCard } from './import.models';

export const IMPORT_API = environment.apiUrl + 'admin/blind-boxes/import';

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

@Injectable()
export class ImportArtService {
  private http = inject(HttpClient);
  private files = inject(FileService);
  // Bound requests across visible thumbnails, edits and upload retries.
  private active = 0;
  private readonly pending = new Set<() => void>();
  private limited<T>(request: Observable<T>) {
    return new Observable<T>(observer => {
      let running: Subscription | undefined;
      const start = () => {
        this.active++;
        running = request.subscribe(observer);
      };
      if (this.active < 4) start();
      else this.pending.add(start);
      return () => {
        if (this.pending.delete(start)) return;
        running?.unsubscribe();
        this.active--;
        const next = this.pending.values().next().value;
        if (next) {
          this.pending.delete(next);
          next();
        }
      };
    });
  }

  private cache = new Map<string, Observable<string>>();

  preview(url: string): Observable<string> {
    if (/^data:image\/(jpeg|webp|png);base64,/i.test(url)) return of(url);
    if (!url?.startsWith('https://')) return of('');
    const cached = this.cache.get(url);
    if (cached) return cached;
    const result = this.limited(this.http.post(IMPORT_API + '/portrait', {url}, {responseType: 'blob'}).pipe(
      timeout(16000), switchMap(dataUrl))).pipe(
      catchError(() => { this.cache.delete(url); return of(''); }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    if (this.cache.size >= 32) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(url, result);
    return result;
  }

  async upload(card: ImportCard): Promise<string> {
    if (card.imageUrl || (!card.customImage && card.imageIndex === -1)) return card.imageUrl;
    const source = card.customImage || card.images[card.imageIndex];
    const url = source && await firstValueFrom(this.preview(source));
    if (!url) throw new Error('Portrait indisponible');
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    // Keep the full portrait so the regular editor can reframe an imported card.
    const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve,reject) =>
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('Image illisible')), 'image/webp', .92));
    const file = new File([blob], 'portrait.' + blob.type.split('/')[1], { type: blob.type });
    const uploaded = await firstValueFrom(this.files.postFile(file, true).pipe(timeout(35000), map(res => {
      if (!res.url) throw new Error('Envoi incomplet');
      return String(res.url);
    })));
    card.originalUploaded = true;
    return uploaded;
  }
}

@Component({
  selector: 'app-import-thumb',
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: true,
  template: `@if (src) { <img [src]="src" alt=""> } @else { <i class="pi pi-user"></i> }`,
  styles: [`:host {display:grid;place-items:center;overflow:hidden;background:var(--tint);color:var(--soft)}
    img {width:100%;height:100%;min-height:0;object-fit:cover;object-position:center top}`]
})
export class ImportThumbComponent implements OnChanges, OnDestroy {
  @Input() url = '';
  private art = inject(ImportArtService);
  private element = inject(ElementRef);
  private cd = inject(ChangeDetectorRef);
  private observer?: IntersectionObserver;
  private sub?: Subscription;
  src = '';
  ngOnChanges() {
    this.ngOnDestroy();
    this.src = '';
    if (!this.url) return;
    const load = () => {
      this.observer?.disconnect();
      this.sub = this.art.preview(this.url).subscribe(src => { this.src = src; this.cd.markForCheck(); });
    };
    if (typeof IntersectionObserver === 'undefined') return load();
    this.observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) load();
    });
    this.observer.observe(this.element.nativeElement);
  }
  ngOnDestroy() { this.observer?.disconnect(); this.sub?.unsubscribe(); }
}
