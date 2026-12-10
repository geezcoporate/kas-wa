import { sqliteTable, integer, text, index } from 'drizzle-orm/sqlite-core';

export const TRANSACTION_TYPES = ['INCOME', 'EXPENSE'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const USER_ROLES = ['SUPERADMIN', 'USER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const DEFAULT_CATEGORIES = [
  'Makanan',
  'Minuman',
  'Transportasi',
  'Tagihan',
  'Belanja',
  'Hiburan',
  'Kesehatan',
  'Pendidikan',
  'Gaji',
  'Bonus',
  'Investasi',
  'Transfer',
  'Lainnya',
] as const;

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull().default('USER'),
    whatsappPhone: text('whatsapp_phone').notNull().default(''),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    adminApproved: integer('admin_approved', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_users_email').on(table.email),
    index('idx_users_whatsapp_phone').on(table.whatsappPhone),
  ]
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_token_hash').on(table.tokenHash),
  ]
);

export const emailVerificationTokens = sqliteTable(
  'email_verification_tokens',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_email_tokens_user_id').on(table.userId),
    index('idx_email_tokens_hash').on(table.tokenHash),
  ]
);

export const transactions = sqliteTable(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id'),
    userPhone: text('user_phone').notNull(),
    type: text('type', { enum: TRANSACTION_TYPES }).notNull(),
    amount: integer('amount').notNull(),
    category: text('category').notNull(),
    paymentMethod: text('payment_method').notNull().default('Lainnya'),
    description: text('description').notNull(),
    transactionDate: text('transaction_date').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_transactions_user_id').on(table.userId),
    index('idx_transactions_user_phone').on(table.userPhone),
    index('idx_transactions_date').on(table.transactionDate),
    index('idx_transactions_user_date').on(table.userPhone, table.transactionDate),
  ]
);

export const botSettings = sqliteTable('bot_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const simulatorMessages = sqliteTable(
  'simulator_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userPhone: text('user_phone').notNull(),
    sender: text('sender', { enum: ['USER', 'BOT'] }).notNull(),
    content: text('content').notNull(),
    attachmentName: text('attachment_name'),
    attachmentUrl: text('attachment_url'),
    attachmentType: text('attachment_type'),
    transactionId: integer('transaction_id'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_simulator_user_phone').on(table.userPhone)]
);

export type UserRecord = typeof users.$inferSelect;
export type TransactionRecord = typeof transactions.$inferSelect;
export type NewTransactionRecord = typeof transactions.$inferInsert;
export type SimulatorMessageRecord = typeof simulatorMessages.$inferSelect;
