import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { isGeminiConfigured } from './src/ai/geminiClient.ts';
import { processIncomingMessage } from './src/commands/commandHandler.ts';
import { env, normalizePhoneNumber } from './src/config/env.ts';
import { createChildLogger } from './src/config/logger.ts';
import './src/db/index.ts';
import {
  addSimulatorMessage,
  clearSimulatorMessages,
  createTransaction,
  deleteTransactionById,
  getDistinctCategories,
  getSimulatorMessages,
  getUserRuntimeSettings,
  listTransactions,
  updateUserRuntimeSettings,
} from './src/db/repository.ts';
import {
  adminCreateUser,
  adminDeleteUser,
  adminUpdateUser,
  authenticateBearerToken,
  AuthError,
  bootstrapFirstSuperadmin,
  hasAnySuperadmin,
  isEnvSuperadminConfigured,
  listAllUsers,
  loginWithPassword,
  registerUser,
  resendVerificationEmail,
  revokeSessionToken,
  syncEnvSuperadmin,
  verifyEmailToken,
  type PublicUser,
} from './src/services/authService.ts';
import { isSmtpConfigured } from './src/services/emailService.ts';
import { generateMonthlyCsv, generateMonthlyXlsx } from './src/services/exportService.ts';
import { getDailyRecap, getMonthlyRecap } from './src/services/financeService.ts';
import { recapScheduler } from './src/services/schedulerService.ts';
import { getMonthBoundsIso, getMonthKeyInTimezone, toWibIsoString } from './src/utils/format.ts';
import { whatsappManager } from './src/whatsapp/baileysManager.ts';

const log = createChildLogger('server');

interface AuthenticatedRequest extends Request {
  user?: PublicUser;
  bearerToken?: string;
}

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  email: z.string().trim().email('Format email tidak valid').max(160),
  password: z.string().min(6, 'Password minimal 6 karakter').max(128),
  whatsappPhone: z.string().trim().min(8, 'Nomor WhatsApp minimal 8 digit').max(32),
});

const bootstrapAdminSchema = z.object({
  name: z.string().trim().min(2).max(100).default('Superadmin KasWA'),
  email: z.string().trim().email('Format email tidak valid').max(160),
  password: z.string().min(6, 'Password minimal 6 karakter').max(128),
  whatsappPhone: z.string().trim().max(32).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid').max(160),
  password: z.string().min(1, 'Password wajib diisi').max(128),
});

const verifyEmailSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

const resendVerifySchema = z.object({
  email: z.string().trim().email('Format email tidak valid').max(160),
});

const adminCreateUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(160),
  password: z.string().min(6).max(128),
  role: z.enum(['SUPERADMIN', 'USER']).default('USER'),
  whatsappPhone: z.string().trim().max(32).optional(),
  emailVerified: z.boolean().default(true),
  adminApproved: z.boolean().default(true),
});

const adminUpdateUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['SUPERADMIN', 'USER']).optional(),
  whatsappPhone: z.string().trim().max(32).optional(),
  emailVerified: z.boolean().optional(),
  adminApproved: z.boolean().optional(),
  password: z.string().min(6).max(128).optional(),
});

const manualTxSchema = z.object({
  type: z.enum(['INCOME', 'EXPENSE']),
  amount: z.coerce.number().int().positive(),
  category: z.string().trim().min(1).max(60),
  paymentMethod: z.string().trim().min(1).max(40).default('Lainnya'),
  description: z.string().trim().min(1).max(200),
  transactionDate: z.string().optional(),
});

const simulatorSendSchema = z.object({
  text: z.string().max(1500).default(''),
  imageBase64: z.string().optional(),
  imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  imageName: z.string().max(120).optional(),
});

const connectWaSchema = z.object({
  method: z.enum(['qr', 'pairing']).default('qr'),
  phoneNumber: z.string().optional(),
});

const updateSettingsSchema = z.object({
  allowSelfChat: z.boolean().optional(),
  dailyRecapEnabled: z.boolean().optional(),
  dailyRecapCron: z.string().min(5).max(50).optional(),
  parserMode: z.enum(['local', 'gemini']).optional(),
});

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function getAppBaseUrl(req: Request): string {
  if (env.APP_URL) return env.APP_URL;
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : req.protocol;
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${env.PORT}`;
  return `${proto}://${Array.isArray(host) ? host[0] : host}`;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Sesi login diperlukan. Silakan login terlebih dahulu.' });
    return;
  }

  const user = authenticateBearerToken(token);
  if (!user) {
    res.status(401).json({
      error: 'Sesi login tidak valid, telah berakhir, atau akun sedang dinonaktifkan.',
    });
    return;
  }

  req.user = user;
  req.bearerToken = token;
  next();
}

function requireSuperadmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'SUPERADMIN') {
    res.status(403).json({ error: 'Akses ditolak. Fitur ini khusus untuk Superadmin.' });
    return;
  }
  next();
}

/**
 * Strictly restricts financial cashflow & personal WhatsApp scanning routes to
 * email-verified AND Superadmin-approved USER accounts.
 * Superadmin is explicitly blocked from viewing or manipulating other users' cashflow or WhatsApp.
 */
function requireApprovedUser(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Sesi login diperlukan.' });
    return;
  }

  if (req.user.role === 'SUPERADMIN') {
    res.status(403).json({
      error:
        'Superadmin hanya bertugas memverifikasi akun pengguna dan tidak memiliki akses ke dashboard arus kas atau WhatsApp pengguna lain.',
      code: 'SUPERADMIN_NO_CASHFLOW_ACCESS',
    });
    return;
  }

  if (!req.user.emailVerified || !req.user.adminApproved) {
    res.status(403).json({
      error: 'Akun Anda belum diverifikasi oleh Superadmin untuk menggunakan layanan ini.',
      code: 'ACCOUNT_PENDING_APPROVAL',
    });
    return;
  }

  next();
}

function handleAuthError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  log.error({ err }, fallbackMessage);
  res.status(500).json({ error: fallbackMessage });
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  // =========================================================================
  // PUBLIC AUTH ROUTES
  // =========================================================================

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      smtpConfigured: isSmtpConfigured(),
      geminiConfigured: isGeminiConfigured(),
    });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      hasSuperadmin: hasAnySuperadmin(),
      envSuperadminConfigured: isEnvSuperadminConfigured(),
      smtpConfigured: isSmtpConfigured(),
    });
  });

  app.post('/api/auth/bootstrap-superadmin', (req, res) => {
    const parsed = bootstrapAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid.' });
      return;
    }
    try {
      const result = bootstrapFirstSuperadmin(parsed.data);
      res.status(201).json(result);
    } catch (err) {
      handleAuthError(res, err, 'Gagal membuat akun Superadmin.');
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data registrasi tidak valid.' });
      return;
    }
    try {
      const result = await registerUser({
        ...parsed.data,
        appBaseUrl: getAppBaseUrl(req),
      });
      res.status(201).json({
        user: result.user,
        message:
          'Pendaftaran berhasil! Cek inbox/spam email Anda untuk konfirmasi email. Setelah email dikonfirmasi, tunggu verifikasi dari Superadmin untuk mulai login dan scan WhatsApp.',
      });
    } catch (err) {
      handleAuthError(res, err, 'Gagal mendaftarkan akun.');
    }
  });

  app.post('/api/auth/verify-email', (req, res) => {
    const parsed = verifyEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Token konfirmasi email tidak valid.' });
      return;
    }
    try {
      const user = verifyEmailToken(parsed.data.token);
      res.json({
        verified: true,
        user,
        message: user.adminApproved
          ? 'Email berhasil dikonfirmasi! Silakan login dengan akun Anda.'
          : 'Email berhasil dikonfirmasi! Akun Anda kini menunggu persetujuan Superadmin sebelum dapat login dan scan WhatsApp.',
      });
    } catch (err) {
      handleAuthError(res, err, 'Gagal memverifikasi email.');
    }
  });

  app.post('/api/auth/resend-verification', async (req, res) => {
    const parsed = resendVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Format email tidak valid.' });
      return;
    }
    try {
      await resendVerificationEmail(parsed.data.email, getAppBaseUrl(req));
      res.json({
        sent: true,
        message:
          'Jika email terdaftar dan belum dikonfirmasi, tautan verifikasi baru telah dikirim ke inbox Anda.',
      });
    } catch (err) {
      handleAuthError(res, err, 'Gagal mengirim ulang email konfirmasi.');
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email dan password wajib diisi.' });
      return;
    }
    try {
      const result = loginWithPassword(parsed.data.email, parsed.data.password);
      res.json(result);
    } catch (err) {
      handleAuthError(res, err, 'Gagal melakukan login.');
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.bearerToken) {
      revokeSessionToken(req.bearerToken);
    }
    res.json({ loggedOut: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // =========================================================================
  // APPROVED USER ROUTES (Personal Cashflow, Simulator & Own WhatsApp Scanner)
  // =========================================================================

  app.get('/api/overview', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone = user.whatsappPhone || '__NO_PHONE__';
      const monthKey =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : getMonthKeyInTimezone(new Date());

      const dailyRecap = getDailyRecap(userPhone);
      const monthlyRecap = getMonthlyRecap(userPhone, monthKey);
      const recentTransactions = listTransactions({ userPhone, limit: 6 });
      const userSettings = getUserRuntimeSettings(user.id);

      res.json({
        userPhone: user.whatsappPhone,
        monthKey,
        dailyRecap,
        monthlyRecap,
        recentTransactions,
        users: user.whatsappPhone ? [user.whatsappPhone] : [],
        categories: getDistinctCategories(userPhone),
        whatsappStatus: whatsappManager.getStatusForUser(user.id),
        scheduler: recapScheduler.getStatus(user.id),
        geminiConfigured: isGeminiConfigured(),
        parserMode: userSettings.parserMode,
      });
    } catch (err) {
      log.error({ err }, 'GET /api/overview failed');
      res.status(500).json({ error: 'Gagal memuat ringkasan keuangan.' });
    }
  });

  app.get('/api/transactions', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone = user.whatsappPhone || '__NO_PHONE__';
      const type =
        req.query.type === 'INCOME' || req.query.type === 'EXPENSE'
          ? req.query.type
          : undefined;
      const category =
        typeof req.query.category === 'string' && req.query.category !== 'ALL'
          ? req.query.category
          : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : undefined;

      let startDate: string | undefined;
      let endDate: string | undefined;
      if (month) {
        const bounds = getMonthBoundsIso(month);
        startDate = bounds.start;
        endDate = bounds.end;
      }

      const items = listTransactions({
        userPhone,
        type,
        category,
        search,
        startDate,
        endDate,
        limit: 500,
      });

      res.json({
        items,
        total: items.length,
        categories: getDistinctCategories(userPhone),
      });
    } catch (err) {
      log.error({ err }, 'GET /api/transactions failed');
      res.status(500).json({ error: 'Gagal memuat daftar transaksi.' });
    }
  });

  app.post('/api/transactions', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    const parsed = manualTxSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data transaksi tidak valid.', details: parsed.error.flatten() });
      return;
    }

    try {
      const user = req.user!;
      const userPhone = user.whatsappPhone || `user-${user.id}`;
      const txDate = parsed.data.transactionDate
        ? parsed.data.transactionDate
        : toWibIsoString(new Date());

      const created = createTransaction({
        userId: user.id,
        userPhone,
        type: parsed.data.type,
        amount: parsed.data.amount,
        category: parsed.data.category,
        paymentMethod: parsed.data.paymentMethod,
        description: parsed.data.description,
        transactionDate: txDate,
      });

      res.status(201).json({ transaction: created });
    } catch (err) {
      log.error({ err }, 'POST /api/transactions failed');
      res.status(500).json({ error: 'Gagal menyimpan transaksi.' });
    }
  });

  app.delete('/api/transactions/:id', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID transaksi tidak valid.' });
      return;
    }

    try {
      const user = req.user!;
      const deleted = deleteTransactionById(id, user.whatsappPhone || '__NO_PHONE__');
      if (!deleted) {
        res.status(404).json({ error: 'Transaksi tidak ditemukan pada akun Anda.' });
        return;
      }

      res.json({ deleted });
    } catch (err) {
      log.error({ err, id }, 'DELETE /api/transactions/:id failed');
      res.status(500).json({ error: 'Gagal menghapus transaksi.' });
    }
  });

  app.get('/api/export', requireAuth, requireApprovedUser, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
      const userPhone = user.whatsappPhone || '__NO_PHONE__';
      const month =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : undefined;

      const exported =
        format === 'csv'
          ? generateMonthlyCsv(userPhone, month)
          : await generateMonthlyXlsx(userPhone, month);

      res.setHeader('Content-Type', exported.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
      res.send(exported.buffer);
    } catch (err) {
      log.error({ err }, 'GET /api/export failed');
      res.status(500).json({ error: 'Gagal mengekspor laporan.' });
    }
  });

  // --- Simulator Chat Routes (Scoped strictly to approved USER) ---

  app.get('/api/simulator/messages', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone = user.whatsappPhone || '__NO_PHONE__';
      res.json({
        userPhone: user.whatsappPhone,
        messages: getSimulatorMessages(userPhone),
      });
    } catch (err) {
      log.error({ err }, 'GET /api/simulator/messages failed');
      res.status(500).json({ error: 'Gagal memuat riwayat simulator.' });
    }
  });

  app.post('/api/simulator/send', requireAuth, requireApprovedUser, async (req: AuthenticatedRequest, res) => {
    const parsed = simulatorSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payload pesan tidak valid.', details: parsed.error.flatten() });
      return;
    }

    try {
      const user = req.user!;
      const { text, imageBase64, imageMimeType, imageName } = parsed.data;
      const normalizedPhone = user.whatsappPhone || `user-${user.id}`;

      let imageBuffer: Buffer | undefined;
      if (imageBase64) {
        const cleanedBase64 = imageBase64.includes(',')
          ? imageBase64.split(',')[1]
          : imageBase64;
        imageBuffer = Buffer.from(cleanedBase64, 'base64');
        if (imageBuffer.byteLength > 8 * 1024 * 1024) {
          res.status(413).json({ error: 'Ukuran gambar maksimal 8 MB.' });
          return;
        }
      }

      if (!text.trim() && !imageBuffer) {
        res.status(400).json({ error: 'Kirim teks pesan atau unggah foto struk.' });
        return;
      }

      const userMessage = addSimulatorMessage({
        userPhone: normalizedPhone,
        sender: 'USER',
        content: text.trim() || '[Foto Struk Belanja]',
        attachmentName: imageBuffer ? imageName || 'struk-belanja.jpg' : null,
        attachmentType: imageBuffer ? imageMimeType ?? 'image/jpeg' : null,
      });

      const reply = await processIncomingMessage({
        userId: user.id,
        userPhone: normalizedPhone,
        text,
        imageBuffer,
        imageMimeType,
        bypassWhitelist: true,
      });

      const currentMonth = getMonthKeyInTimezone(new Date());
      const attachmentUrl = reply.document
        ? `/api/export?format=${reply.document.format}&month=${encodeURIComponent(currentMonth)}`
        : null;

      const botMessage = addSimulatorMessage({
        userPhone: normalizedPhone,
        sender: 'BOT',
        content: reply.text,
        attachmentName: reply.document?.fileName ?? null,
        attachmentUrl,
        attachmentType: reply.document?.mimeType ?? null,
        transactionId: reply.transactionId ?? null,
      });

      res.json({
        userMessage,
        botMessage,
        transactionId: reply.transactionId ?? null,
      });
    } catch (err) {
      log.error({ err }, 'POST /api/simulator/send failed');
      res.status(500).json({ error: 'Gagal memproses pesan di simulator.' });
    }
  });

  app.delete('/api/simulator/messages', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      clearSimulatorMessages(user.whatsappPhone || '__NO_PHONE__');
      res.json({ cleared: true });
    } catch (err) {
      log.error({ err }, 'DELETE /api/simulator/messages failed');
      res.status(500).json({ error: 'Gagal menghapus riwayat chat simulator.' });
    }
  });

  // --- Per-User WhatsApp Baileys Scanner & Bot Settings (Approved USER only) ---

  app.get('/api/whatsapp/status', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    res.json({
      whatsapp: whatsappManager.getStatusForUser(user.id),
      scheduler: recapScheduler.getStatus(user.id),
      geminiConfigured: isGeminiConfigured(),
      smtpConfigured: isSmtpConfigured(),
    });
  });

  app.post('/api/whatsapp/connect', requireAuth, requireApprovedUser, async (req: AuthenticatedRequest, res) => {
    const parsed = connectWaSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Parameter koneksi WhatsApp tidak valid.' });
      return;
    }

    try {
      const user = req.user!;
      const status = await whatsappManager.connectForUser(user.id, {
        method: parsed.data.method,
        phoneNumber: parsed.data.phoneNumber || user.whatsappPhone,
      });
      res.json({ whatsapp: status });
    } catch (err) {
      log.error({ err }, 'POST /api/whatsapp/connect failed');
      res.status(500).json({ error: 'Gagal memulai koneksi WhatsApp.' });
    }
  });

  app.post('/api/whatsapp/disconnect', requireAuth, requireApprovedUser, async (req: AuthenticatedRequest, res) => {
    try {
      const status = await whatsappManager.disconnectForUser(req.user!.id);
      res.json({ whatsapp: status });
    } catch (err) {
      log.error({ err }, 'POST /api/whatsapp/disconnect failed');
      res.status(500).json({ error: 'Gagal memutuskan koneksi WhatsApp.' });
    }
  });

  app.post('/api/whatsapp/logout', requireAuth, requireApprovedUser, async (req: AuthenticatedRequest, res) => {
    try {
      const status = await whatsappManager.logoutForUser(req.user!.id);
      res.json({ whatsapp: status });
    } catch (err) {
      log.error({ err }, 'POST /api/whatsapp/logout failed');
      res.status(500).json({ error: 'Gagal logout sesi WhatsApp.' });
    }
  });

  app.get('/api/settings', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    res.json({
      settings: getUserRuntimeSettings(user.id),
      scheduler: recapScheduler.getStatus(user.id),
    });
  });

  app.patch('/api/settings', requireAuth, requireApprovedUser, (req: AuthenticatedRequest, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Pengaturan tidak valid.', details: parsed.error.flatten() });
      return;
    }

    try {
      const user = req.user!;
      const updated = updateUserRuntimeSettings(user.id, parsed.data);
      res.json({
        settings: updated,
        scheduler: recapScheduler.getStatus(user.id),
      });
    } catch (err) {
      log.error({ err }, 'PATCH /api/settings failed');
      res.status(500).json({ error: 'Gagal menyimpan pengaturan.' });
    }
  });

  app.post('/api/scheduler/trigger', requireAuth, requireApprovedUser, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const report = await recapScheduler.dispatchDailyRecap({
        userId: user.id,
        userPhone: user.whatsappPhone || `user-${user.id}`,
      });
      res.json({
        report,
        scheduler: recapScheduler.getStatus(user.id),
      });
    } catch (err) {
      log.error({ err }, 'POST /api/scheduler/trigger failed');
      res.status(500).json({ error: 'Gagal memicu rekap harian.' });
    }
  });

  // =========================================================================
  // SUPERADMIN-ONLY ROUTES (Account Verification & Activation Only — NO Cashflow)
  // =========================================================================

  app.get('/api/admin/users', requireAuth, requireSuperadmin, (_req, res) => {
    try {
      const list = listAllUsers().map((u) => ({
        ...u,
        waStatus: u.role === 'USER' ? whatsappManager.getStatusForUser(u.id).status : null,
      }));
      res.json({ users: list });
    } catch (err) {
      log.error({ err }, 'GET /api/admin/users failed');
      res.status(500).json({ error: 'Gagal memuat daftar pengguna.' });
    }
  });

  app.post('/api/admin/users', requireAuth, requireSuperadmin, (req, res) => {
    const parsed = adminCreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input pengguna tidak valid.' });
      return;
    }
    try {
      const created = adminCreateUser(parsed.data);
      res.status(201).json({ user: created });
    } catch (err) {
      handleAuthError(res, err, 'Gagal membuat pengguna baru.');
    }
  });

  app.patch('/api/admin/users/:id', requireAuth, requireSuperadmin, async (req: AuthenticatedRequest, res) => {
    const parsed = adminUpdateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Update pengguna tidak valid.' });
      return;
    }
    try {
      const userId = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }

      const updated = adminUpdateUser(userId, parsed.data);

      // Immediately disconnect WhatsApp if Superadmin revokes approval or email verification
      if (parsed.data.adminApproved === false || parsed.data.emailVerified === false) {
        await whatsappManager.disconnectForUser(userId);
      }

      res.json({ user: updated });
    } catch (err) {
      handleAuthError(res, err, 'Gagal memperbarui pengguna.');
    }
  });

  app.delete('/api/admin/users/:id', requireAuth, requireSuperadmin, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
      await whatsappManager.logoutForUser(userId);
      const deleted = adminDeleteUser(userId, req.user!.id);
      res.json({ deleted });
    } catch (err) {
      handleAuthError(res, err, 'Gagal menghapus pengguna.');
    }
  });

  // Frontend serving: Vite middleware in development, static dist in production
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'));

  if (isProd) {
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1y',
        immutable: true,
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

async function startServer() {
  syncEnvSuperadmin();
  const app = await createApp();
  recapScheduler.startOrRefresh();

  void whatsappManager.autoResumeApprovedUserSessions();

  app.listen(env.PORT, '0.0.0.0', () => {
    log.info(
      {
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
        smtpConfigured: isSmtpConfigured(),
      },
      `KasWA Server & Dashboard listening on http://0.0.0.0:${env.PORT}`
    );
  });
}

void startServer();
