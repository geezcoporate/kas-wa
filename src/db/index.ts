import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { env } from '../config/env.ts';
import { createChildLogger } from '../config/logger.ts';
import * as schema from './schema.ts';

const log = createChildLogger('db');

const dbDir = path.dirname(env.DATABASE_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const sqlite = new Database(env.DATABASE_PATH);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

// Idempotent schema bootstrap so SQLite works immediately without manual migrations
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_phone TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('INCOME', 'EXPENSE')),
    amount INTEGER NOT NULL CHECK(amount > 0),
    category TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Lainnya',
    description TEXT NOT NULL,
    transaction_date TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_transactions_user_phone ON transactions(user_phone);
  CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(transaction_date);
  CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_phone, transaction_date);

  CREATE TABLE IF NOT EXISTS bot_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS simulator_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_phone TEXT NOT NULL,
    sender TEXT NOT NULL CHECK(sender IN ('USER', 'BOT')),
    content TEXT NOT NULL,
    attachment_name TEXT,
    attachment_url TEXT,
    attachment_type TEXT,
    transaction_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_simulator_user_phone ON simulator_messages(user_phone);
`);

log.info({ databasePath: env.DATABASE_PATH }, 'SQLite database initialized');

export const db = drizzle(sqlite, { schema });
export * from './schema.ts';
