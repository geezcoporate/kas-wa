import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { env, normalizePhoneNumber } from '../config/env.ts';
import { createChildLogger } from '../config/logger.ts';
import {
  db,
  emailVerificationTokens,
  sessions,
  transactions,
  users,
  type UserRecord,
  type UserRole,
} from '../db/index.ts';
import { isSmtpConfigured, sendVerificationEmail } from './emailService.ts';

const log = createChildLogger('auth');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds

export interface PublicUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  whatsappPhone: string;
  emailVerified: boolean;
  adminApproved: boolean;
  createdAt: string;
}

export class AuthError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = 'AUTH_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    whatsappPhone: user.whatsappPhone,
    emailVerified: Boolean(user.emailVerified),
    adminApproved: Boolean(user.adminApproved),
    createdAt: user.createdAt,
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function generateSecureToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hasAnySuperadmin(): boolean {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(eq(users.role, 'SUPERADMIN'))
    .get();
  return Number(row?.count ?? 0) > 0;
}

export function isEnvSuperadminConfigured(): boolean {
  return Boolean(env.SUPERADMIN_EMAIL.trim() && env.SUPERADMIN_PASSWORD.trim());
}

/**
 * If SUPERADMIN_EMAIL & SUPERADMIN_PASSWORD are configured in .env,
 * ensure that verified SUPERADMIN account exists and stays in sync.
 */
export function syncEnvSuperadmin(): void {
  if (!isEnvSuperadminConfigured()) return;

  const email = normalizeEmail(env.SUPERADMIN_EMAIL);
  const name = env.SUPERADMIN_NAME.trim() || 'Superadmin KasWA';
  const now = new Date().toISOString();
  const passwordHash = hashPassword(env.SUPERADMIN_PASSWORD);

  const existing = db.select().from(users).where(eq(users.email, email)).get();
  if (existing) {
    db.update(users)
      .set({
        name,
        passwordHash,
        role: 'SUPERADMIN',
        emailVerified: true,
        adminApproved: true,
        updatedAt: now,
      })
      .where(eq(users.id, existing.id))
      .run();
    log.info({ email }, 'Synced SUPERADMIN account from environment variables');
    return;
  }

  db.insert(users)
    .values({
      name,
      email,
      passwordHash,
      role: 'SUPERADMIN',
      whatsappPhone: '',
      emailVerified: true,
      adminApproved: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  log.info({ email }, 'Created SUPERADMIN account from environment variables');
}

/**
 * One-time bootstrap claim for the first SUPERADMIN when none exists yet
 * and SUPERADMIN_PASSWORD env var is not configured.
 */
export function bootstrapFirstSuperadmin(input: {
  name: string;
  email: string;
  password: string;
  whatsappPhone?: string;
}): { user: PublicUser; token: string } {
  if (isEnvSuperadminConfigured() || hasAnySuperadmin()) {
    throw new AuthError(
      'Akun Superadmin sudah terdaftar. Silakan login menggunakan kredensial Superadmin.',
      409,
      'SUPERADMIN_ALREADY_EXISTS'
    );
  }

  const email = normalizeEmail(input.email);
  const existing = db.select().from(users).where(eq(users.email, email)).get();
  if (existing) {
    throw new AuthError('Email tersebut sudah terdaftar.', 409, 'EMAIL_EXISTS');
  }

  const now = new Date().toISOString();
  const normalizedPhone = input.whatsappPhone
    ? normalizePhoneNumber(input.whatsappPhone)
    : '';

  const created = db
    .insert(users)
    .values({
      name: input.name.trim(),
      email,
      passwordHash: hashPassword(input.password),
      role: 'SUPERADMIN',
      whatsappPhone: normalizedPhone,
      emailVerified: true,
      adminApproved: true,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  const token = createSessionForUser(created.id);
  log.info({ userId: created.id, email }, 'First-run SUPERADMIN claimed successfully');

  return {
    user: toPublicUser(created),
    token,
  };
}

export function createSessionForUser(userId: number): string {
  const rawToken = generateSecureToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(rawToken),
      expiresAt,
      createdAt: now.toISOString(),
    })
    .run();

  return rawToken;
}

export function authenticateBearerToken(rawToken: string): PublicUser | null {
  if (!rawToken || rawToken.length < 32) return null;

  const nowIso = new Date().toISOString();
  const hashed = hashToken(rawToken);
  const session = db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashed), gt(sessions.expiresAt, nowIso)))
    .get();

  if (!session) return null;

  const user = db.select().from(users).where(eq(users.id, session.userId)).get();
  if (!user || !user.emailVerified) return null;
  if (user.role !== 'SUPERADMIN' && !user.adminApproved) return null;

  return toPublicUser(user);
}

export function revokeSessionToken(rawToken: string): void {
  if (!rawToken) return;
  db.delete(sessions).where(eq(sessions.tokenHash, hashToken(rawToken))).run();
}

function mintEmailVerificationToken(userId: number): string {
  const rawToken = generateSecureToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + VERIFY_TOKEN_TTL_MS).toISOString();

  db.insert(emailVerificationTokens)
    .values({
      userId,
      tokenHash: hashToken(rawToken),
      expiresAt,
      usedAt: null,
      createdAt: now.toISOString(),
    })
    .run();

  return rawToken;
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  whatsappPhone: string;
  appBaseUrl: string;
}): Promise<{ user: PublicUser; emailSent: boolean }> {
  const email = normalizeEmail(input.email);
  const normalizedPhone = normalizePhoneNumber(input.whatsappPhone);

  if (normalizedPhone.length < 8) {
    throw new AuthError(
      'Nomor WhatsApp tidak valid. Gunakan format internasional seperti 6281234567890.',
      400,
      'INVALID_PHONE'
    );
  }

  if (!isSmtpConfigured()) {
    throw new AuthError(
      'Layanan SMTP untuk konfirmasi email belum dikonfigurasi oleh Superadmin di file .env (SMTP_HOST, SMTP_USER, SMTP_PASS).',
      503,
      'SMTP_NOT_CONFIGURED'
    );
  }

  const existingEmail = db.select().from(users).where(eq(users.email, email)).get();
  if (existingEmail) {
    throw new AuthError('Email ini sudah terdaftar. Silakan login atau verifikasi email.', 409, 'EMAIL_EXISTS');
  }

  const existingPhone = db
    .select()
    .from(users)
    .where(eq(users.whatsappPhone, normalizedPhone))
    .get();
  if (existingPhone) {
    throw new AuthError(
      'Nomor WhatsApp ini sudah terhubung ke akun lain.',
      409,
      'PHONE_EXISTS'
    );
  }

  const now = new Date().toISOString();
  const created = db
    .insert(users)
    .values({
      name: input.name.trim(),
      email,
      passwordHash: hashPassword(input.password),
      role: 'USER',
      whatsappPhone: normalizedPhone,
      emailVerified: false,
      adminApproved: false,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  const rawToken = mintEmailVerificationToken(created.id);
  const baseUrl = input.appBaseUrl.replace(/\/+$/, '');
  const verifyUrl = `${baseUrl}/?verifyToken=${encodeURIComponent(rawToken)}`;

  try {
    await sendVerificationEmail({
      toEmail: created.email,
      toName: created.name,
      verifyUrl,
      token: rawToken,
    });
  } catch (err) {
    // Roll back unverified registration if SMTP dispatch fails so user can retry cleanly
    db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, created.id)).run();
    db.delete(users).where(eq(users.id, created.id)).run();
    const detail = err instanceof Error ? err.message : String(err);
    log.error({ err, email }, 'SMTP verification email failed during registration');
    throw new AuthError(
      `Gagal mengirim email konfirmasi via SMTP (${detail.slice(0, 120)}). Periksa konfigurasi SMTP server.`,
      502,
      'SMTP_SEND_FAILED'
    );
  }

  return {
    user: toPublicUser(created),
    emailSent: true,
  };
}

export async function resendVerificationEmail(
  rawEmail: string,
  appBaseUrl: string
): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const user = db.select().from(users).where(eq(users.email, email)).get();
  if (!user) {
    // Avoid user enumeration by returning quietly if email is unknown
    return;
  }
  if (user.emailVerified) {
    throw new AuthError('Email akun ini sudah terverifikasi. Silakan langsung login.', 400, 'ALREADY_VERIFIED');
  }
  if (!isSmtpConfigured()) {
    throw new AuthError(
      'Konfigurasi SMTP belum diatur di server (SMTP_HOST, SMTP_USER, SMTP_PASS).',
      503,
      'SMTP_NOT_CONFIGURED'
    );
  }

  const latestToken = db
    .select()
    .from(emailVerificationTokens)
    .where(eq(emailVerificationTokens.userId, user.id))
    .orderBy(desc(emailVerificationTokens.id))
    .limit(1)
    .get();

  if (latestToken) {
    const elapsed = Date.now() - new Date(latestToken.createdAt).getTime();
    if (elapsed < RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
      throw new AuthError(
        `Tunggu ${waitSec} detik sebelum mengirim ulang email konfirmasi.`,
        429,
        'RESEND_COOLDOWN'
      );
    }
  }

  const rawToken = mintEmailVerificationToken(user.id);
  const baseUrl = appBaseUrl.replace(/\/+$/, '');
  const verifyUrl = `${baseUrl}/?verifyToken=${encodeURIComponent(rawToken)}`;

  await sendVerificationEmail({
    toEmail: user.email,
    toName: user.name,
    verifyUrl,
    token: rawToken,
  });
}

export function verifyEmailToken(rawToken: string): PublicUser {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length < 16) {
    throw new AuthError('Token konfirmasi email tidak valid.', 400, 'INVALID_TOKEN');
  }

  const nowIso = new Date().toISOString();
  const record = db
    .select()
    .from(emailVerificationTokens)
    .where(
      and(
        eq(emailVerificationTokens.tokenHash, hashToken(trimmed)),
        isNull(emailVerificationTokens.usedAt),
        gt(emailVerificationTokens.expiresAt, nowIso)
      )
    )
    .get();

  if (!record) {
    throw new AuthError(
      'Tautan atau kode verifikasi tidak valid atau sudah kedaluwarsa. Minta kirim ulang email verifikasi.',
      400,
      'EXPIRED_OR_INVALID_TOKEN'
    );
  }

  db.update(emailVerificationTokens)
    .set({ usedAt: nowIso })
    .where(eq(emailVerificationTokens.id, record.id))
    .run();

  const updated = db
    .update(users)
    .set({ emailVerified: true, updatedAt: nowIso })
    .where(eq(users.id, record.userId))
    .returning()
    .get();

  if (!updated) {
    throw new AuthError('Akun pengguna tidak ditemukan.', 404, 'USER_NOT_FOUND');
  }

  // Link any pre-existing transactions belonging to this verified user's WhatsApp phone
  if (updated.whatsappPhone) {
    db.update(transactions)
      .set({ userId: updated.id })
      .where(
        and(
          eq(transactions.userPhone, updated.whatsappPhone),
          isNull(transactions.userId)
        )
      )
      .run();
  }

  log.info({ userId: updated.id, email: updated.email }, 'User email verified');
  return toPublicUser(updated);
}

export function loginWithPassword(
  rawEmail: string,
  password: string
): { user: PublicUser; token: string } {
  const email = normalizeEmail(rawEmail);
  const user = db.select().from(users).where(eq(users.email, email)).get();

  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new AuthError('Email atau password salah.', 401, 'INVALID_CREDENTIALS');
  }

  if (!user.emailVerified) {
    throw new AuthError(
      'Email Anda belum dikonfirmasi. Cek inbox/spam email Anda atau klik Kirim Ulang Konfirmasi.',
      403,
      'EMAIL_NOT_VERIFIED'
    );
  }

  if (user.role !== 'SUPERADMIN' && !user.adminApproved) {
    throw new AuthError(
      'Email Anda sudah terkonfirmasi, namun akun Anda masih menunggu verifikasi dari Superadmin sebelum dapat digunakan dan scan WhatsApp.',
      403,
      'ACCOUNT_PENDING_APPROVAL'
    );
  }

  const token = createSessionForUser(user.id);
  return {
    user: toPublicUser(user),
    token,
  };
}

export function getUserById(userId: number): PublicUser | null {
  const row = db.select().from(users).where(eq(users.id, userId)).get();
  return row ? toPublicUser(row) : null;
}

export function syncUserWhatsAppPhoneIfEmpty(userId: number, phone: string): void {
  const normalized = normalizePhoneNumber(phone);
  if (!normalized) return;
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user || user.whatsappPhone) return;

  const conflict = db.select().from(users).where(eq(users.whatsappPhone, normalized)).get();
  if (conflict && conflict.id !== userId) return;

  db.update(users)
    .set({ whatsappPhone: normalized, updatedAt: new Date().toISOString() })
    .where(eq(users.id, userId))
    .run();
}

// --- Superadmin User Management ---

export function listAllUsers(): PublicUser[] {
  const rows = db.select().from(users).orderBy(desc(users.id)).all();
  return rows.map(toPublicUser);
}

export function adminCreateUser(input: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  whatsappPhone?: string;
  emailVerified?: boolean;
  adminApproved?: boolean;
}): PublicUser {
  const email = normalizeEmail(input.email);
  const existing = db.select().from(users).where(eq(users.email, email)).get();
  if (existing) {
    throw new AuthError('Email sudah digunakan akun lain.', 409, 'EMAIL_EXISTS');
  }

  const normalizedPhone = input.whatsappPhone
    ? normalizePhoneNumber(input.whatsappPhone)
    : '';
  if (normalizedPhone) {
    const phoneConflict = db
      .select()
      .from(users)
      .where(eq(users.whatsappPhone, normalizedPhone))
      .get();
    if (phoneConflict) {
      throw new AuthError('Nomor WhatsApp sudah terhubung ke akun lain.', 409, 'PHONE_EXISTS');
    }
  }

  const now = new Date().toISOString();
  const created = db
    .insert(users)
    .values({
      name: input.name.trim(),
      email,
      passwordHash: hashPassword(input.password),
      role: input.role,
      whatsappPhone: normalizedPhone,
      emailVerified: input.emailVerified ?? true,
      adminApproved: input.role === 'SUPERADMIN' ? true : (input.adminApproved ?? true),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  if (normalizedPhone) {
    db.update(transactions)
      .set({ userId: created.id })
      .where(and(eq(transactions.userPhone, normalizedPhone), isNull(transactions.userId)))
      .run();
  }

  return toPublicUser(created);
}

export function adminUpdateUser(
  userId: number,
  updates: Partial<{
    name: string;
    role: UserRole;
    whatsappPhone: string;
    emailVerified: boolean;
    adminApproved: boolean;
    password: string;
  }>
): PublicUser {
  const existing = db.select().from(users).where(eq(users.id, userId)).get();
  if (!existing) {
    throw new AuthError('Pengguna tidak ditemukan.', 404, 'USER_NOT_FOUND');
  }

  const nextValues: Partial<typeof users.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };

  if (updates.name !== undefined && updates.name.trim()) {
    nextValues.name = updates.name.trim();
  }
  if (updates.role !== undefined) {
    nextValues.role = updates.role;
    if (updates.role === 'SUPERADMIN') {
      nextValues.adminApproved = true;
    }
  }
  if (updates.whatsappPhone !== undefined) {
    nextValues.whatsappPhone = normalizePhoneNumber(updates.whatsappPhone);
  }
  if (updates.emailVerified !== undefined) {
    nextValues.emailVerified = updates.emailVerified;
  }
  if (updates.adminApproved !== undefined) {
    nextValues.adminApproved = updates.adminApproved;
  }
  if (updates.password !== undefined && updates.password.length >= 6) {
    nextValues.passwordHash = hashPassword(updates.password);
  }

  const updated = db
    .update(users)
    .set(nextValues)
    .where(eq(users.id, userId))
    .returning()
    .get();

  // Immediately revoke active login sessions if Superadmin disables or unverifies the account
  if (updates.adminApproved === false || updates.emailVerified === false) {
    db.delete(sessions).where(eq(sessions.userId, userId)).run();
  }

  return toPublicUser(updated);
}

export function adminDeleteUser(userId: number, actingUserId: number): PublicUser {
  if (userId === actingUserId) {
    throw new AuthError('Anda tidak dapat menghapus akun Anda sendiri.', 400, 'CANNOT_DELETE_SELF');
  }

  const target = db.select().from(users).where(eq(users.id, userId)).get();
  if (!target) {
    throw new AuthError('Pengguna tidak ditemukan.', 404, 'USER_NOT_FOUND');
  }

  db.delete(sessions).where(eq(sessions.userId, userId)).run();
  db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, userId)).run();
  db.delete(users).where(eq(users.id, userId)).run();
  return toPublicUser(target);
}
