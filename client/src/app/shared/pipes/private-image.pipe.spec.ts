import '@angular/compiler';
import { HttpClient, HttpRequest, HttpResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { environment } from '../../environment';
import { AuthInterceptor } from '../../interceptors/auth.interceptor';
import { AuthService } from '../../service/auth.service';
import { PrivateImagePipe } from './private-image.pipe';

beforeEach(() => vi.stubGlobal('document', { baseURI: 'https://app.example/' }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads private images with a fresh URL and releases the blob after navigation', () => {
  const get = vi.fn(() => of(new Blob(['image'], { type: 'image/png' })));
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: { get } }] });
  const pipe = runInInjectionContext(injector, () => new PrivateImagePipe());
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const image = environment.apiUrl + 'files/photo.png?w=200';
  let displayed = '';
  const sub = pipe.transform(image).subscribe(url => displayed = url ?? '');
  expect(get).toHaveBeenCalledWith(image + '&private=1', expect.objectContaining({ responseType: 'blob' }));
  expect(displayed.startsWith('blob:')).toBe(true);
  sub.unsubscribe();
  expect(revoke).toHaveBeenCalledWith(displayed);
  pipe.transform('https://images.example/photo.png').subscribe();
  expect(get).toHaveBeenCalledTimes(1);
});

it('deduplicates concurrent loads and suppresses retry storms after 404 errors', () => {
  const missingUrl = environment.apiUrl + 'files/missing-avatar.jpg';
  const liveUrl = environment.apiUrl + 'files/live-avatar.jpg';
  const get = vi.fn((url: string) =>
    url.includes('missing-avatar')
      ? throwError(() => ({ status: 404 }))
      : of(new Blob(['image'], { type: 'image/jpeg' }))
  );
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: { get } }] });
  const pipeA = runInInjectionContext(injector, () => new PrivateImagePipe());
  const pipeB = runInInjectionContext(injector, () => new PrivateImagePipe());

  const sub1 = pipeA.transform(liveUrl).subscribe();
  const sub2 = pipeB.transform(liveUrl).subscribe();
  expect(get).toHaveBeenCalledTimes(1);
  sub1.unsubscribe();
  sub2.unsubscribe();

  let fallback: string | null = 'unset';
  pipeA.transform(missingUrl).subscribe(v => (fallback = v));
  pipeB.transform(missingUrl).subscribe(v => (fallback = v));
  pipeA.transform(missingUrl).subscribe(v => (fallback = v));
  expect(fallback).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
});

it('sends bearer credentials only to protected requests on the configured API origin', () => {
  const injector = Injector.create({ providers: [{ provide: AuthService, useValue: { getToken: () => 'test' } }] });
  const interceptor = runInInjectionContext(injector, () => new AuthInterceptor());
  const handle = vi.fn((request: HttpRequest<unknown>) => of(new HttpResponse()));
  for (const url of [environment.apiUrl + 'files/a.png', environment.apiUrl + 'auth/login',
    'https://example.org/files/a.png', environment.apiUrl.replace(/\/$/, '.example/') + 'files/a.png']) {
    interceptor.intercept(new HttpRequest('GET', url), { handle }).subscribe();
  }
  expect(handle.mock.calls.map(([req]) => req.headers.get('Authorization'))).toEqual(['Bearer test', null, null, null]);
});
