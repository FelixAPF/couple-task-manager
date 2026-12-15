import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { BundleInfo, CapacitorUpdater } from '@capgo/capacitor-updater';
import { firstValueFrom } from 'rxjs';
import { isNewerVersion } from '../utils/version.utils';

export interface OtaManifest {
  version: string;
  url: string;
}

export interface OtaReadyState {
  version: string;
  bundleId: string;
}

@Injectable({
  providedIn: 'root',
})
export class OtaUpdateService {
  private readonly manifestUrl = 'https://coupletaskmanager.com/ota/version.json';
  private readyBundle: BundleInfo | null = null;
  private readyVersion: string | null = null;
  private checkInFlight: Promise<OtaReadyState | null> | null = null;
  private notifiedReady = false;

  constructor(private http: HttpClient) {}

  async notifyAppReady(): Promise<void> {
    if (!Capacitor.isNativePlatform() || this.notifiedReady) {
      return;
    }
    this.notifiedReady = true;
    try {
      await CapacitorUpdater.notifyAppReady();
    } catch (err) {
      console.warn('CapacitorUpdater.notifyAppReady failed:', err);
    }
  }

  getReadyUpdate(): OtaReadyState | null {
    if (!this.readyBundle || !this.readyVersion) {
      return null;
    }
    return {
      version: this.readyVersion,
      bundleId: this.readyBundle.id,
    };
  }

  async checkAndPrepareUpdate(currentClientVersion: string): Promise<OtaReadyState | null> {
    if (!Capacitor.isNativePlatform()) {
      return null;
    }
    if (this.checkInFlight) {
      return this.checkInFlight;
    }

    this.checkInFlight = this.runCheckAndPrepare(currentClientVersion).finally(() => {
      this.checkInFlight = null;
    });
    return this.checkInFlight;
  }

  private async runCheckAndPrepare(currentClientVersion: string): Promise<OtaReadyState | null> {
    try {
      const manifest = await firstValueFrom(
        this.http.get<OtaManifest>(`${this.manifestUrl}?t=${Date.now()}`, {
          headers: new HttpHeaders({
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            Pragma: 'no-cache',
          }),
        })
      );

      if (!manifest?.version || !manifest?.url) {
        return null;
      }

      const activeVersion = await this.resolveActiveVersion(currentClientVersion);
      if (!isNewerVersion(manifest.version, activeVersion)) {
        return null;
      }

      if (this.readyBundle && this.readyVersion === manifest.version) {
        return { version: manifest.version, bundleId: this.readyBundle.id };
      }

      // Reuse already-downloaded bundle for this version if present
      let bundle: BundleInfo | undefined;
      try {
        const listed = await CapacitorUpdater.list();
        bundle = listed?.bundles?.find(
          (b) => b.version === manifest.version && (b.status === 'success' || b.status === 'pending')
        );
      } catch {
        // Proceed with fresh download if list() is unavailable
      }

      if (!bundle) {
        bundle = await CapacitorUpdater.download({
          url: manifest.url,
          version: manifest.version,
        });
      }

      await CapacitorUpdater.next({ id: bundle.id });
      this.readyBundle = bundle;
      this.readyVersion = manifest.version;

      return {
        version: manifest.version,
        bundleId: bundle.id,
      };
    } catch (err) {
      console.warn('OTA update check/download skipped:', err);
      return null;
    }
  }

  private async resolveActiveVersion(fallbackVersion: string): Promise<string> {
    try {
      const current = await CapacitorUpdater.current();
      const bundleVersion = current?.bundle?.version;
      if (bundleVersion && bundleVersion !== 'builtin') {
        return isNewerVersion(bundleVersion, fallbackVersion) ? bundleVersion : fallbackVersion;
      }
    } catch {
      // Ignore and use embedded version.json fallback
    }
    return fallbackVersion;
  }

  async applyAndRestart(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    try {
      if (this.readyBundle?.id) {
        await CapacitorUpdater.set({ id: this.readyBundle.id });
      } else {
        await CapacitorUpdater.reload();
      }
    } catch (err) {
      console.error('Failed to restart into OTA bundle, falling back to reload():', err);
      await CapacitorUpdater.reload();
    }
  }
}
