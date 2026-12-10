import { sqliteTable, integer, text, index } from 'drizzle-orm/sqlite-core';

export const TRANSACTION_TYPES = ['INCOME', 'EXPENSE'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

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

export const transactions = sqliteTable(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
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

export type TransactionRecord = typeof transactions.$inferSelect;
export type NewTransactionRecord = typeof transactions.$inferInsert;
export type SimulatorMessageRecord = typeof simulatorMessages.$inferSelect;
