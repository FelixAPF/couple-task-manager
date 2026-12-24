import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { environment } from '../environment';

const MAX_UPLOAD_DIMENSION = 2048;
const MAX_PNG_BYTES = 8 * 1024 * 1024;

export function isImageIoNativeFormat(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return true;
  }
  return false;
}

export async function transcodeImageToCompatibleFile(file: File): Promise<File> {
  if (typeof document === 'undefined') {
    return file;
  }

  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource | null = null;
  let cleanup: (() => void) | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
      cleanup = () => bitmap.close();
    } else {
      const objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });
      width = img.naturalWidth;
      height = img.naturalHeight;
      drawSource = img;
      cleanup = () => URL.revokeObjectURL(objectUrl);
    }

    if (!width || !height || !drawSource) {
      return file;
    }

    const scale = Math.min(1, MAX_UPLOAD_DIMENSION / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }
    ctx.drawImage(drawSource, 0, 0, targetW, targetH);

    const pngBlob = await canvasToBlob(canvas, 'image/png');
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';

    if (pngBlob && pngBlob.size <= MAX_PNG_BYTES) {
      return new File([pngBlob], `${baseName}.png`, { type: 'image/png' });
    }

    const jpegCanvas = document.createElement('canvas');
    jpegCanvas.width = targetW;
    jpegCanvas.height = targetH;
    const jpegCtx = jpegCanvas.getContext('2d');
    if (jpegCtx) {
      jpegCtx.fillStyle = '#ffffff';
      jpegCtx.fillRect(0, 0, targetW, targetH);
      jpegCtx.drawImage(canvas, 0, 0);
      const jpegBlob = await canvasToBlob(jpegCanvas, 'image/jpeg', 0.9);
      if (jpegBlob) {
        return new File([jpegBlob], `${baseName}.jpg`, { type: 'image/jpeg' });
      }
    }

    return pngBlob ? new File([pngBlob], `${baseName}.png`, { type: 'image/png' }) : file;
  } catch {
    return file;
  } finally {
    cleanup?.();
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function prepareImageForUpload(file: File): Promise<{ file: File; transcoded: boolean }> {
  try {
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (isImageIoNativeFormat(header)) {
      return { file, transcoded: false };
    }
    const converted = await transcodeImageToCompatibleFile(file);
    return { file: converted, transcoded: converted !== file };
  } catch {
    return { file, transcoded: false };
  }
}

@Injectable({
  providedIn: 'root'
})
export class FileService {
  readonly baseUrl: string = `${environment.apiUrl}files`;

  constructor(private http: HttpClient) { }

  postFile(file: File, catalog = false): Observable<any> {
    const url = catalog ? this.baseUrl + '/catalog' : this.baseUrl;
    return from(prepareImageForUpload(file)).pipe(
      switchMap(({ file: prepared, transcoded }) =>
        this.uploadFormData(url, prepared).pipe(
          catchError((err: HttpErrorResponse) => {
            if (!transcoded && err?.status === 400) {
              return from(transcodeImageToCompatibleFile(file)).pipe(
                switchMap((retryFile) => {
                  if (retryFile === file) {
                    return throwError(() => err);
                  }
                  return this.uploadFormData(url, retryFile);
                })
              );
            }
            return throwError(() => err);
          })
        )
      )
    );
  }

  private uploadFormData(url: string, file: File): Observable<any> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<any>(url, formData);
  }
}
