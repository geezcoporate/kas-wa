export type TransactionType = 'INCOME' | 'EXPENSE';
export type UserRole = 'SUPERADMIN' | 'USER';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  whatsappPhone: string;
  emailVerified: boolean;
  adminApproved: boolean;
  createdAt: string;
}

export interface AdminUserRow extends AuthUser {
  waStatus: WhatsAppConnectionState | null;
}

export interface AuthStatusResponse {
  hasSuperadmin: boolean;
  envSuperadminConfigured: boolean;
  smtpConfigured: boolean;
}

export interface TransactionItem {
  id: number;
  userPhone: string;
  type: TransactionType;
  amount: number;
  category: string;
  paymentMethod: string;
  description: string;
  transactionDate: string;
  createdAt: string;
}

export interface CategoryBreakdown {
  category: string;
  total: number;
  count: number;
  percentage: number;
}

export interface DailySeriesPoint {
  date: string;
  label: string;
  income: number;
  expense: number;
}

export interface DailyRecap {
  dateKey: string;
  income: number;
  expense: number;
  net: number;
  count: number;
  transactions: TransactionItem[];
  expenseByCategory: CategoryBreakdown[];
}

export interface MonthlyRecap {
  monthKey: string;
  monthLabel: string;
  income: number;
  expense: number;
  net: number;
  count: number;
  avgDailyExpense: number;
  expenseByCategory: CategoryBreakdown[];
  incomeByCategory: CategoryBreakdown[];
  paymentMethodBreakdown: CategoryBreakdown[];
  dailySeries: DailySeriesPoint[];
}

export type WhatsAppConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'pairing_ready'
  | 'connected'
  | 'logged_out';

export interface WhatsAppStatusSnapshot {
  status: WhatsAppConnectionState;
  authMethod: 'qr' | 'pairing';
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  reconnectAttempts: number;
  updatedAt: string;
}

export interface SchedulerStatus {
  enabled: boolean;
  cronExpression: string;
  timezone: string;
  lastRun: {
    triggeredAt: string;
    recipients: Array<{
      userPhone: string;
      deliveredViaWhatsApp: boolean;
      messagePreview: string;
    }>;
  } | null;
}

export interface RuntimeBotSettings {
  allowedNumbers: string[];
  allowSelfChat: boolean;
  dailyRecapEnabled: boolean;
  dailyRecapCron: string;
  timezone: string;
  parserMode: 'local' | 'gemini';
}

export interface OverviewResponse {
  userPhone: string;
  monthKey: string;
  monthlyRecap: MonthlyRecap;
  dailyRecap: DailyRecap;
  recentTransactions: TransactionItem[];
  users: string[];
  categories: string[];
  totalTransactions: number;
  geminiConfigured: boolean;
  parserMode: 'local' | 'gemini';
  whatsappStatus: WhatsAppStatusSnapshot;
  schedulerStatus: SchedulerStatus;
}

export interface SimulatorMessage {
  id: number;
  userPhone: string;
  sender: 'USER' | 'BOT';
  content: string;
  attachmentName: string | null;
  attachmentUrl: string | null;
  attachmentType: string | null;
  transactionId: number | null;
  createdAt: string;
}
