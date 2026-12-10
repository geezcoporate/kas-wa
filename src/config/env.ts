import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return ['true', '1', 'yes', 'on'].includes(val.trim().toLowerCase());
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  GEMINI_API_KEY: z.string().optional().default(''),
  APP_URL: z.string().optional().default('http://localhost:3000'),
  DATABASE_PATH: z.string().default('./data/kaswa.db'),
  AUTH_SESSION_DIR: z.string().default('./auth_session'),
  WHATSAPP_AUTO_CONNECT: booleanFromEnv.default(false),
  WHATSAPP_AUTH_METHOD: z.enum(['qr', 'pairing']).default('qr'),
  PAIRING_PHONE_NUMBER: z.string().optional().default(''),
  ALLOWED_NUMBERS: z.string().optional().default(''),
  ALLOW_SELF_CHAT: booleanFromEnv.default(true),
  DAILY_RECAP_ENABLED: booleanFromEnv.default(true),
  DAILY_RECAP_CRON: z.string().default('0 21 * * *'),
  TIMEZONE: z.string().default('Asia/Jakarta'),
  PARSER_MODE: z.enum(['local', 'gemini']).default('gemini'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: booleanFromEnv.default(false),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default(''),
  SUPERADMIN_NAME: z.string().optional().default('Superadmin KasWA'),
  SUPERADMIN_EMAIL: z.string().optional().default(''),
  SUPERADMIN_PASSWORD: z.string().optional().default(''),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

/**
 * Normalizes Indonesian / international WhatsApp phone numbers or JIDs
 * into digits-only format (e.g. "0812-3456-7890" -> "6281234567890").
 */
export function normalizePhoneNumber(input: string): string {
  const withoutJid = input.split('@')[0].split(':')[0];
  let digits = withoutJid.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits;
}

export function parseAllowedNumbers(raw: string): string[] {
  if (!raw.trim()) return [];
  const unique = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = normalizePhoneNumber(part.trim());
    if (normalized.length >= 8) {
      unique.add(normalized);
    }
  }
  return Array.from(unique);
}

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed');
}

const data = parsed.data;

export const env = {
  ...data,
  DATABASE_PATH: path.resolve(process.cwd(), data.DATABASE_PATH),
  AUTH_SESSION_DIR: path.resolve(process.cwd(), data.AUTH_SESSION_DIR),
  PAIRING_PHONE_NUMBER: normalizePhoneNumber(data.PAIRING_PHONE_NUMBER),
  ALLOWED_NUMBERS_LIST: parseAllowedNumbers(data.ALLOWED_NUMBERS),
};

export type AppEnv = typeof env;
