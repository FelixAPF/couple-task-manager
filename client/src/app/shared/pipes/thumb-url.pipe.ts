import { Pipe, PipeTransform } from '@angular/core';

@Pipe({
  name: 'thumbUrl',
  standalone: true,
})
export class ThumbUrlPipe implements PipeTransform {
  transform(url: string | null | undefined, width: number = 400): string {
    if (!url) return '';
    if (url.includes('/files/') && !url.includes('?w=')) {
      const separator = url.includes('?') ? '&' : '?';
      return `${url}${separator}w=${width}`;
    }
    return url;
  }
}
