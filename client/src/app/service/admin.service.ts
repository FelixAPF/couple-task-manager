import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../environment';
import { ReleaseNotes } from './release-notes.service';

export interface AdminMetricDto {
  householdName: string;
  numberOfUsers: number;
  numberOfRecipes: number;
}

export interface AdminOverviewDto {
  totalHouseholds: number;
  totalUsers: number;
  totalAdmins: number;
  totalRecipes: number;
  totalTasks: number;
  totalMeals: number;
  totalShoppingItems: number;
  pendingShoppingItems: number;
  totalLetters: number;
  totalReceipts: number;
  totalBlindBoxUnlocks: number;
  activeRefreshSessions: number;
  registeredPushDevices: number;
  appVersion: string;
  partnerInspectionAllowed: boolean;
  geminiConfigured: boolean;
  firebaseConfigured: boolean;
}

export interface AdminHouseholdMemberSummary {
  id: number;
  name: string;
  email: string;
  role: 'USER' | 'ADMIN';
  rewardPoints: number;
}

export interface AdminHouseholdModules {
  enableMeal: boolean;
  enableTasks: boolean;
  enableShoppingList: boolean;
  enableWaysToCare: boolean;
  enableToDoList: boolean;
  enableWishList: boolean;
  enableTravelChecklist: boolean;
  enableFoodIntakeTracking: boolean;
}

export interface AdminHouseholdDto extends AdminHouseholdModules {
  id: number;
  name: string;
  householdJoinKey: string;
  createdDate?: string;
  usersCount: number;
  recipesCount: number;
  tasksCount: number;
  mealsCount: number;
  shoppingItemsCount: number;
  members: AdminHouseholdMemberSummary[];
}

export interface AdminUserDto {
  id: number;
  name: string;
  email: string;
  role: 'USER' | 'ADMIN';
  householdId: number | null;
  householdName: string | null;
  rewardPoints: number;
  rewardColor?: string;
  imageUrl?: string;
  activeSessionsCount: number;
  pushDevicesCount: number;
  lastLoginAt?: string | null;
}

export interface AdminBroadcastRequest {
  scope: 'ALL' | 'HOUSEHOLD' | 'USER';
  targetId?: number | null;
  title: string;
  message: string;
  type: string;
}

export interface AdminActionResultDto {
  message: string;
  affectedCount: number;
}

export interface GeminiUserUsageSummary {
  userId: number | null;
  userName: string;
  userEmail: string | null;
  requestCount: number;
  totalTokens: number;
  lastRequestAt: string | null;
}

export interface GeminiRequestLogItem {
  id: number;
  createdAt: string;
  userId: number | null;
  userName: string | null;
  userEmail: string | null;
  householdName: string | null;
  feature: string;
  modelName: string;
  promptSummary: string | null;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  httpStatus: number | null;
  success: boolean;
  durationMs: number | null;
  errorMessage: string | null;
}

export interface AdminServerLogEntryDto {
  id: number;
  timestamp: string;
  level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | string;
  logger: string;
  thread?: string;
  message: string;
  detail?: string | null;
}

export interface AdminGeminiMonitorDto {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  requestsLast24h: number;
  totalTokens: number;
  promptTokens: number;
  candidatesTokens: number;
  tokensLast24h: number;
  userSummaries: GeminiUserUsageSummary[];
  logs: GeminiRequestLogItem[];
}

@Injectable({
  providedIn: 'root',
})
export class AdminService {
  private readonly baseUrl = `${environment.apiUrl}admin`;

  constructor(private http: HttpClient) {}

  getMetrics(): Observable<AdminMetricDto[]> {
    return this.http.get<AdminMetricDto[]>(`${this.baseUrl}/metrics`);
  }

  getOverview(): Observable<AdminOverviewDto> {
    return this.http.get<AdminOverviewDto>(`${this.baseUrl}/overview`);
  }

  getHouseholds(): Observable<AdminHouseholdDto[]> {
    return this.http.get<AdminHouseholdDto[]>(`${this.baseUrl}/households`);
  }

  updateHouseholdModules(
    householdId: number,
    modules: Partial<AdminHouseholdModules>
  ): Observable<AdminHouseholdDto> {
    return this.http.patch<AdminHouseholdDto>(
      `${this.baseUrl}/households/${householdId}/modules`,
      modules
    );
  }

  regenerateHouseholdJoinKey(householdId: number): Observable<AdminHouseholdDto> {
    return this.http.post<AdminHouseholdDto>(
      `${this.baseUrl}/households/${householdId}/regenerate-join-key`,
      {}
    );
  }

  getUsers(): Observable<AdminUserDto[]> {
    return this.http.get<AdminUserDto[]>(`${this.baseUrl}/users`);
  }

  updateUserRole(
    userId: number,
    role: 'USER' | 'ADMIN'
  ): Observable<AdminUserDto> {
    return this.http.patch<AdminUserDto>(`${this.baseUrl}/users/${userId}/role`, {
      role,
    });
  }

  adjustUserRewardPoints(
    userId: number,
    delta: number
  ): Observable<AdminUserDto> {
    return this.http.post<AdminUserDto>(
      `${this.baseUrl}/users/${userId}/reward-points`,
      { delta }
    );
  }

  revokeUserSessions(userId: number): Observable<AdminActionResultDto> {
    return this.http.delete<AdminActionResultDto>(
      `${this.baseUrl}/users/${userId}/sessions`
    );
  }

  deleteUser(userId: number): Observable<AdminActionResultDto> {
    return this.http.delete<AdminActionResultDto>(
      `${this.baseUrl}/users/${userId}`
    );
  }

  sendBroadcast(
    request: AdminBroadcastRequest
  ): Observable<AdminActionResultDto> {
    return this.http.post<AdminActionResultDto>(
      `${this.baseUrl}/notifications/broadcast`,
      request
    );
  }

  cleanupExpiredTokens(): Observable<AdminActionResultDto> {
    return this.http.post<AdminActionResultDto>(
      `${this.baseUrl}/maintenance/cleanup-tokens`,
      {}
    );
  }

  togglePartnerInspection(enabled: boolean): Observable<void> {
    return this.http.put<void>(
      `${this.baseUrl}/settings/partner-inspection?enabled=${enabled}`,
      {}
    );
  }

  getGeminiUsage(): Observable<AdminGeminiMonitorDto> {
    return this.http.get<AdminGeminiMonitorDto>(`${this.baseUrl}/gemini-usage`);
  }

  getServerLogs(
    level?: string,
    search?: string,
    limit: number = 300
  ): Observable<AdminServerLogEntryDto[]> {
    const params: Record<string, string> = { limit: String(limit) };
    if (level && level !== 'ALL') {
      params['level'] = level;
    }
    if (search && search.trim()) {
      params['search'] = search.trim();
    }
    return this.http.get<AdminServerLogEntryDto[]>(`${this.baseUrl}/logs`, {
      params,
    });
  }

  clearServerLogs(): Observable<AdminActionResultDto> {
    return this.http.delete<AdminActionResultDto>(`${this.baseUrl}/logs`);
  }

  getReleaseNotes(): Observable<ReleaseNotes | null> {
    return this.http.get<ReleaseNotes | null>(`${this.baseUrl}/release-notes`);
  }

  publishReleaseNotes(notes: ReleaseNotes): Observable<ReleaseNotes> {
    return this.http.put<ReleaseNotes>(`${this.baseUrl}/release-notes`, notes);
  }

  clearReleaseNotes(): Observable<AdminActionResultDto> {
    return this.http.delete<AdminActionResultDto>(`${this.baseUrl}/release-notes`);
  }
}
