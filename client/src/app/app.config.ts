import {
  APP_INITIALIZER,
  ApplicationConfig,
  importProvidersFrom,
  LOCALE_ID,
  provideZoneChangeDetection,
} from '@angular/core';
import {
  InMemoryScrollingFeature,
  InMemoryScrollingOptions,
  provideRouter,
  withInMemoryScrolling,
} from '@angular/router';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import {
  BrowserAnimationsModule,
  provideAnimations,
} from '@angular/platform-browser/animations';
import { TranslateModule, TranslateLoader } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import localeFrCa from '@angular/common/locales/fr-CA';

import { routes } from './app.routes';
import * as Hammer from 'hammerjs';

import {
  HTTP_INTERCEPTORS,
  HttpClient,
  provideHttpClient,
  withInterceptorsFromDi,
  withXhr,
} from '@angular/common/http';
import { DialogService } from 'primeng/dynamicdialog';
import { AuthInterceptor } from './interceptors/auth.interceptor';
import { registerLocaleData } from '@angular/common';
import localeFrCA from '@angular/common/locales/fr-CA'; // <-- Import locale data
import { LoadingInterceptor } from './interceptor/loading.interceptor';
import { ConfirmationService, MessageService } from 'primeng/api';
import { AuthService } from './service/auth.service';
import { firstValueFrom } from 'rxjs';

registerLocaleData(localeFrCA, 'fr-CA'); // <-- Register with the correct ID 'fr-CA'

const httpLoaderFactory: (http: HttpClient) => TranslateHttpLoader = (
  http: HttpClient
) => new TranslateHttpLoader(http, './i18n/', '.json');


export function initializeAuth(authService: AuthService) {
  return () => firstValueFrom(authService.attemptSilentLogin());
}

const scrollConfig: InMemoryScrollingOptions = {
  scrollPositionRestoration: 'top',
  anchorScrolling: 'enabled',
};

const inMemoryScrollingFeature: InMemoryScrollingFeature =
  withInMemoryScrolling(scrollConfig);

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, inMemoryScrollingFeature),
    provideHttpClient(withXhr(), withInterceptorsFromDi()),
    provideAnimations(),
    ConfirmationService,
    MessageService,
    DialogService,
    { provide: LOCALE_ID, useValue: 'fr-CA' },
    {
      provide: APP_INITIALIZER,
      useFactory: initializeAuth,
      deps: [AuthService],
      multi: true,
    },

    providePrimeNG({
      theme: {
        preset: Aura,
        options: {
          prefix: 'p',
          darkModeSelector: 'system',
          cssLayer: false,
        },
      },
      license: 'eyJpZCI6IjQ0ZGNkMmUxLWI2ZTMtNGI4NS1iM2U3LWM4MThlN2UxMDE2NSIsInByb2R1Y3QiOiJwcmltZXVpIiwidGllciI6ImNvbW11bml0eSIsInR5cGUiOiJkZXYiLCJpYXQiOjE3OTY2NjMzMzgsImV4cCI6MTgyODE5OTMzOH0.XoiInMsjQ9GXQ8dVDZwhcLnxzhuoyrZ9w27ikijztfsLI2wdHRNzHQI0a0Pq8DZIt-unFQSfl1z-TEOEPbwtCg'
    }),
    importProvidersFrom([
      TranslateModule.forRoot({
        loader: {
          provide: TranslateLoader,
          useFactory: httpLoaderFactory,
          deps: [HttpClient],
        },
      })
    ]),
    {
      provide: HTTP_INTERCEPTORS,
      useClass: AuthInterceptor,
      multi: true, // Required because multiple interceptors can exist
    },
    {
      provide: HTTP_INTERCEPTORS,
      useClass: LoadingInterceptor,
      multi: true, // Required because multiple interceptors can exist
    },
  ],
};
