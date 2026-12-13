import {
  Component,
  HostListener,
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
import {
  asyncScheduler,
  delay,
  filter,
  observeOn,
  Subscription,
  switchMap,
} from 'rxjs';
import * as ClientVersion from '../../version.json';
import { HouseholdService } from './service/household.service';
import { PushNotificationService } from './service/push.notification.service';
import { AuthService } from './service/auth.service';
import { MealService } from './service/meal.service';
import { Meal } from './model/meals';
import { isNewerVersion } from './utils/version.utils';
import { SpotifyGameService } from './games/spot-the-year/spotify-game.service';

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
  showThawDialog: boolean = false;
  pendingThawMeals: Meal[] = [];
  markingThawMealId: number | null = null;
  isAuthRoute: boolean = false;
  private isAuthenticated = false;

  private readonly AUTH_ROUTES = ['/login', '/register', '/privacy-policy', '/server-error', '/spotify-callback'];

  constructor(
    private translate: TranslateService,
    private loadingService: LoadingService,
    private primeng: PrimeNG,
    private router: Router,
    private location: Location,
    private platform: Platform,
    private dialogService: DialogService,
    private zone: NgZone,
    private versionService: VersionControlService,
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
    this.showUpdateDialog = false; // Close dialog on action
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

    this.subscription.add(
      this.versionService.retrieveVersion().subscribe((version) => {
        if (!this.platform.ANDROID) return;
        if (isNewerVersion(version, ClientVersion.version)) {
          this.outdatedVersion = true;
          this.showUpdateDialog = true;
        }
      })
    );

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
        this.householdService.retrieveHousehold().subscribe((household) => {
          this.householdService.setHousehold(household);
        });
        this.refreshPendingThawMeals();
      })
    );

    if (this.platform.ANDROID) {
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive && this.isAuthenticated) {
          this.zone.run(() => this.refreshPendingThawMeals());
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
                void this.router.navigate(['/games/spot-the-year']);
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
    this.mealService.getPendingThawMeals().subscribe({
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
