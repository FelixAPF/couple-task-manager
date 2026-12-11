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
  isAuthRoute: boolean = false;

  private readonly AUTH_ROUTES = ['/login', '/register', '/privacy-policy', '/server-error'];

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
    private authService: AuthService // <-- add this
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
        const serverVersion = parseFloat(version).toFixed(4);
        const clientVersion = parseFloat(ClientVersion.version).toFixed(4);
        if (serverVersion > clientVersion) {
          this.outdatedVersion = true;
          this.showUpdateDialog = true;
        }
      })
    );

    if (this.platform.ANDROID) {
      this.setStatusBarBackgroundColor();
      this.setStatusBarStyle();
    }

    // ✅ ONLY load household after user is confirmed authenticated
    this.subscription.add(
      this.authService.isLoggedIn$
        .pipe(
          filter((isLoggedIn) => isLoggedIn),
          switchMap(() => this.householdService.retrieveHousehold())
        )
        .subscribe((household) => {
          this.householdService.setHousehold(household);
        })
    );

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
    if (this.backButtonListener) {
      this.backButtonListener.remove();
    }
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
