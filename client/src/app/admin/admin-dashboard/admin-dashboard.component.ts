import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin, of } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import { ChartModule } from 'primeng/chart';
import { ConfirmationService, MessageService } from 'primeng/api';
import {
  AdminBroadcastRequest,
  AdminGeminiMonitorDto,
  AdminHouseholdDto,
  AdminHouseholdModules,
  AdminOverviewDto,
  AdminServerLogEntryDto,
  AdminService,
  AdminUserDto,
  GeminiRequestLogItem,
} from '../../service/admin.service';
import {
  AppLogService,
  LogLevel,
  UnifiedLogEntry,
} from '../../service/app-log.service';
import { AuthService } from '../../service/auth.service';
import {
  ReleaseNotes,
  ReleaseNotesService,
} from '../../service/release-notes.service';
import {
  API_FAST_TIMEOUT_MS,
  OfflineStateService,
} from '../../service/offline-state.service';
import { SharedModule } from '../../shared.module';
import {
  AdminLoginMetrics,
  UserSortOrder,
  canConfirmUserDeletion,
  computeLoginMetrics,
  formatLastLoginRelative,
  getLastLoginSeverity,
  sortAdminUsers,
} from '../../utils/admin-login.utils';

export type AdminSectionTab = 'overview' | 'households' | 'users' | 'gemini' | 'releases' | 'logs' | 'system';

interface ModuleToggleOption {
  key: keyof AdminHouseholdModules;
  label: string;
  icon: string;
}

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [FormsModule, ChartModule, SharedModule],
  templateUrl: './admin-dashboard.component.html',
  styleUrls: ['./admin-dashboard.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService, ConfirmationService],
})
export class AdminDashboardComponent implements OnInit, OnDestroy {
  activeTab: AdminSectionTab = 'overview';
  loading = true;
  currentUserEmail = '';

  overview: AdminOverviewDto | null = null;
  households: AdminHouseholdDto[] = [];
  users: AdminUserDto[] = [];
  geminiMonitor: AdminGeminiMonitorDto | null = null;

  // Logs state (local app console + cached/live server logs)
  serverLogs: UnifiedLogEntry[] = [];
  loadingServerLogs = false;
  logsUsingCache = false;
  logsSearch = '';
  logsSourceFilter: 'ALL' | 'APP' | 'SERVER' = 'ALL';
  logsLevelFilter: 'ALL' | LogLevel = 'ALL';
  expandedLogIds = new Set<string>();
  logsAutoRefresh = false;
  private logsPollTimer: ReturnType<typeof setInterval> | null = null;

  householdSearch = '';
  userSearch = '';
  userRoleFilter: 'ALL' | 'ADMIN' | 'USER' = 'ALL';
  userSortOrder: UserSortOrder = 'RECENT_LOGIN';
  geminiSearch = '';
  geminiStatusFilter: 'ALL' | 'SUCCESS' | 'ERROR' = 'ALL';

  expandedHouseholdId: number | null = null;
  pointsDeltaByUser: Record<number, number> = {};

  activityChartData: any = null;
  chartOptions: any = null;

  broadcast: AdminBroadcastRequest = {
    scope: 'ALL',
    targetId: null,
    title: '',
    message: '',
    type: 'GENERIC',
  };
  sendingBroadcast = false;
  cleaningTokens = false;
  deleteUserDialogVisible = false;
  userPendingDelete: AdminUserDto | null = null;
  deleteConfirmationInput = '';
  deletingUser = false;

  // Manual Release Notes ("Nouveautés") publisher state
  releaseForm = this.createEmptyReleaseForm();
  releaseUsingServerOverride = false;
  loadingReleaseNotes = false;
  savingReleaseNotes = false;
  clearingReleaseNotes = false;
  processingReleaseImage = false;
  releaseImageSizeKb: number | null = null;
  releaseImageError = '';
  releaseNotesLoadedOnce = false;

  readonly releaseRoutePresets: { label: string; route: string }[] = [
    { label: 'Accueil', route: '/dashboard' },
    { label: 'Tâches', route: '/tasks' },
    { label: 'Repas', route: '/meals' },
    { label: 'Épicerie', route: '/shopping-list' },
    { label: 'Pokédex', route: '/pokedex' },
    { label: 'Nutrition', route: '/food-tracking' },
    { label: 'Finances', route: '/finance/dashboard' },
    { label: 'Foyer', route: '/household/manage' },
  ];

  readonly moduleOptions: ModuleToggleOption[] = [
    { key: 'enableTasks', label: 'Tâches', icon: 'pi pi-check-square' },
    { key: 'enableMeal', label: 'Repas & Recettes', icon: 'pi pi-utensils' },
    { key: 'enableShoppingList', label: 'Épicerie', icon: 'pi pi-shopping-cart' },
    { key: 'enableWaysToCare', label: 'Petites attentions', icon: 'pi pi-heart' },
    { key: 'enableToDoList', label: 'To-Do', icon: 'pi pi-list-check' },
    { key: 'enableWishList', label: 'Liste de souhaits', icon: 'pi pi-gift' },
    { key: 'enableTravelChecklist', label: 'Voyages', icon: 'pi pi-globe' },
    { key: 'enableFoodIntakeTracking', label: 'Suivi nutrition', icon: 'pi pi-chart-line' },
  ];

  readonly userRoleFilterOptions = [
    { label: 'Tous les rôles', value: 'ALL' },
    { label: 'Admins', value: 'ADMIN' },
    { label: 'Utilisateurs', value: 'USER' },
  ];

  readonly userSortOptions: { label: string; value: UserSortOrder }[] = [
    { label: 'Connexion récente', value: 'RECENT_LOGIN' },
    { label: 'Plus ancienne d’abord', value: 'OLDEST_LOGIN' },
    { label: 'Nom (A-Z)', value: 'NAME' },
    { label: 'Ordre par défaut', value: 'DEFAULT' },
  ];

  readonly geminiStatusFilterOptions = [
    { label: 'Tous les statuts', value: 'ALL' },
    { label: 'Réussis', value: 'SUCCESS' },
    { label: 'Erreurs', value: 'ERROR' },
  ];

  readonly logsSourceFilterOptions: { label: string; value: 'ALL' | 'APP' | 'SERVER' }[] = [
    { label: 'Toutes les sources', value: 'ALL' },
    { label: 'App (Local)', value: 'APP' },
    { label: 'Serveur', value: 'SERVER' },
  ];

  readonly logsLevelFilterOptions: { label: string; value: 'ALL' | LogLevel }[] = [
    { label: 'Tous les niveaux', value: 'ALL' },
    { label: 'ERROR', value: 'ERROR' },
    { label: 'WARN', value: 'WARN' },
    { label: 'INFO', value: 'INFO' },
    { label: 'DEBUG', value: 'DEBUG' },
  ];

  readonly broadcastScopes = [
    { label: 'Tous les utilisateurs', value: 'ALL' },
    { label: 'Un foyer spécifique', value: 'HOUSEHOLD' },
    { label: 'Un utilisateur spécifique', value: 'USER' },
  ];

  readonly notificationTypes = [
    { label: 'Général (Dashboard)', value: 'GENERIC' },
    { label: 'Tâches', value: 'TASK' },
    { label: 'Repas', value: 'MEAL' },
    { label: 'Épicerie', value: 'SHOPPING' },
    { label: 'Pokédex / Blind Box', value: 'POKEDEX' },
  ];

  constructor(
    private adminService: AdminService,
    private authService: AuthService,
    private appLogService: AppLogService,
    private releaseNotesService: ReleaseNotesService,
    public offlineState: OfflineStateService,
    private messageService: MessageService,
    private confirmationService: ConfirmationService
  ) {}

  ngOnInit(): void {
    const user = this.authService.getCurrentUser();
    this.currentUserEmail = user?.sub || user?.email || '';
    this.serverLogs = this.appLogService.serverLogsCache();
    this.logsUsingCache = this.serverLogs.length > 0;
    this.loadAll();
  }

  ngOnDestroy(): void {
    this.stopLogsAutoRefresh();
  }

  loadAll(): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.loading = false;
      this.logsUsingCache = true;
      this.serverLogs = this.appLogService.serverLogsCache();
      this.activeTab = 'logs';
      this.messageService.add({
        severity: 'warn',
        summary: 'Mode hors ligne',
        detail: 'Affichage des journaux locaux de l’application.',
      });
      return;
    }

    this.loading = true;
    forkJoin({
      overview: this.adminService.getOverview().pipe(timeout(API_FAST_TIMEOUT_MS)),
      households: this.adminService.getHouseholds().pipe(timeout(API_FAST_TIMEOUT_MS)),
      users: this.adminService.getUsers().pipe(timeout(API_FAST_TIMEOUT_MS)),
      geminiMonitor: this.adminService
        .getGeminiUsage()
        .pipe(timeout(API_FAST_TIMEOUT_MS), catchError(() => of(null))),
      serverLogs: this.adminService
        .getServerLogs(undefined, undefined, 300)
        .pipe(timeout(API_FAST_TIMEOUT_MS), catchError(() => of(null))),
    }).subscribe({
      next: ({ overview, households, users, geminiMonitor, serverLogs }) => {
        this.overview = overview;
        this.households = households;
        this.users = users;
        this.geminiMonitor = geminiMonitor;
        if (serverLogs !== null) {
          this.applyServerLogs(serverLogs);
        } else {
          this.logsUsingCache = true;
        }
        for (const u of users) {
          if (this.pointsDeltaByUser[u.id] === undefined) {
            this.pointsDeltaByUser[u.id] = 10;
          }
        }
        this.buildChart();
        this.loading = false;
      },
      error: (err) => {
        console.error('Failed to load admin dashboard data', err);
        this.loading = false;
        this.logsUsingCache = true;
        this.serverLogs = this.appLogService.serverLogsCache();
        this.messageService.add({
          severity: 'warn',
          summary: 'Serveur inaccessible',
          detail: 'Les journaux locaux restent consultables dans l’onglet Logs.',
        });
      },
    });
  }

  // --- App & Server Logs ---

  openLogsTab(): void {
    this.activeTab = 'logs';
    if (!this.offlineState.isOffline() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      this.refreshServerLogs(true);
    }
  }

  openReleasesTab(): void {
    this.activeTab = 'releases';
    if (!this.releaseNotesLoadedOnce) {
      this.loadReleaseNotesAdmin();
    }
  }

  selectTab(tab: AdminSectionTab): void {
    if (tab === 'logs') {
      this.openLogsTab();
      return;
    }
    if (tab === 'releases') {
      this.openReleasesTab();
      return;
    }
    this.activeTab = tab;
  }

  private createEmptyReleaseForm() {
    return {
      version: '',
      date: new Date().toISOString().slice(0, 10),
      title: '',
      summary: '',
      highlightsText: '',
      imageUrl: null as string | null,
      ctaLabel: '',
      ctaRoute: '',
    };
  }

  loadReleaseNotesAdmin(): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.releaseNotesLoadedOnce = true;
      this.loadBundledReleaseNotesJson(true);
      return;
    }

    this.loadingReleaseNotes = true;
    this.adminService
      .getReleaseNotes()
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
        next: (notes) => {
          this.loadingReleaseNotes = false;
          this.releaseNotesLoadedOnce = true;
          if (notes?.version && notes.title) {
            this.releaseUsingServerOverride = true;
            this.applyReleaseNotesToForm(notes);
          } else {
            this.releaseUsingServerOverride = false;
            this.loadBundledReleaseNotesJson(true);
          }
        },
        error: () => {
          this.loadingReleaseNotes = false;
          this.releaseNotesLoadedOnce = true;
          this.releaseUsingServerOverride = false;
          this.loadBundledReleaseNotesJson(true);
          this.messageService.add({
            severity: 'warn',
            summary: 'Serveur inaccessible',
            detail: 'Impossible de charger la note serveur. Chargement du JSON intégré.',
          });
        },
      });
  }

  loadBundledReleaseNotesJson(silent = false): void {
    this.releaseNotesService.fetchBundledJson().subscribe((notes) => {
      if (notes?.version && notes.title) {
        this.applyReleaseNotesToForm(notes);
        if (!silent) {
          this.messageService.add({
            severity: 'info',
            summary: 'JSON chargé',
            detail: `Modèle v${notes.version} chargé depuis le JSON intégré.`,
          });
        }
      } else if (!silent) {
        this.messageService.add({
          severity: 'warn',
          summary: 'Aucun JSON',
          detail: 'Impossible de lire releases/latest.json.',
        });
      }
    });
  }

  private applyReleaseNotesToForm(notes: ReleaseNotes): void {
    this.releaseForm = {
      version: notes.version || '',
      date: notes.date || new Date().toISOString().slice(0, 10),
      title: notes.title || '',
      summary: notes.summary || '',
      highlightsText: (notes.highlights || []).join('\n'),
      imageUrl: notes.imageUrl || null,
      ctaLabel: notes.ctaLabel || '',
      ctaRoute: notes.ctaRoute || '',
    };
    this.releaseImageError = '';
    this.updateReleaseImageSize(this.releaseForm.imageUrl);
  }

  private updateReleaseImageSize(imageUrl: string | null): void {
    if (imageUrl && imageUrl.startsWith('data:image/')) {
      const commaIdx = imageUrl.indexOf(',');
      const b64Len = commaIdx >= 0 ? imageUrl.length - commaIdx - 1 : imageUrl.length;
      this.releaseImageSizeKb = Math.round((b64Len * 3) / 4 / 1024);
    } else {
      this.releaseImageSizeKb = null;
    }
  }

  onReleaseImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.releaseImageError = 'Veuillez sélectionner une image (PNG, JPEG ou WebP).';
      return;
    }

    this.processingReleaseImage = true;
    this.releaseImageError = '';

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          let dataUrl = this.compressImageToJpeg(img, 1280, 0.82);
          if (dataUrl.length > 2_000_000) {
            dataUrl = this.compressImageToJpeg(img, 960, 0.68);
          }
          if (dataUrl.length > 2_400_000) {
            this.releaseImageError = 'Image encore trop volumineuse après compression (~1,8 Mo max).';
            this.processingReleaseImage = false;
            return;
          }
          this.releaseForm.imageUrl = dataUrl;
          this.updateReleaseImageSize(dataUrl);
          this.processingReleaseImage = false;
        } catch {
          this.releaseImageError = 'Impossible de traiter cette image.';
          this.processingReleaseImage = false;
        }
      };
      img.onerror = () => {
        this.releaseImageError = 'Fichier image invalide ou corrompu.';
        this.processingReleaseImage = false;
      };
      img.src = reader.result as string;
    };
    reader.onerror = () => {
      this.releaseImageError = 'Erreur lors de la lecture du fichier.';
      this.processingReleaseImage = false;
    };
    reader.readAsDataURL(file);
  }

  private compressImageToJpeg(
    img: HTMLImageElement,
    maxWidth: number,
    quality: number
  ): string {
    const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  }

  removeReleaseImage(): void {
    this.releaseForm.imageUrl = null;
    this.releaseImageSizeKb = null;
    this.releaseImageError = '';
  }

  applyReleaseRoutePreset(route: string): void {
    this.releaseForm.ctaRoute = route;
  }

  get previewHighlights(): string[] {
    return (this.releaseForm.highlightsText || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 10);
  }

  get previewReleaseNotes(): ReleaseNotes {
    return {
      version: this.releaseForm.version.trim(),
      date: this.releaseForm.date.trim() || undefined,
      title: this.releaseForm.title.trim(),
      summary: this.releaseForm.summary.trim() || undefined,
      imageUrl: this.releaseForm.imageUrl?.trim() || null,
      ctaLabel: this.releaseForm.ctaLabel.trim() || null,
      ctaRoute: this.releaseForm.ctaRoute.trim() || null,
      highlights: this.previewHighlights,
    };
  }

  get isReleaseRouteInvalid(): boolean {
    const route = this.releaseForm.ctaRoute.trim();
    return Boolean(route && (!route.startsWith('/') || route.startsWith('//')));
  }

  get isReleaseFormValid(): boolean {
    return (
      this.releaseForm.version.trim().length > 0 &&
      this.releaseForm.title.trim().length > 0 &&
      !this.isReleaseRouteInvalid &&
      !this.processingReleaseImage
    );
  }

  saveReleaseNotes(): void {
    if (!this.isReleaseFormValid || this.savingReleaseNotes) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Champs requis',
        detail: 'Indiquez au moins la version, le titre et une route interne valide (/...).',
      });
      return;
    }

    const payload = this.previewReleaseNotes;
    this.savingReleaseNotes = true;
    this.adminService.publishReleaseNotes(payload).subscribe({
      next: (saved) => {
        this.savingReleaseNotes = false;
        this.releaseUsingServerOverride = true;
        this.applyReleaseNotesToForm(saved);
        this.releaseNotesService.latestNotes.set(saved);
        this.messageService.add({
          severity: 'success',
          summary: 'Nouveautés publiées',
          detail: `La version v${saved.version} sera affichée à tous les utilisateurs.`,
        });
      },
      error: (err) => {
        this.savingReleaseNotes = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Publication refusée',
          detail:
            err?.error?.message ||
            'Impossible de publier ces notes de version.',
        });
      },
    });
  }

  confirmClearReleaseNotes(): void {
    this.confirmationService.confirm({
      header: 'Revenir au JSON intégré ?',
      message:
        'Cela supprimera la version publiée manuellement sur le serveur. L’application affichera à nouveau le fichier releases/latest.json intégré.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Revenir au JSON',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-warning',
      accept: () => {
        this.clearingReleaseNotes = true;
        this.adminService.clearReleaseNotes().subscribe({
          next: () => {
            this.clearingReleaseNotes = false;
            this.releaseUsingServerOverride = false;
            this.releaseNotesService.fetchBundledJson().subscribe((fallback) => {
              this.releaseNotesService.latestNotes.set(fallback);
              if (fallback?.version && fallback.title) {
                this.applyReleaseNotesToForm(fallback);
              }
            });
            this.messageService.add({
              severity: 'success',
              summary: 'Override supprimé',
              detail: 'Retour au fichier releases/latest.json intégré.',
            });
          },
          error: () => {
            this.clearingReleaseNotes = false;
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de supprimer la note serveur.',
            });
          },
        });
      },
    });
  }

  refreshServerLogs(silent = false): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.logsUsingCache = true;
      this.serverLogs = this.appLogService.serverLogsCache();
      if (!silent) {
        this.messageService.add({
          severity: 'info',
          summary: 'Hors ligne',
          detail: 'Affichage des journaux locaux et du dernier cache serveur.',
        });
      }
      return;
    }

    this.loadingServerLogs = true;
    this.adminService
      .getServerLogs(undefined, undefined, 300)
      .pipe(timeout(API_FAST_TIMEOUT_MS))
      .subscribe({
        next: (entries) => {
          this.applyServerLogs(entries);
          this.loadingServerLogs = false;
        },
        error: () => {
          this.loadingServerLogs = false;
          this.logsUsingCache = true;
          this.serverLogs = this.appLogService.serverLogsCache();
          if (!silent) {
            this.messageService.add({
              severity: 'warn',
              summary: 'Cache utilisé',
              detail: 'Impossible de joindre les logs serveur. Cache local affiché.',
            });
          }
        },
      });
  }

  private applyServerLogs(entries: AdminServerLogEntryDto[]): void {
    const mapped: UnifiedLogEntry[] = (entries || []).map((e) => ({
      id: `srv-${e.id}`,
      timestamp: e.timestamp,
      level: this.normalizeLogLevel(e.level),
      source: 'SERVER',
      logger: e.logger || 'server',
      thread: e.thread || null,
      message: e.message || '',
      detail: e.detail || null,
    }));
    this.serverLogs = mapped;
    this.logsUsingCache = false;
    this.appLogService.saveServerLogsCache(mapped);
  }

  private normalizeLogLevel(level?: string): LogLevel {
    const upper = (level || 'INFO').toUpperCase();
    if (upper === 'ERROR' || upper === 'FATAL') return 'ERROR';
    if (upper === 'WARN' || upper === 'WARNING') return 'WARN';
    if (upper === 'DEBUG' || upper === 'TRACE') return 'DEBUG';
    return 'INFO';
  }

  get appLogs(): UnifiedLogEntry[] {
    return this.appLogService.appLogs();
  }

  get combinedLogs(): UnifiedLogEntry[] {
    return [...this.appLogs, ...this.serverLogs].sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp)
    );
  }

  get filteredLogs(): UnifiedLogEntry[] {
    const q = this.logsSearch.trim().toLowerCase();
    return this.combinedLogs.filter((entry) => {
      if (this.logsSourceFilter !== 'ALL' && entry.source !== this.logsSourceFilter) {
        return false;
      }
      if (this.logsLevelFilter !== 'ALL' && entry.level !== this.logsLevelFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.logger.toLowerCase().includes(q) ||
        (entry.route && entry.route.toLowerCase().includes(q)) ||
        (entry.detail && entry.detail.toLowerCase().includes(q)) ||
        (entry.thread && entry.thread.toLowerCase().includes(q))
      );
    });
  }

  get logsErrorCount(): number {
    return this.combinedLogs.filter((l) => l.level === 'ERROR').length;
  }

  get logsWarnCount(): number {
    return this.combinedLogs.filter((l) => l.level === 'WARN').length;
  }

  getLogLevelClass(level: LogLevel): string {
    switch (level) {
      case 'ERROR':
        return 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border-rose-200 dark:border-rose-800/60';
      case 'WARN':
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-200 dark:border-amber-800/60';
      case 'DEBUG':
        return 'bg-surface-200/80 text-surface-600 dark:bg-surface-800 dark:text-surface-300 border-surface-300 dark:border-surface-700';
      default:
        return 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 border-sky-200 dark:border-sky-800/60';
    }
  }

  toggleLogExpand(id: string): void {
    if (this.expandedLogIds.has(id)) {
      this.expandedLogIds.delete(id);
    } else {
      this.expandedLogIds.add(id);
    }
  }

  toggleLogsAutoRefresh(): void {
    this.logsAutoRefresh = !this.logsAutoRefresh;
    if (this.logsAutoRefresh) {
      this.startLogsAutoRefresh();
    } else {
      this.stopLogsAutoRefresh();
    }
  }

  private startLogsAutoRefresh(): void {
    this.stopLogsAutoRefresh();
    this.logsPollTimer = setInterval(() => {
      if (this.activeTab === 'logs' && !this.offlineState.isOffline()) {
        this.refreshServerLogs(true);
      }
    }, 5000);
  }

  private stopLogsAutoRefresh(): void {
    if (this.logsPollTimer) {
      clearInterval(this.logsPollTimer);
      this.logsPollTimer = null;
    }
  }

  copyFilteredLogs(): void {
    const text = this.appLogService.formatLogsForExport(this.filteredLogs);
    if (!text) {
      this.messageService.add({
        severity: 'info',
        summary: 'Aucun log',
        detail: 'Rien à copier avec les filtres actuels.',
      });
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).then(
        () =>
          this.messageService.add({
            severity: 'success',
            summary: 'Copié',
            detail: `${this.filteredLogs.length} ligne(s) copiée(s) dans le presse-papiers.`,
          }),
        () =>
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Impossible d’accéder au presse-papiers.',
          })
      );
    }
  }

  exportFilteredLogs(): void {
    const text = this.appLogService.formatLogsForExport(this.filteredLogs);
    if (!text || typeof Blob === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `coupletasks-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
    a.click();
    URL.revokeObjectURL(url);
  }

  clearLocalAppLogs(): void {
    this.appLogService.clearAppLogs();
    this.expandedLogIds.clear();
    this.messageService.add({
      severity: 'success',
      summary: 'Logs app effacés',
      detail: 'L’historique local de console a été vidé.',
    });
  }

  confirmClearServerLogs(): void {
    this.confirmationService.confirm({
      header: 'Vider les logs serveur ?',
      message: 'Cette action effacera le tampon mémoire des logs serveur (et le cache local serveur).',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Vider',
      rejectLabel: 'Annuler',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => {
        this.adminService.clearServerLogs().subscribe({
          next: () => {
            this.serverLogs = [];
            this.appLogService.clearServerLogsCache();
            this.messageService.add({
              severity: 'success',
              summary: 'Logs serveur vidés',
              detail: 'Le tampon mémoire a été réinitialisé.',
            });
          },
          error: () =>
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de vider les logs serveur (hors ligne ?).',
            }),
        });
      },
    });
  }

  get filteredHouseholds(): AdminHouseholdDto[] {
    const q = this.householdSearch.trim().toLowerCase();
    if (!q) return this.households;
    return this.households.filter(
      (h) =>
        h.name?.toLowerCase().includes(q) ||
        h.householdJoinKey?.toLowerCase().includes(q) ||
        h.members?.some(
          (m) =>
            m.name?.toLowerCase().includes(q) ||
            m.email?.toLowerCase().includes(q)
        )
    );
  }

  get filteredUsers(): AdminUserDto[] {
    const q = this.userSearch.trim().toLowerCase();
    const filtered = this.users.filter((u) => {
      if (this.userRoleFilter !== 'ALL' && u.role !== this.userRoleFilter) {
        return false;
      }
      if (!q) return true;
      return (
        u.name?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        u.householdName?.toLowerCase().includes(q)
      );
    });
    return sortAdminUsers(filtered, this.userSortOrder);
  }

  get loginMetrics(): AdminLoginMetrics {
    return computeLoginMetrics(this.users);
  }

  formatLastLoginRelative(iso?: string | null): string {
    return formatLastLoginRelative(iso);
  }

  getLastLoginSeverity(iso?: string | null): 'success' | 'info' | 'warn' | 'secondary' {
    return getLastLoginSeverity(iso);
  }

  get filteredGeminiLogs(): GeminiRequestLogItem[] {
    const logs = this.geminiMonitor?.logs || [];
    const q = this.geminiSearch.trim().toLowerCase();
    return logs.filter((log) => {
      if (this.geminiStatusFilter === 'SUCCESS' && !log.success) return false;
      if (this.geminiStatusFilter === 'ERROR' && log.success) return false;
      if (!q) return true;
      return (
        log.userName?.toLowerCase().includes(q) ||
        log.userEmail?.toLowerCase().includes(q) ||
        log.householdName?.toLowerCase().includes(q) ||
        log.promptSummary?.toLowerCase().includes(q) ||
        log.modelName?.toLowerCase().includes(q) ||
        log.feature?.toLowerCase().includes(q)
      );
    });
  }

  formatGeminiFeature(feature: string): string {
    switch (feature) {
      case 'RECIPE_SINGLE_IMAGE':
        return 'Image recette';
      case 'RECIPE_IMPORT_IMAGE':
        return 'Import photo recette';
      case 'RECIPE_IMPORT_URL':
        return 'Import URL recette';
      case 'RECIPE_BULK_IMAGE':
        return 'Recettes IA en lot';
      case 'RECIPE_IMAGE':
        return 'Génération image';
      default:
        return feature || 'Gemini API';
    }
  }

  get householdSelectOptions() {
    return this.households.map((h) => ({
      label: `${h.name} (${h.usersCount} membres)`,
      value: h.id,
    }));
  }

  get userSelectOptions() {
    return this.users.map((u) => ({
      label: `${u.name || u.email} (${u.email})`,
      value: u.id,
    }));
  }

  toggleHouseholdExpand(householdId: number): void {
    this.expandedHouseholdId =
      this.expandedHouseholdId === householdId ? null : householdId;
  }

  onToggleHouseholdModule(
    household: AdminHouseholdDto,
    key: keyof AdminHouseholdModules,
    value: boolean
  ): void {
    const previous = household[key];
    household[key] = value;

    this.adminService
      .updateHouseholdModules(household.id, { [key]: value })
      .subscribe({
        next: (updated) => {
          Object.assign(household, updated);
          this.messageService.add({
            severity: 'success',
            summary: 'Module mis à jour',
            detail: `${household.name} mis à jour.`,
          });
        },
        error: () => {
          household[key] = previous;
          this.messageService.add({
            severity: 'error',
            summary: 'Erreur',
            detail: 'Échec de la mise à jour du module.',
          });
        },
      });
  }

  regenerateJoinKey(household: AdminHouseholdDto): void {
    this.confirmationService.confirm({
      message: `Régénérer la clé d'invitation de « ${household.name} » ? L'ancienne clé ne fonctionnera plus.`,
      header: 'Nouvelle clé d’invitation',
      icon: 'pi pi-key',
      accept: () => {
        this.adminService.regenerateHouseholdJoinKey(household.id).subscribe({
          next: (updated) => {
            Object.assign(household, updated);
            this.messageService.add({
              severity: 'success',
              summary: 'Clé régénérée',
              detail: 'La nouvelle clé d’invitation est active.',
            });
          },
          error: () => {
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de régénérer la clé.',
            });
          },
        });
      },
    });
  }

  copyJoinKey(joinKey: string): void {
    navigator.clipboard?.writeText(joinKey);
    this.messageService.add({
      severity: 'info',
      summary: 'Copié',
      detail: 'Clé d’invitation copiée dans le presse-papiers.',
    });
  }

  toggleUserRole(user: AdminUserDto): void {
    const targetRole: 'USER' | 'ADMIN' =
      user.role === 'ADMIN' ? 'USER' : 'ADMIN';
    const actionLabel =
      targetRole === 'ADMIN' ? 'promouvoir Admin' : 'rétrograder Utilisateur';

    this.confirmationService.confirm({
      message: `Voulez-vous ${actionLabel} pour ${user.name || user.email} ?`,
      header: 'Confirmation du rôle',
      icon: 'pi pi-shield',
      accept: () => {
        this.adminService.updateUserRole(user.id, targetRole).subscribe({
          next: (updated) => {
            Object.assign(user, updated);
            this.loadOverviewOnly();
            this.messageService.add({
              severity: 'success',
              summary: 'Rôle modifié',
              detail: `${user.email} est maintenant ${updated.role}.`,
            });
          },
          error: (err) => {
            this.messageService.add({
              severity: 'error',
              summary: 'Action refusée',
              detail:
                err?.error?.message ||
                'Impossible de modifier le rôle de cet utilisateur.',
            });
          },
        });
      },
    });
  }

  adjustPoints(user: AdminUserDto, sign: 1 | -1): void {
    const magnitude = Math.abs(Number(this.pointsDeltaByUser[user.id] ?? 10));
    if (!magnitude) return;
    const delta = sign * magnitude;

    this.adminService.adjustUserRewardPoints(user.id, delta).subscribe({
      next: (updated) => {
        Object.assign(user, updated);
        this.messageService.add({
          severity: 'success',
          summary: 'Points ajustés',
          detail: `${user.name || user.email} : ${updated.rewardPoints} pts`,
        });
      },
      error: () => {
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de modifier les points.',
        });
      },
    });
  }

  revokeSessions(user: AdminUserDto): void {
    this.confirmationService.confirm({
      message: `Révoquer toutes les sessions actives (${user.activeSessionsCount}) de ${user.email} ?`,
      header: 'Révoquer les sessions',
      icon: 'pi pi-sign-out',
      accept: () => {
        this.adminService.revokeUserSessions(user.id).subscribe({
          next: (res) => {
            user.activeSessionsCount = 0;
            this.loadOverviewOnly();
            this.messageService.add({
              severity: 'success',
              summary: 'Sessions révoquées',
              detail: `${res.affectedCount} session(s) supprimée(s).`,
            });
          },
          error: () => {
            this.messageService.add({
              severity: 'error',
              summary: 'Erreur',
              detail: 'Impossible de révoquer les sessions.',
            });
          },
        });
      },
    });
  }

  openDeleteUserDialog(user: AdminUserDto): void {
    if (user.role === 'ADMIN' || user.email === this.currentUserEmail) {
      return;
    }
    this.userPendingDelete = user;
    this.deleteConfirmationInput = '';
    this.deletingUser = false;
    this.deleteUserDialogVisible = true;
  }

  closeDeleteUserDialog(): void {
    if (this.deletingUser) return;
    this.deleteUserDialogVisible = false;
    this.userPendingDelete = null;
    this.deleteConfirmationInput = '';
  }

  get isDeleteConfirmationValid(): boolean {
    return canConfirmUserDeletion(
      this.userPendingDelete,
      this.deleteConfirmationInput,
      this.currentUserEmail
    );
  }

  get pendingDeleteHouseholdMemberCount(): number {
    const hid = this.userPendingDelete?.householdId;
    if (!hid) return 0;
    return this.households.find((h) => h.id === hid)?.usersCount ?? 0;
  }

  confirmDeleteUser(): void {
    const target = this.userPendingDelete;
    if (!target || !this.isDeleteConfirmationValid || this.deletingUser) {
      return;
    }

    this.deletingUser = true;
    this.adminService.deleteUser(target.id).subscribe({
      next: (res) => {
        this.deletingUser = false;
        this.deleteUserDialogVisible = false;
        this.userPendingDelete = null;
        this.deleteConfirmationInput = '';
        this.messageService.add({
          severity: 'success',
          summary: 'Utilisateur supprimé',
          detail: res.message || `${target.email} a été supprimé.`,
        });
        this.loadAll();
      },
      error: (err) => {
        this.deletingUser = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Suppression impossible',
          detail:
            err?.error?.message ||
            `Impossible de supprimer ${target.email}.`,
        });
      },
    });
  }

  sendBroadcast(): void {
    if (!this.broadcast.title.trim() || !this.broadcast.message.trim()) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Champs requis',
        detail: 'Veuillez entrer un titre et un message.',
      });
      return;
    }
    if (this.broadcast.scope !== 'ALL' && !this.broadcast.targetId) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Cible requise',
        detail: 'Veuillez sélectionner un foyer ou un utilisateur cible.',
      });
      return;
    }

    this.sendingBroadcast = true;
    this.adminService.sendBroadcast(this.broadcast).subscribe({
      next: (res) => {
        this.sendingBroadcast = false;
        this.broadcast.title = '';
        this.broadcast.message = '';
        this.messageService.add({
          severity: 'success',
          summary: 'Notification envoyée',
          detail: `Envoyée à ${res.affectedCount} utilisateur(s).`,
        });
      },
      error: () => {
        this.sendingBroadcast = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Échec de l’envoi de la notification.',
        });
      },
    });
  }

  cleanupTokens(): void {
    this.cleaningTokens = true;
    this.adminService.cleanupExpiredTokens().subscribe({
      next: (res) => {
        this.cleaningTokens = false;
        this.loadOverviewOnly();
        this.messageService.add({
          severity: 'success',
          summary: 'Nettoyage terminé',
          detail: `${res.affectedCount} jeton(s) expiré(s) purgé(s).`,
        });
      },
      error: () => {
        this.cleaningTokens = false;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de nettoyer les jetons.',
        });
      },
    });
  }

  onTogglePartnerInspection(enabled: boolean): void {
    if (!this.overview) return;
    const prev = this.overview.partnerInspectionAllowed;
    this.overview.partnerInspectionAllowed = enabled;
    this.adminService.togglePartnerInspection(enabled).subscribe({
      next: () => {
        this.messageService.add({
          severity: 'success',
          summary: 'Paramètre enregistré',
          detail: enabled
            ? 'Inspection Pokédex partenaire activée.'
            : 'Inspection Pokédex partenaire désactivée.',
        });
      },
      error: () => {
        if (this.overview) this.overview.partnerInspectionAllowed = prev;
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de modifier ce paramètre.',
        });
      },
    });
  }

  private loadOverviewOnly(): void {
    this.adminService.getOverview().subscribe({
      next: (overview) => {
        this.overview = overview;
      },
    });
  }

  private buildChart(): void {
    const documentStyle = getComputedStyle(document.documentElement);
    const textColor =
      documentStyle.getPropertyValue('--text-color') || '#64748b';
    const surfaceBorder =
      documentStyle.getPropertyValue('--surface-border') || '#e2e8f0';

    const topHouseholds = [...this.households]
      .sort(
        (a, b) =>
          b.recipesCount + b.tasksCount + b.mealsCount -
          (a.recipesCount + a.tasksCount + a.mealsCount)
      )
      .slice(0, 10);

    this.activityChartData = {
      labels: topHouseholds.map((h) => h.name),
      datasets: [
        {
          label: 'Recettes',
          backgroundColor: '#ec4899',
          borderRadius: 6,
          data: topHouseholds.map((h) => h.recipesCount),
        },
        {
          label: 'Tâches',
          backgroundColor: '#6366f1',
          borderRadius: 6,
          data: topHouseholds.map((h) => h.tasksCount),
        },
        {
          label: 'Repas planifiés',
          backgroundColor: '#10b981',
          borderRadius: 6,
          data: topHouseholds.map((h) => h.mealsCount),
        },
        {
          label: 'Épicerie',
          backgroundColor: '#f59e0b',
          borderRadius: 6,
          data: topHouseholds.map((h) => h.shoppingItemsCount),
        },
      ],
    };

    this.chartOptions = {
      maintainAspectRatio: false,
      responsive: true,
      plugins: {
        legend: {
          labels: { color: textColor },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor },
          grid: { color: surfaceBorder, drawBorder: false },
        },
        y: {
          beginAtZero: true,
          ticks: { color: textColor, precision: 0 },
          grid: { color: surfaceBorder, drawBorder: false },
        },
      },
    };
  }
}
