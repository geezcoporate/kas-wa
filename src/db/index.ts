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

// Idempotent schema bootstrap so existing & fresh SQLite DBs upgrade cleanly without losing data
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'USER' CHECK(role IN ('SUPERADMIN', 'USER')),
    whatsapp_phone TEXT NOT NULL DEFAULT '',
    email_verified INTEGER NOT NULL DEFAULT 0,
    admin_approved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_users_whatsapp_phone ON users(whatsapp_phone);

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);

  CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_email_tokens_user_id ON email_verification_tokens(user_id);
  CREATE INDEX IF NOT EXISTS idx_email_tokens_hash ON email_verification_tokens(token_hash);

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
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

// Safe online column migrations for pre-existing VPS databases
const txColumns = sqlite
  .prepare("PRAGMA table_info('transactions')")
  .all() as Array<{ name: string }>;
if (!txColumns.some((col) => col.name === 'user_id')) {
  sqlite.exec('ALTER TABLE transactions ADD COLUMN user_id INTEGER;');
  log.info('Migrated transactions table: added user_id column');
}
sqlite.exec('CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id);');

const userColumns = sqlite
  .prepare("PRAGMA table_info('users')")
  .all() as Array<{ name: string }>;
if (!userColumns.some((col) => col.name === 'admin_approved')) {
  sqlite.exec('ALTER TABLE users ADD COLUMN admin_approved INTEGER NOT NULL DEFAULT 0;');
  // Preserve access for existing Superadmins and already-verified migrated accounts
  sqlite.exec(
    "UPDATE users SET admin_approved = 1 WHERE role = 'SUPERADMIN' OR email_verified = 1;"
  );
  log.info('Migrated users table: added admin_approved column');
}

log.info({ databasePath: env.DATABASE_PATH }, 'SQLite database initialized');

export const db = drizzle(sqlite, { schema });
export * from './schema.ts';
