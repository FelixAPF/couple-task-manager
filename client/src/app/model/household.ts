export type GroceryChain = 'maxi' | 'metro' | 'superc' | 'iga';
export type GroceryPreferences = { postal?: string } & Partial<Record<GroceryChain, string>>;

export type GroceryBatchPeriodMode = 'CURRENT_WEEK' | 'AUTO_SPLIT';

export interface Household {
    id: number;
    name: string;
    householdJoinKey: string;
    members: HouseholdMember[];
    currentUser: HouseholdMember;
    enableWaysToCare: boolean;
    waysToCare: WayToCare[];
    enableToDoList: boolean;
    enableWishList: boolean;
    enableTravelChecklist: boolean;
    enableFoodIntakeTracking: boolean;
    enableMeal: boolean;
    enableTasks: boolean;
    enableShoppingList: boolean;
    groceryPreferences?: GroceryPreferences;
    groceryBatchPeriodMode?: GroceryBatchPeriodMode;
    wishList: Item[];
    toDoList: ToDoItem[];
    toDoItems: WayToCare[];
}

export interface HouseholdMember {
    id: number;
    name: string;
    email: string;
    imageUrl?: string;
    birthDay?: Date;
    roles: UserRole[];
    rewardColor: string;
    rewardPoints: number;
}

export interface WayToCare {
    id?: number;
    title: string;
    description: string;
    cost: number;
    location: string;
    assignee: HouseholdMember;
}

export interface Item {
    id?: number;
    title: string;
    description: string;
    cost: number;
    link: string;
    bought?: boolean;
    householdMember: HouseholdMember;
}

export interface ToDoItem {
    id?: number;
    title: string;
    description: string;
    cost: number;
    location: string;
    status: ToDoStatus;
    rating: number | null;
}

export interface UpdateHouseholdSettings {
    enableWaysToCare?: boolean;
    enableToDoList?: boolean;
    name?: string;
    groceryPreferences?: GroceryPreferences;
    groceryBatchPeriodMode?: GroceryBatchPeriodMode;
}

export enum ToDoStatus {
    TO_DO = "TO_DO",
    COMPLETED = "COMPLETED"
}

export enum UserRole {
    ADMIN = "ADMIN",
    USER = "USER"
}

// --- DTOs for Household Statistics ---
export interface TopMealDto {
  recipeId?: number;
  recipeName: string;
  category?: string;
  imageUrl?: string;
  count: number;
  lastEaten?: Date | string;
}

export interface MemberTaskStatDto {
  memberId: number;
  name: string;
  imageUrl?: string;
  count: number;
  percentage: number;
}

export interface MemberChefStatDto {
  memberId: number;
  name: string;
  imageUrl?: string;
  count: number;
  percentage: number;
}

export interface MemberTrendSeriesDto {
  memberId: number;
  name: string;
  counts: number[];
  cumulativeCounts: number[];
}

export interface HouseholdTrendDto {
  labels: string[];
  series: MemberTrendSeriesDto[];
}

export type StatPeriod = 'WEEK' | 'MONTH' | 'YEAR';

export interface HouseholdStatsDto {
  year: number;
  earliestYear?: number;
  currentYear?: number;
  period?: StatPeriod;
  periodLabel?: string;
  totalTasksDone: number;
  totalActiveTasks: number;
  totalGrocerySpent: number;
  totalHouseholdFundSaved: number;
  householdFundBalance: number;
  totalHydroCost: number;
  totalHydroKwh: number;
  totalMealsCount: number;
  topMeals: TopMealDto[];
  memberTaskStats: MemberTaskStatDto[];
  memberChefStats: MemberChefStatDto[];
  topChef: MemberChefStatDto | null;
  mealTrend?: HouseholdTrendDto;
  taskTrend?: HouseholdTrendDto;
}