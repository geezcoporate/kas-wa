import type {
  OverviewResponse,
  RuntimeBotSettings,
  SchedulerStatus,
  SimulatorMessage,
  TransactionItem,
  TransactionType,
  WhatsAppStatusSnapshot,
} from './types.ts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status})`);
  }
  return data as T;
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
  const m = parts.find((p) => p.type === 'month')?.value ?? String(now.getMonth() + 1).padStart(2, '0');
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
    userPhone: string;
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

  getSimulatorMessages(userPhone: string) {
    return requestJson<{ userPhone: string; messages: SimulatorMessage[] }>(
      `/api/simulator/messages?userPhone=${encodeURIComponent(userPhone)}`
    );
  },

  sendSimulatorMessage(payload: {
    userPhone: string;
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

  getWhatsAppStatus() {
    return requestJson<{
      whatsapp: WhatsAppStatusSnapshot;
      scheduler: SchedulerStatus;
      geminiConfigured: boolean;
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
};
