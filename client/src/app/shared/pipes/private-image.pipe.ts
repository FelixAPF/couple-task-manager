import { HttpClient } from '@angular/common/http';
import { inject, Pipe, PipeTransform } from '@angular/core';
import { catchError, Observable, of, switchMap } from 'rxjs';
import { environment } from '../../environment';

export function isPrivateImageUrl(value: string): boolean {
  return privateImageUrl(value) !== null;
}

function privateImageUrl(value: string): URL | null {
  const api = new URL(environment.apiUrl, document.baseURI);
  let image: URL;
  try {
    image = new URL(value, document.baseURI);
  } catch {
    return null;
  }
  const filesPath = new URL('files/', api).pathname;
  if (image.origin !== api.origin || !image.pathname.startsWith(filesPath)) return null;
  return image;
}

@Pipe({ name: 'privateImage', standalone: true })
export class PrivateImagePipe implements PipeTransform {
  private readonly http = inject(HttpClient);

  transform(value: string | null | undefined): Observable<string | null> {
    if (!value) return of(null);

    const image = privateImageUrl(value);
    if (!image) return of(value);

    // Keep authenticated requests separate from the old, publicly cached URL.
    image.searchParams.set('private', '1');
    return this.http.get(image.href, {
      responseType: 'blob',
      headers: { 'Cache-Control': 'no-cache' },
    }).pipe(
      switchMap(blob => new Observable<string>(subscriber => {
        if (!blob.type.startsWith('image/')) {
          subscriber.complete();
          return;
        }
        const objectUrl = URL.createObjectURL(blob);
        subscriber.next(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
      })),
      catchError(() => of(null)),
    );
  }
}
