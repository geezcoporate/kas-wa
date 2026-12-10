import type {
  AdminUserRow,
  AuthStatusResponse,
  AuthUser,
  OverviewResponse,
  RuntimeBotSettings,
  SchedulerStatus,
  SimulatorMessage,
  TransactionItem,
  TransactionType,
  UserRole,
  WhatsAppStatusSnapshot,
} from './types.ts';

// Kept strictly in JS memory (never persisted to localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };

  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `Permintaan gagal (${res.status})`, res.status, data.code);
  }
  return data as T;
}

export async function downloadAuthenticatedFile(url: string, fallbackFileName: string) {
  const headers: Record<string, string> = {};
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Gagal mengunduh file (${res.status})`);
  }

  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const fileName = match?.[1] || fallbackFileName;

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

export function formatRupiahClient(amount: number): string {
  const isNegative = amount < 0;
  const formatted = new Intl.NumberFormat('id-ID').format(Math.abs(Math.round(amount)));
  return `${isNegative ? '-' : ''}Rp ${formatted}`;
}

export function formatCompactRupiah(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) {
    return `${(amount / 1_000_000).toFixed(1).replace(/\.0$/, '')}jt`;
  }
  if (abs >= 1_000) {
    return `${Math.round(amount / 1_000)}rb`;
  }
  return String(Math.round(amount));
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatPhoneLabel(phone: string): string {
  if (!phone) return 'Belum diatur';
  if (phone === 'ALL') return 'Semua Akun';
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    const rest = digits.slice(2);
    return `+62 ${rest.slice(0, 3)}-${rest.slice(3, 7)}-${rest.slice(7)}`;
  }
  return phone;
}

export function getCurrentMonthKey(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? String(now.getFullYear());
  const m =
    parts.find((p) => p.type === 'month')?.value ?? String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getExportDownloadUrl(params: {
  format: 'xlsx' | 'csv';
  userPhone: string;
  month: string;
}): string {
  const qs = new URLSearchParams({
    format: params.format,
    userPhone: params.userPhone,
    month: params.month,
  });
  return `/api/export?${qs.toString()}`;
}

export const api = {
  // Auth
  getAuthStatus() {
    return requestJson<AuthStatusResponse>('/api/auth/status');
  },

  bootstrapSuperadmin(payload: {
    name: string;
    email: string;
    password: string;
    whatsappPhone?: string;
  }) {
    return requestJson<{ user: AuthUser; token: string }>('/api/auth/bootstrap-superadmin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  register(payload: {
    name: string;
    email: string;
    password: string;
    whatsappPhone: string;
  }) {
    return requestJson<{ user: AuthUser; message: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyEmail(token: string) {
    return requestJson<{ verified: boolean; user: AuthUser; message: string }>(
      '/api/auth/verify-email',
      {
        method: 'POST',
        body: JSON.stringify({ token }),
      }
    );
  },

  resendVerification(email: string) {
    return requestJson<{ sent: boolean; message: string }>('/api/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  login(email: string, password: string) {
    return requestJson<{ user: AuthUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  logout() {
    return requestJson<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getMe() {
    return requestJson<{ user: AuthUser }>('/api/auth/me');
  },

  // Finance
  getOverview(userPhone: string, month: string) {
    const qs = new URLSearchParams({ userPhone, month });
    return requestJson<OverviewResponse>(`/api/overview?${qs.toString()}`);
  },

  getTransactions(params: {
    userPhone: string;
    type?: TransactionType | 'ALL';
    category?: string;
    search?: string;
    month?: string;
  }) {
    const qs = new URLSearchParams({ userPhone: params.userPhone });
    if (params.type && params.type !== 'ALL') qs.set('type', params.type);
    if (params.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.month) qs.set('month', params.month);
    return requestJson<{ items: TransactionItem[]; categories: string[] }>(
      `/api/transactions?${qs.toString()}`
    );
  },

  createTransaction(input: {
    userPhone?: string;
    type: TransactionType;
    amount: number;
    category: string;
    paymentMethod: string;
    description: string;
    transactionDate?: string;
  }) {
    return requestJson<{ transaction: TransactionItem }>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deleteTransaction(id: number, userPhone?: string) {
    const qs =
      userPhone && userPhone !== 'ALL'
        ? `?userPhone=${encodeURIComponent(userPhone)}`
        : '';
    return requestJson<{ deleted: TransactionItem }>(`/api/transactions/${id}${qs}`, {
      method: 'DELETE',
    });
  },

  // Simulator
  getSimulatorMessages(userPhone: string) {
    return requestJson<{ userPhone: string; messages: SimulatorMessage[] }>(
      `/api/simulator/messages?userPhone=${encodeURIComponent(userPhone)}`
    );
  },

  sendSimulatorMessage(payload: {
    userPhone?: string;
    text: string;
    imageBase64?: string;
    imageMimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
    imageName?: string;
  }) {
    return requestJson<{
      userMessage: SimulatorMessage;
      botMessage: SimulatorMessage;
      transactionId: number | null;
    }>('/api/simulator/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  clearSimulatorMessages(userPhone: string) {
    return requestJson<{ cleared: boolean }>(
      `/api/simulator/messages?userPhone=${encodeURIComponent(userPhone)}`,
      { method: 'DELETE' }
    );
  },

  // Superadmin: WhatsApp & Settings
  getWhatsAppStatus() {
    return requestJson<{
      whatsapp: WhatsAppStatusSnapshot;
      scheduler: SchedulerStatus;
      geminiConfigured: boolean;
      smtpConfigured: boolean;
    }>('/api/whatsapp/status');
  },

  connectWhatsApp(payload: { method: 'qr' | 'pairing'; phoneNumber?: string }) {
    return requestJson<{ whatsapp: WhatsAppStatusSnapshot }>('/api/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  disconnectWhatsApp() {
    return requestJson<{ whatsapp: WhatsAppStatusSnapshot }>('/api/whatsapp/disconnect', {
      method: 'POST',
    });
  },

  logoutWhatsApp() {
    return requestJson<{ whatsapp: WhatsAppStatusSnapshot }>('/api/whatsapp/logout', {
      method: 'POST',
    });
  },

  getSettings() {
    return requestJson<{ settings: RuntimeBotSettings; scheduler: SchedulerStatus }>(
      '/api/settings'
    );
  },

  updateSettings(payload: Partial<RuntimeBotSettings>) {
    return requestJson<{ settings: RuntimeBotSettings; scheduler: SchedulerStatus }>(
      '/api/settings',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  triggerDailyRecap(userPhone?: string) {
    return requestJson<{
      report: SchedulerStatus['lastRun'];
      scheduler: SchedulerStatus;
    }>('/api/scheduler/trigger', {
      method: 'POST',
      body: JSON.stringify({ userPhone }),
    });
  },

  // Superadmin: User Management
  getAdminUsers() {
    return requestJson<{ users: AdminUserRow[] }>('/api/admin/users');
  },

  createAdminUser(payload: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    whatsappPhone?: string;
    emailVerified?: boolean;
    adminApproved?: boolean;
  }) {
    return requestJson<{ user: AuthUser }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdminUser(
    id: number,
    payload: Partial<{
      name: string;
      role: UserRole;
      whatsappPhone: string;
      emailVerified: boolean;
      adminApproved: boolean;
      password: string;
    }>
  ) {
    return requestJson<{ user: AuthUser }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteAdminUser(id: number) {
    return requestJson<{ deleted: AuthUser }>(`/api/admin/users/${id}`, {
      method: 'DELETE',
    });
  },
};
