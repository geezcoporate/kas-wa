import { and, desc, eq, gte, like, lte, or, sql } from 'drizzle-orm';
import { env, normalizePhoneNumber, parseAllowedNumbers } from '../config/env.ts';
import {
  botSettings,
  db,
  simulatorMessages,
  transactions,
  users,
  type NewTransactionRecord,
  type SimulatorMessageRecord,
  type TransactionRecord,
  type TransactionType,
} from './index.ts';

export type { TransactionRecord, TransactionType };

export interface TransactionFilter {
  userPhone?: string;
  type?: TransactionType;
  category?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  offset?: number;
}

export interface RuntimeBotSettings {
  allowedNumbers: string[];
  allowSelfChat: boolean;
  dailyRecapEnabled: boolean;
  dailyRecapCron: string;
  timezone: string;
  parserMode: 'local' | 'gemini';
}

export function createTransaction(
  input: Omit<NewTransactionRecord, 'id' | 'createdAt'> & { createdAt?: string }
): TransactionRecord {
  const nowIso = input.createdAt ?? new Date().toISOString();
  const normalizedPhone = normalizePhoneNumber(input.userPhone) || input.userPhone;

  let resolvedUserId = input.userId ?? null;
  if (resolvedUserId === null && normalizedPhone) {
    const matchedUser = db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.whatsappPhone, normalizedPhone))
      .get();
    if (matchedUser) {
      resolvedUserId = matchedUser.id;
    }
  }

  const inserted = db
    .insert(transactions)
    .values({
      userId: resolvedUserId,
      userPhone: normalizedPhone,
      type: input.type,
      amount: Math.round(input.amount),
      category: input.category.trim() || 'Lainnya',
      paymentMethod: input.paymentMethod?.trim() || 'Lainnya',
      description: input.description.trim() || input.category,
      transactionDate: input.transactionDate,
      createdAt: nowIso,
    })
    .returning()
    .get();

  return inserted;
}

export function getTransactionById(
  id: number,
  userPhone?: string
): TransactionRecord | undefined {
  const conditions = [eq(transactions.id, id)];
  if (userPhone) {
    conditions.push(eq(transactions.userPhone, normalizePhoneNumber(userPhone)));
  }
  return db
    .select()
    .from(transactions)
    .where(and(...conditions))
    .get();
}

export function deleteTransactionById(
  id: number,
  userPhone?: string
): TransactionRecord | undefined {
  const conditions = [eq(transactions.id, id)];
  if (userPhone) {
    conditions.push(eq(transactions.userPhone, normalizePhoneNumber(userPhone)));
  }

  return db
    .delete(transactions)
    .where(and(...conditions))
    .returning()
    .get();
}

export function listTransactions(filter: TransactionFilter = {}): TransactionRecord[] {
  const conditions = [];

  if (filter.userPhone && filter.userPhone !== 'ALL') {
    conditions.push(eq(transactions.userPhone, normalizePhoneNumber(filter.userPhone)));
  }
  if (filter.type) {
    conditions.push(eq(transactions.type, filter.type));
  }
  if (filter.category && filter.category !== 'ALL') {
    conditions.push(eq(transactions.category, filter.category));
  }
  if (filter.startDate) {
    conditions.push(gte(transactions.transactionDate, filter.startDate));
  }
  if (filter.endDate) {
    conditions.push(lte(transactions.transactionDate, filter.endDate));
  }
  if (filter.search && filter.search.trim()) {
    const pattern = `%${filter.search.trim()}%`;
    conditions.push(
      or(
        like(transactions.description, pattern),
        like(transactions.category, pattern),
        like(transactions.paymentMethod, pattern)
      )
    );
  }

  const baseQuery = db
    .select()
    .from(transactions)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(transactions.transactionDate), desc(transactions.id));

  if (typeof filter.limit === 'number' && typeof filter.offset === 'number') {
    return baseQuery.limit(filter.limit).offset(filter.offset).all();
  }
  if (typeof filter.limit === 'number') {
    return baseQuery.limit(filter.limit).all();
  }
  return baseQuery.all();
}

export function getRecentTransactions(userPhone: string, limit = 5): TransactionRecord[] {
  const safeLimit = Math.max(1, Math.min(limit, 50));
  return listTransactions({ userPhone, limit: safeLimit });
}

export function getDistinctUsers(): string[] {
  const rows = db
    .selectDistinct({ userPhone: transactions.userPhone })
    .from(transactions)
    .orderBy(transactions.userPhone)
    .all();

  const merged = new Set<string>(rows.map((r) => r.userPhone));

  const registeredPhones = db
    .select({ whatsappPhone: users.whatsappPhone })
    .from(users)
    .where(and(eq(users.emailVerified, true), eq(users.adminApproved, true)))
    .all();
  for (const row of registeredPhones) {
    if (row.whatsappPhone) merged.add(row.whatsappPhone);
  }

  const settings = getRuntimeSettings();
  for (const num of settings.allowedNumbers) {
    merged.add(num);
  }
  if (merged.size === 0) {
    merged.add('6281234567890');
  }
  return Array.from(merged);
}

export function getApprovedUsers(): Array<{
  id: number;
  name: string;
  email: string;
  whatsappPhone: string;
}> {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      whatsappPhone: users.whatsappPhone,
    })
    .from(users)
    .where(
      and(
        eq(users.role, 'USER'),
        eq(users.emailVerified, true),
        eq(users.adminApproved, true)
      )
    )
    .orderBy(users.id)
    .all();
}

export function getDistinctCategories(userPhone?: string): string[] {
  const condition =
    userPhone && userPhone !== 'ALL'
      ? eq(transactions.userPhone, normalizePhoneNumber(userPhone))
      : undefined;

  const rows = db
    .selectDistinct({ category: transactions.category })
    .from(transactions)
    .where(condition)
    .orderBy(transactions.category)
    .all();

  return rows.map((r) => r.category);
}

export function countTransactions(userPhone?: string): number {
  const condition =
    userPhone && userPhone !== 'ALL'
      ? eq(transactions.userPhone, normalizePhoneNumber(userPhone))
      : undefined;

  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(transactions)
    .where(condition)
    .get();

  return Number(row?.count ?? 0);
}

export function getRuntimeSettings(): RuntimeBotSettings {
  const rows = db.select().from(botSettings).all();
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const allowedRaw = map.has('allowedNumbers')
    ? map.get('allowedNumbers')!
    : env.ALLOWED_NUMBERS;

  const rawParserMode = map.get('parserMode') || env.PARSER_MODE;
  const parserMode: 'local' | 'gemini' = rawParserMode === 'local' ? 'local' : 'gemini';

  return {
    allowedNumbers: parseAllowedNumbers(allowedRaw),
    allowSelfChat: map.has('allowSelfChat')
      ? map.get('allowSelfChat') === 'true'
      : env.ALLOW_SELF_CHAT,
    dailyRecapEnabled: map.has('dailyRecapEnabled')
      ? map.get('dailyRecapEnabled') === 'true'
      : env.DAILY_RECAP_ENABLED,
    dailyRecapCron: map.get('dailyRecapCron') || env.DAILY_RECAP_CRON,
    timezone: map.get('timezone') || env.TIMEZONE,
    parserMode,
  };
}

export function updateRuntimeSettings(
  updates: Partial<{
    allowedNumbers: string[];
    allowSelfChat: boolean;
    dailyRecapEnabled: boolean;
    dailyRecapCron: string;
    parserMode: 'local' | 'gemini';
  }>
): RuntimeBotSettings {
  const now = new Date().toISOString();

  const upsert = (key: string, value: string) => {
    db.insert(botSettings)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: botSettings.key,
        set: { value, updatedAt: now },
      })
      .run();
  };

  if (updates.allowedNumbers !== undefined) {
    const cleaned = updates.allowedNumbers
      .map((n) => normalizePhoneNumber(n))
      .filter((n) => n.length >= 8);
    upsert('allowedNumbers', Array.from(new Set(cleaned)).join(','));
  }
  if (updates.allowSelfChat !== undefined) {
    upsert('allowSelfChat', String(Boolean(updates.allowSelfChat)));
  }
  if (updates.dailyRecapEnabled !== undefined) {
    upsert('dailyRecapEnabled', String(Boolean(updates.dailyRecapEnabled)));
  }
  if (updates.dailyRecapCron !== undefined && updates.dailyRecapCron.trim()) {
    upsert('dailyRecapCron', updates.dailyRecapCron.trim());
  }
  if (updates.parserMode === 'local' || updates.parserMode === 'gemini') {
    upsert('parserMode', updates.parserMode);
  }

  return getRuntimeSettings();
}

export function getUserRuntimeSettings(userId: number): RuntimeBotSettings {
  const globalSettings = getRuntimeSettings();
  const prefix = `user:${userId}:`;
  const rows = db.select().from(botSettings).all();
  const map = new Map(
    rows.filter((r) => r.key.startsWith(prefix)).map((r) => [r.key.slice(prefix.length), r.value])
  );

  const rawParserMode = map.get('parserMode') || globalSettings.parserMode;
  const parserMode: 'local' | 'gemini' = rawParserMode === 'local' ? 'local' : 'gemini';

  return {
    allowedNumbers: [],
    allowSelfChat: map.has('allowSelfChat')
      ? map.get('allowSelfChat') === 'true'
      : globalSettings.allowSelfChat,
    dailyRecapEnabled: map.has('dailyRecapEnabled')
      ? map.get('dailyRecapEnabled') === 'true'
      : globalSettings.dailyRecapEnabled,
    dailyRecapCron: map.get('dailyRecapCron') || globalSettings.dailyRecapCron,
    timezone: globalSettings.timezone,
    parserMode,
  };
}

export function updateUserRuntimeSettings(
  userId: number,
  updates: Partial<{
    allowSelfChat: boolean;
    dailyRecapEnabled: boolean;
    dailyRecapCron: string;
    parserMode: 'local' | 'gemini';
  }>
): RuntimeBotSettings {
  const now = new Date().toISOString();
  const prefix = `user:${userId}:`;

  const upsert = (key: string, value: string) => {
    db.insert(botSettings)
      .values({ key: `${prefix}${key}`, value, updatedAt: now })
      .onConflictDoUpdate({
        target: botSettings.key,
        set: { value, updatedAt: now },
      })
      .run();
  };

  if (updates.allowSelfChat !== undefined) {
    upsert('allowSelfChat', String(Boolean(updates.allowSelfChat)));
  }
  if (updates.dailyRecapEnabled !== undefined) {
    upsert('dailyRecapEnabled', String(Boolean(updates.dailyRecapEnabled)));
  }
  if (updates.dailyRecapCron !== undefined && updates.dailyRecapCron.trim()) {
    upsert('dailyRecapCron', updates.dailyRecapCron.trim());
  }
  if (updates.parserMode === 'local' || updates.parserMode === 'gemini') {
    upsert('parserMode', updates.parserMode);
  }

  return getUserRuntimeSettings(userId);
}

export function isPhoneAllowed(phone: string): boolean {
  const normalized = normalizePhoneNumber(phone);
  if (!normalized) return false;

  // Only email-verified AND Superadmin-approved registered users are authorized
  const approvedUser = db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.whatsappPhone, normalized),
        eq(users.emailVerified, true),
        eq(users.adminApproved, true)
      )
    )
    .get();
  if (approvedUser) {
    return true;
  }

  const settings = getRuntimeSettings();
  if (settings.allowedNumbers.length === 0) {
    return true;
  }
  return settings.allowedNumbers.includes(normalized);
}

export function addSimulatorMessage(input: {
  userPhone: string;
  sender: 'USER' | 'BOT';
  content: string;
  attachmentName?: string | null;
  attachmentUrl?: string | null;
  attachmentType?: string | null;
  transactionId?: number | null;
}): SimulatorMessageRecord {
  const normalizedPhone = normalizePhoneNumber(input.userPhone) || '6281234567890';
  return db
    .insert(simulatorMessages)
    .values({
      userPhone: normalizedPhone,
      sender: input.sender,
      content: input.content,
      attachmentName: input.attachmentName ?? null,
      attachmentUrl: input.attachmentUrl ?? null,
      attachmentType: input.attachmentType ?? null,
      transactionId: input.transactionId ?? null,
      createdAt: new Date().toISOString(),
    })
    .returning()
    .get();
}

export function getSimulatorMessages(userPhone: string, limit = 100): SimulatorMessageRecord[] {
  const normalizedPhone = normalizePhoneNumber(userPhone) || '6281234567890';
  return db
    .select()
    .from(simulatorMessages)
    .where(eq(simulatorMessages.userPhone, normalizedPhone))
    .orderBy(simulatorMessages.id)
    .limit(limit)
    .all();
}

export function clearSimulatorMessages(userPhone: string): void {
  const normalizedPhone = normalizePhoneNumber(userPhone) || '6281234567890';
  db.delete(simulatorMessages)
    .where(eq(simulatorMessages.userPhone, normalizedPhone))
    .run();
}
