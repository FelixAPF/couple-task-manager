import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../environment';

@Injectable({
  providedIn: 'root',
})
export class VersionControlService {
  readonly baseUrl: string = `${environment.apiUrl}version`;

  constructor(private http: HttpClient) {}

  retrieveVersion(): Observable<string> {
    return this.http
      .get(this.baseUrl, { responseType: 'text' })
      .pipe(map((version) => (version ?? '').trim()));
  }
}
