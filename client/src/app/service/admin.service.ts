import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../environment';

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
}
