import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ChartModule } from 'primeng/chart';
import { ConfirmationService, MessageService } from 'primeng/api';
import {
  AdminBroadcastRequest,
  AdminGeminiMonitorDto,
  AdminHouseholdDto,
  AdminHouseholdModules,
  AdminOverviewDto,
  AdminService,
  AdminUserDto,
  GeminiRequestLogItem,
} from '../../service/admin.service';
import { AuthService } from '../../service/auth.service';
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

export type AdminSectionTab = 'overview' | 'households' | 'users' | 'gemini' | 'system';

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
export class AdminDashboardComponent implements OnInit {
  activeTab: AdminSectionTab = 'overview';
  loading = true;
  currentUserEmail = '';

  overview: AdminOverviewDto | null = null;
  households: AdminHouseholdDto[] = [];
  users: AdminUserDto[] = [];
  geminiMonitor: AdminGeminiMonitorDto | null = null;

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
    private messageService: MessageService,
    private confirmationService: ConfirmationService
  ) {}

  ngOnInit(): void {
    const user = this.authService.getCurrentUser();
    this.currentUserEmail = user?.sub || user?.email || '';
    this.loadAll();
  }

  loadAll(): void {
    this.loading = true;
    forkJoin({
      overview: this.adminService.getOverview(),
      households: this.adminService.getHouseholds(),
      users: this.adminService.getUsers(),
      geminiMonitor: this.adminService.getGeminiUsage().pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ overview, households, users, geminiMonitor }) => {
        this.overview = overview;
        this.households = households;
        this.users = users;
        this.geminiMonitor = geminiMonitor;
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
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de charger les données administrateur.',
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
