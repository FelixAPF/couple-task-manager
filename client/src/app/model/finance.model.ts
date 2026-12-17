export interface HouseholdMemberFinance {
  userId: string;
  name: string;
  iconUrl: string;
  proratedPercentage: number;
  isCurrentUser?: boolean;
}
export interface CommonExpense {
  id: string;
  householdId?: string;
  name: string;
  amount: number;
  splitType: string;
  targetFund?: 'GROCERY' | 'HOUSEHOLD' | 'ELECTRICITY' | 'NONE';
  isGrocery?: boolean;
  color?: string;
  orderIndex?: number;
}

export interface SubAccount {
  id: string;
  name: string;
}

export interface BankAccount {
  id: string;
  userId?: string;
  name: string;
  subAccounts: SubAccount[];
}
export interface PersonalExpense {
  id: string;
  userId?: string;
  name: string;
  amount: number;
  frequency: string;
  targetBankAccountId: string;
  targetSubAccountId: string;
  isGrocery?: boolean;
  color?: string;
  orderIndex?: number;
}
export interface PaycheckConfig {
  id?: string;
  userId?: string;
  cycle: string;
  referenceDate: Date | string | null;
  amount: number;
  defaultBankAccountId: string;
  lastActionedDate?: Date | string | null;
}

export interface TransferCompilation {
  bankId?: string;
  bankName: string;
  subAccountName: string;
  amount: number;
  expenses: string[];
}

export interface BankTransferSummary {
  bankId: string;
  bankName: string;
  totalAmount: number;
  transferCount: number;
}

export interface PersonalExpensePresetItem {
  id?: string;
  name: string;
  amount: number;
  frequency: string;
  targetBankAccountId: string;
  targetSubAccountId: string;
  isGrocery?: boolean;
  color?: string;
  orderIndex?: number;
}

export interface PersonalExpensePreset {
  skipHouseholdContribution?: boolean;
  id: string;
  name: string;
  emoji: string;
  color: string;
  description?: string;
  isActive: boolean;
  itemCount: number;
  totalMonthly: number;
  items: PersonalExpensePresetItem[];
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface PersonalExpensePresetRequest {
  skipHouseholdContribution?: boolean;
  name?: string;
  emoji?: string;
  color?: string;
  description?: string;
  overwriteWithCurrent?: boolean;
  items?: PersonalExpensePresetItem[];
}

export interface ApplyPersonalExpensePresetResponse {
  appliedPresetId: string;
  expenses: PersonalExpense[];
}

export interface CommonExpensePresetItem {
  id?: string;
  name: string;
  amount: number;
  splitType: string;
  targetFund?: 'GROCERY' | 'HOUSEHOLD' | 'ELECTRICITY' | 'NONE';
  color?: string;
  orderIndex?: number;
}

export interface CommonExpensePreset {
  id: string;
  name: string;
  emoji: string;
  color: string;
  description?: string;
  isActive: boolean;
  itemCount: number;
  totalMonthly: number;
  items: CommonExpensePresetItem[];
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface CommonExpensePresetRequest {
  name?: string;
  emoji?: string;
  color?: string;
  description?: string;
  overwriteWithCurrent?: boolean;
  items?: CommonExpensePresetItem[];
}

export interface ApplyCommonExpensePresetResponse {
  appliedPresetId: string;
  expenses: CommonExpense[];
}

export interface GroceryFund {
  id?: string;
  householdId?: string;
  balance: number;
  cycleAnchorDate?: string;
  cycleLengthDays?: number;
}

export interface GroceryTransaction {
  id?: string;
  householdId?: string;
  userId: string;
  storeName: string;
  description: string;
  amount: number;
  transactionType: 'ADD' | 'SPEND';
  date: Date | string;
  userIconUrl?: string;
  userName?: string;
  targetCycleDate?: string;
}

export interface HouseholdFund {
  id?: string;
  householdId?: string;
  balance: number;
}

export interface HouseholdTransaction {
  id?: string;
  householdId?: string;
  userId: string;
  storeName: string;
  description: string;
  amount: number; 
  transactionType: 'ADD' | 'SPEND';
  date: Date | string;
  userIconUrl?: string;
  userName?: string;
}

export interface ElectricityFund {
  id?: string;
  householdId?: string;
  balance: number;
  cycleStartDate?: Date | string;
  cycleEndDate?: Date | string;
}

export interface ElectricityTransaction {
  id?: string;
  householdId?: string;
  userId: string;
  description: string;
  amount: number; 
  transactionType: 'ADD' | 'SPEND';
  date: Date | string;
  userIconUrl?: string;
  userName?: string;
}

// NEW: Hydro Bill Model
export interface HydroBill {
  id?: string;
  householdId?: string;
  periodStart: Date | string;
  periodEnd: Date | string;
  amount: number; 
  kwhConsumed?: number; 
}

export type TransferStatus = 'PENDING' | 'AWAITING_VALIDATION' | 'PAID';

export interface PendingTransfer {
  id: number;
  fromUserId: number;
  fromUserName: string;
  fromUserImageUrl?: string;
  toUserId: number;
  toUserName: string;
  toUserImageUrl?: string;
  createdById?: number;
  createdByName?: string;
  amount: number;
  description?: string;
  status: TransferStatus;
  markedPaidById?: number;
  markedPaidByName?: string;
  validatedById?: number;
  validatedByName?: string;
  createdAt?: Date | string;
  markedPaidAt?: Date | string;
  validatedAt?: Date | string;
  canMarkPaid: boolean;
  canValidate: boolean;
}

export interface CreatePendingTransferRequest {
  fromUserId: number;
  toUserId: number;
  amount: number;
  description?: string;
}