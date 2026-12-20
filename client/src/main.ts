/// <reference types="@angular/localize" />

import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';
import { installGlobalConsoleLogCapture } from './app/service/app-log.service';
import 'hammerjs';

installGlobalConsoleLogCapture();

bootstrapApplication(AppComponent, appConfig)
  .catch((err) => console.error(err));
