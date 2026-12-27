import { ShoppingSyncService } from './service/shopping-sync.service';
import {
  Component,
  HostListener,
  inject,
  NgZone,
  OnDestroy,
  OnInit,
  ChangeDetectionStrategy,
} from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { LoadingService } from './service/loading/loading.service';
import { SharedModule } from '../app/shared.module';
import { NavbarComponent } from './header/navbar/navbar.component';
import { TranslateService } from '@ngx-translate/core';
import { PrimeNG } from 'primeng/config';
import { FooterNavbarComponent } from './footer-navbar/footer-navbar.component';
import { StatusBar, StatusBarStyle, Style } from '@capacitor/status-bar';
import { AppUpdate, AppUpdateInfo } from '@capawesome/capacitor-app-update';
import { Platform } from '@angular/cdk/platform';
import { App } from '@capacitor/app';
import { Location } from '@angular/common';
import { PluginListenerHandle } from '@capacitor/core';
import { DialogService, DynamicDialogRef } from 'primeng/dynamicdialog';
import { routeAnimations } from './animations';
import { VersionControlService } from './service/version-control.service';
import { OtaUpdateService } from './service/ota-update.service';
import {
  asyncScheduler,
  catchError,
  filter,
  observeOn,
  of,
  Subscription,
  switchMap,
  timeout,
} from 'rxjs';
import * as ClientVersion from '../../version.json';
import { HouseholdService } from './service/household.service';
import { PushNotificationService } from './service/push.notification.service';
import { AuthService } from './service/auth.service';
import { MealService } from './service/meal.service';
import { Meal } from './model/meals';
import { isNewerVersion } from './utils/version.utils';
import { SpotifyGameService } from './games/spot-the-year/spotify-game.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
} from './service/offline-state.service';
import { TaskOfflineService } from './service/task-offline.service';
import { MealOfflineService } from './service/meal-offline.service';
import { FinanceService } from './service/finance.service';
import { FinanceOfflineService } from './service/finance-offline.service';
import {
  ReleaseNotes,
  ReleaseNotesService,
} from './service/release-notes.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, SharedModule, NavbarComponent, FooterNavbarComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
  changeDetection: ChangeDetectionStrategy.Eager,
  animations: [routeAnimations],
})
export class AppComponent implements OnInit, OnDestroy {
  public appUpdateInfo: AppUpdateInfo | undefined;

  title = 'client';
  swipeTransform = 'translateX(0)';

  isMobile = false;
  isLoading = true;
  subscription: Subscription = new Subscription();
  outdatedVersion: boolean = false;
  acknowledgeUpdate: boolean = false;
  showUpdateDialog: boolean = false;
  otaReadyVersion: string | null = null;
  restartingForUpdate: boolean = false;
  private dismissedOtaVersion: string | null = null;
  releaseNotes: ReleaseNotes | null = null;
  isWhatsNewMode: boolean = false;
  private storeUpdateVersion: string | null = null;

  get pendingReleaseVersion(): string | null {
    return this.isWhatsNewMode ? null : this.otaReadyVersion || this.storeUpdateVersion;
  }

  get popupNotes(): ReleaseNotes | null {
    const target = this.pendingReleaseVersion;
    return !target || target === this.releaseNotes?.version ? this.releaseNotes : null;
  }

  showReleaseImageZoom: boolean = false;
  showThawDialog: boolean = false;
  pendingThawMeals: Meal[] = [];
  markingThawMealId: number | null = null;
  isAuthRoute: boolean = false;
  private isAuthenticated = false;
  private offlineState = inject(OfflineStateService);
  private taskOfflineService = inject(TaskOfflineService);
  private mealOfflineService = inject(MealOfflineService);
  private financeService = inject(FinanceService);
  private financeOfflineService = inject(FinanceOfflineService);
  private releaseNotesService = inject(ReleaseNotesService);

  private readonly AUTH_ROUTES = ['/login', '/register', '/privacy-policy', '/server-error', '/spotify-callback'];

  constructor(
    private shoppingSync: ShoppingSyncService,
    private translate: TranslateService,
    private loadingService: LoadingService,
    private primeng: PrimeNG,
    private router: Router,
    private location: Location,
    private platform: Platform,
    private dialogService: DialogService,
    private zone: NgZone,
    private versionService: VersionControlService,
    private otaUpdateService: OtaUpdateService,
    private pushNotificationService: PushNotificationService,
    private householdService: HouseholdService,
    private mealService: MealService,
    private authService: AuthService, // <-- add this
    private spotifyGameService: SpotifyGameService
  ) {
    translate.setDefaultLang('fr');
    translate.addLangs(['fr', 'en']);
    translate.use('fr');
    this.primeng.ripple.set(true);
  }

  get platformName() {
    return this.platform;
  }

  backButtonListener: PluginListenerHandle;
  private appStateListener?: PluginListenerHandle;
  private appUrlOpenListener?: PluginListenerHandle;

  public async openAppStore(): Promise<void> {
    await AppUpdate.openAppStore();
    this.showUpdateDialog = false;
  }

  public async onUpdateActionClick(): Promise<void> {
    if (this.otaReadyVersion) {
      await this.restartToApplyUpdate();
    } else {
      await this.openAppStore();
    }
  }

  public async restartToApplyUpdate(): Promise<void> {
    if (this.restartingForUpdate) return;
    this.restartingForUpdate = true;
    try {
      await this.otaUpdateService.applyAndRestart();
    } finally {
      this.restartingForUpdate = false;
      this.showUpdateDialog = false;
    }
  }

  public dismissUpdateDialog(): void {
    this.showUpdateDialog = false;
    this.showReleaseImageZoom = false;
    if (this.otaReadyVersion && !this.isWhatsNewMode) {
      this.dismissedOtaVersion = this.otaReadyVersion;
    }
    if (this.releaseNotes?.version && this.isWhatsNewMode) {
      this.releaseNotesService.markVersionSeen(this.releaseNotes.version);
    }
    this.isWhatsNewMode = false;
  }

  public navigateToReleaseCta(): void {
    const route = this.releaseNotes?.ctaRoute;
    if (this.releaseNotes?.version) {
      this.releaseNotesService.markVersionSeen(this.releaseNotes.version);
    }
    this.showUpdateDialog = false;
    this.showReleaseImageZoom = false;
    this.isWhatsNewMode = false;
    if (route) {
      void this.router.navigateByUrl(route);
    }
  }

  private loadReleaseNotes(): void {
    this.subscription.add(
      this.releaseNotesService.fetchLatest().subscribe((notes) => {
        if (!notes) return;
        this.releaseNotes = notes;
        this.releaseNotesService.latestNotes.set(notes);
        this.maybeShowReleaseNotesPopup();
      })
    );
  }

  private maybeShowReleaseNotesPopup(): void {
    if (
      !this.isAuthenticated ||
      this.isAuthRoute ||
      this.showUpdateDialog ||
      this.otaReadyVersion ||
      this.outdatedVersion ||
      !this.releaseNotesService.shouldAutoShow(this.releaseNotes)
    ) {
      return;
    }
    this.isWhatsNewMode = true;
    this.showUpdateDialog = true;
  }

  private isOfflineNow(): boolean {
    return (
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      this.offlineState.isOffline()
    );
  }

  private checkForAppUpdates(): void {
    if (!this.platform.ANDROID || this.isOfflineNow()) return;

    void this.otaUpdateService
      .checkAndPrepareUpdate(ClientVersion.version)
      .then((ready) => {
        if (ready) {
          this.zone.run(() => {
            this.isWhatsNewMode = false;
            this.otaReadyVersion = ready.version;
            this.outdatedVersion = true;
            this.acknowledgeUpdate = false;
            if (this.dismissedOtaVersion !== ready.version) {
              this.showUpdateDialog = true;
            }
          });
          return;
        }

        // Fallback to Play Store prompt only when no OTA bundle could handle a newer server release
        if (!this.otaReadyVersion && !this.isOfflineNow()) {
          this.subscription.add(
            this.versionService
              .retrieveVersion()
              .pipe(
                timeout(API_FAST_TIMEOUT_MS),
                catchError(() => of(null))
              )
              .subscribe((version) => {
                if (version && isNewerVersion(version, ClientVersion.version)) {
                  this.storeUpdateVersion = version;
                  this.isWhatsNewMode = false;
                  this.outdatedVersion = true;
                  this.showUpdateDialog = true;
                }
              })
          );
        }
      });
  }

  ngOnInit() {
    this.updateAuthRouteFlag(this.router.url);
    this.subscription.add(
      this.router.events
        .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
        .subscribe((e) => this.updateAuthRouteFlag(e.urlAfterRedirects))
    );

    this.checkScreenWidth();
    this.setupBackButtonListener();
    this.loadReleaseNotes();

    this.subscription.add(
      this.releaseNotesService.openRequest$.subscribe(() => {
        if (this.releaseNotes) {
          this.isWhatsNewMode = true;
          this.showUpdateDialog = true;
          return;
        }
        this.releaseNotesService.fetchLatest().subscribe((notes) => {
          if (notes) {
            this.releaseNotes = notes;
            this.releaseNotesService.latestNotes.set(notes);
            this.isWhatsNewMode = true;
            this.showUpdateDialog = true;
          }
        });
      })
    );

    if (this.platform.ANDROID) {
      void this.otaUpdateService.notifyAppReady();
      this.checkForAppUpdates();
    }

    if (this.platform.ANDROID) {
      this.setStatusBarBackgroundColor();
      this.setStatusBarStyle();
    }

    // ✅ ONLY load household & pending thaw reminders after user is confirmed authenticated
    this.subscription.add(
      this.authService.isLoggedIn$.subscribe((isLoggedIn) => {
        this.isAuthenticated = isLoggedIn;
        if (!isLoggedIn) {
          this.pendingThawMeals = [];
          this.showThawDialog = false;
          return;
        }
        this.householdService.retrieveHousehold().subscribe({
          next: (household) => {
            if (household) {
              this.householdService.setHousehold(household);
              if (!this.isOfflineNow()) {
                void this.mealOfflineService.prefetchTwoWeeks();
                void this.taskOfflineService.syncPendingActions();
                void this.financeOfflineService.replayQueue();
                this.financeService.loadFinanceData();
              }
            }
          },
          error: () => {},
        });
        this.refreshPendingThawMeals();
        this.maybeShowReleaseNotesPopup();
      })
    );

    this.subscription.add(
      this.offlineState.online$
        .pipe(
          filter(() => this.authService.hasOfflineSession()),
          switchMap(() =>
            this.authService.ensureAuthenticated().pipe(
              switchMap((authenticated) =>
                authenticated
                  ? this.householdService.retrieveHousehold(true)
                  : of(null)
              ),
              catchError(() => of(null))
            )
          )
        )
        .subscribe((household) => {
          if (household && this.isAuthenticated) {
            this.refreshPendingThawMeals();
            void this.mealOfflineService.prefetchTwoWeeks();
            void this.taskOfflineService.syncPendingActions();
          }
        })
    );

    if (this.platform.ANDROID) {
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          this.zone.run(() => {
            this.offlineState.resumeIfOffline();
            this.checkForAppUpdates();
            if (this.isAuthenticated) {
              this.refreshPendingThawMeals();
            }
          });
        }
      }).then((listener) => {
        this.appStateListener = listener;
      });

      App.addListener('appUrlOpen', (event) => {
        if (event?.url && this.spotifyGameService.isNativeCallbackUrl(event.url)) {
          this.zone.run(() => {
            void this.spotifyGameService
              .handleNativeRedirect(event.url)
              .catch((err) => console.error('Spotify native callback failed:', err))
              .finally(() => {
                void this.router.navigate(['/games/hitster']);
              });
          });
        }
      }).then((listener) => {
        this.appUrlOpenListener = listener;
      });
    }

    this.subscription.add(
      this.loadingService.loadingSub
        .pipe(observeOn(asyncScheduler))
        .subscribe((state) => {
          this.isLoading = state;
        })
    );

    const language = localStorage.getItem('language');
    if (language) {
      this.translate.use(language);
    } else {
      localStorage.setItem('language', 'fr');
      this.translate.use('fr');
    }

    this.pushNotificationService.initPush();
  }

  async setupBackButtonListener(): Promise<void> {
    if (!this.platform.ANDROID) return;
    try {
      this.backButtonListener = await App.addListener('backButton', () => {
        this.zone.run(() => {
          if (
            this.dialogService.dialogComponentRefMap &&
            this.dialogService.dialogComponentRefMap.size > 0
          ) {
            const dialogRefsArray = Array.from(
              this.dialogService.dialogComponentRefMap.keys()
            );
            const topmostDialogRef =
              dialogRefsArray[dialogRefsArray.length - 1];

            if (
              topmostDialogRef &&
              typeof topmostDialogRef.close === 'function'
            ) {
              topmostDialogRef.close();
            }
          } else if (this.router.url === '/dashboard') {
            App.exitApp();
          } else {
            this.location.back();
          }
        });
      });
    } catch (error) {}
  }

  prepareRoute(outlet: RouterOutlet) {
    return (
      outlet &&
      outlet.isActivated &&
      outlet.activatedRoute &&
      outlet.activatedRoute.snapshot &&
      outlet.activatedRoute.snapshot.url.join('/')
    );
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
    if (this.backButtonListener) {
      this.backButtonListener.remove();
    }
    if (this.appStateListener) {
      this.appStateListener.remove();
    }
    if (this.appUrlOpenListener) {
      this.appUrlOpenListener.remove();
    }
  }

  refreshPendingThawMeals(): void {
    if (this.isOfflineNow()) return;
    this.mealService
      .getPendingThawMeals()
      .pipe(
        timeout(API_FAST_TIMEOUT_MS),
        catchError(() => of([] as Meal[]))
      )
      .subscribe({
        next: (meals) => {
          this.pendingThawMeals = meals || [];
          this.showThawDialog = this.pendingThawMeals.length > 0;
        },
        error: () => {},
      });
  }

  closeThawDialog(): void {
    this.showThawDialog = false;
  }

  markMealAsThawed(meal: Meal): void {
    if (!meal?.id || this.markingThawMealId === meal.id) return;
    this.markingThawMealId = meal.id;
    this.mealService.markMealAsThawed(meal.id).subscribe({
      next: () => {
        this.markingThawMealId = null;
        this.pendingThawMeals = this.pendingThawMeals.filter(
          (m) => m.id !== meal.id
        );
        if (this.pendingThawMeals.length === 0) {
          this.showThawDialog = false;
        }
      },
      error: () => {
        this.markingThawMealId = null;
      },
    });
  }

  isMealToday(dateValue: Date | string): boolean {
    const mealDate = new Date(dateValue);
    const today = new Date();
    return (
      mealDate.getFullYear() === today.getFullYear() &&
      mealDate.getMonth() === today.getMonth() &&
      mealDate.getDate() === today.getDate()
    );
  }

  @HostListener('window:resize', ['$event'])
  onResize(event: any) {
    this.checkScreenWidth();
  }

  ionViewWillEnter() {}

  private updateAuthRouteFlag(url: string): void {
    const cleanUrl = (url || '').split('?')[0];
    this.isAuthRoute = this.AUTH_ROUTES.some((r) => cleanUrl.startsWith(r));
  }

  checkScreenWidth() {
    this.isMobile = window.innerWidth < 640; // Tailwind 'sm' breakpoint (640px)
  }

  public closeUpdateDialog(): void {
    this.acknowledgeUpdate = true;
  }

  async setStatusBarStyle() {
    // You can choose between Default, Light, or Dark style for the text/icons
    await StatusBar.setStyle({ style: Style.Default }); // Or Style.Light for dark backgrounds
    await StatusBar.setOverlaysWebView({ overlay: false }); // Prevent overlay
  }

  async setStatusBarBackgroundColor() {
    // Set your desired background color here (hexadecimal or CSS color name)
    await StatusBar.setBackgroundColor({ color: '#f0f0f0' }); // Example: Light gray
  }
}
