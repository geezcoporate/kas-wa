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
  countTransactions,
  createTransaction,
  deleteTransactionById,
  getDistinctCategories,
  getDistinctUsers,
  getRuntimeSettings,
  getSimulatorMessages,
  listTransactions,
  updateRuntimeSettings,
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
});

const adminUpdateUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['SUPERADMIN', 'USER']).optional(),
  whatsappPhone: z.string().trim().max(32).optional(),
  emailVerified: z.boolean().optional(),
  password: z.string().min(6).max(128).optional(),
});

const manualTxSchema = z.object({
  userPhone: z.string().max(32).optional(),
  type: z.enum(['INCOME', 'EXPENSE']),
  amount: z.coerce.number().int().positive().max(1_000_000_000_000),
  category: z.string().trim().min(1).max(60),
  paymentMethod: z.string().trim().min(1).max(60).default('Lainnya'),
  description: z.string().trim().min(1).max(300),
  transactionDate: z.string().optional(),
});

const simulatorSendSchema = z.object({
  userPhone: z.string().max(32).optional(),
  text: z.string().max(2000).optional().default(''),
  imageBase64: z.string().max(12_000_000).optional(),
  imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  imageName: z.string().max(180).optional(),
});

const whatsappConnectSchema = z.object({
  method: z.enum(['qr', 'pairing']).default('qr'),
  phoneNumber: z.string().max(32).optional(),
});

const updateSettingsSchema = z.object({
  allowedNumbers: z.array(z.string().max(32)).max(100).optional(),
  allowSelfChat: z.boolean().optional(),
  dailyRecapEnabled: z.boolean().optional(),
  dailyRecapCron: z.string().trim().min(5).max(60).optional(),
  parserMode: z.enum(['local', 'gemini']).optional(),
});

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const user = authenticateBearerToken(token);
  if (!user) {
    res.status(401).json({ error: 'Sesi login diperlukan atau telah berakhir. Silakan login kembali.' });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}

function requireSuperadmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'SUPERADMIN') {
    res.status(403).json({ error: 'Akses ditolak. Fitur ini khusus Superadmin.' });
    return;
  }
  next();
}

function resolveAppBaseUrl(req: Request): string {
  const configured = env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL' && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const proto = req.protocol === 'https' ? 'https' : 'http';
  const host = req.get('host') || `localhost:${env.PORT}`;
  return `${proto}://${host}`;
}

function resolveAuthorizedPhoneScope(user: PublicUser, rawRequested: unknown): string {
  if (user.role !== 'SUPERADMIN') {
    return user.whatsappPhone || '__NO_PHONE__';
  }
  if (typeof rawRequested !== 'string' || !rawRequested.trim() || rawRequested.trim().toUpperCase() === 'ALL') {
    return 'ALL';
  }
  return normalizePhoneNumber(rawRequested) || 'ALL';
}

function sanitizeMonthQuery(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return getMonthKeyInTimezone(new Date());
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
  app.use(express.json({ limit: '12mb' }));

  // =========================================================================
  // PUBLIC AUTH ROUTES
  // =========================================================================

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      hasSuperadmin: hasAnySuperadmin(),
      envSuperadminConfigured: isEnvSuperadminConfigured(),
      smtpConfigured: isSmtpConfigured(),
    });
  });

  app.post('/api/auth/bootstrap-superadmin', (req, res) => {
    try {
      const parsed = bootstrapAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data akun Superadmin tidak valid.' });
        return;
      }
      const result = bootstrapFirstSuperadmin(parsed.data);
      res.status(201).json(result);
    } catch (err) {
      handleAuthError(res, err, 'Gagal membuat akun Superadmin pertama.');
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message || 'Data registrasi tidak valid.';
        res.status(400).json({ error: firstIssue });
        return;
      }
      const result = await registerUser({
        ...parsed.data,
        appBaseUrl: resolveAppBaseUrl(req),
      });
      res.status(201).json({
        user: result.user,
        message:
          'Registrasi berhasil! Silakan cek inbox atau folder spam email Anda untuk mengonfirmasi akun sebelum login.',
      });
    } catch (err) {
      handleAuthError(res, err, 'Gagal memproses registrasi akun.');
    }
  });

  app.post('/api/auth/verify-email', (req, res) => {
    try {
      const parsed = verifyEmailSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Token konfirmasi email tidak valid.' });
        return;
      }
      const user = verifyEmailToken(parsed.data.token);
      res.json({
        verified: true,
        user,
        message: 'Email berhasil dikonfirmasi! Akun Anda kini aktif dan siap login.',
      });
    } catch (err) {
      handleAuthError(res, err, 'Gagal memverifikasi email.');
    }
  });

  app.post('/api/auth/resend-verification', async (req, res) => {
    try {
      const parsed = resendVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Format email tidak valid.' });
        return;
      }
      await resendVerificationEmail(parsed.data.email, resolveAppBaseUrl(req));
      res.json({
        sent: true,
        message:
          'Jika email terdaftar dan belum terverifikasi, tautan konfirmasi baru telah dikirim ke inbox Anda.',
      });
    } catch (err) {
      handleAuthError(res, err, 'Gagal mengirim ulang email konfirmasi.');
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Email dan password wajib diisi dengan benar.' });
        return;
      }
      const result = loginWithPassword(parsed.data.email, parsed.data.password);
      res.json(result);
    } catch (err) {
      handleAuthError(res, err, 'Gagal login ke akun Anda.');
    }
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res) => {
    const token = extractBearerToken(req);
    if (token) {
      revokeSessionToken(token);
    }
    res.json({ loggedOut: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // =========================================================================
  // PROTECTED USER & SUPERADMIN FINANCIAL ROUTES
  // =========================================================================

  app.get('/api/overview', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone = resolveAuthorizedPhoneScope(user, req.query.userPhone);
      const monthKey = sanitizeMonthQuery(req.query.month);

      const monthlyRecap = getMonthlyRecap(userPhone, monthKey);
      const dailyRecap = getDailyRecap(userPhone);
      const recentTransactions = listTransactions({ userPhone, limit: 6 });

      res.json({
        userPhone,
        monthKey,
        monthlyRecap,
        dailyRecap,
        recentTransactions,
        users: user.role === 'SUPERADMIN' ? getDistinctUsers() : user.whatsappPhone ? [user.whatsappPhone] : [],
        categories: getDistinctCategories(userPhone),
        totalTransactions: countTransactions(userPhone),
        geminiConfigured: isGeminiConfigured(),
        parserMode: getRuntimeSettings().parserMode,
        whatsappStatus: whatsappManager.getStatus(),
        schedulerStatus: recapScheduler.getStatus(),
      });
    } catch (err) {
      log.error({ err }, 'GET /api/overview failed');
      res.status(500).json({ error: 'Gagal memuat ringkasan keuangan.' });
    }
  });

  app.get('/api/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone = resolveAuthorizedPhoneScope(user, req.query.userPhone);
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

      const bounds = month ? getMonthBoundsIso(month) : undefined;
      const limitRaw =
        typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 200;
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(limitRaw, 500)) : 200;

      const items = listTransactions({
        userPhone,
        type,
        category,
        search,
        startDate: bounds?.start,
        endDate: bounds?.end,
        limit,
      });

      res.json({
        items,
        categories: getDistinctCategories(userPhone),
      });
    } catch (err) {
      log.error({ err }, 'GET /api/transactions failed');
      res.status(500).json({ error: 'Gagal memuat daftar transaksi.' });
    }
  });

  app.post('/api/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const parsed = manualTxSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Data transaksi tidak valid.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const d = parsed.data;
      const targetPhone =
        user.role === 'SUPERADMIN'
          ? normalizePhoneNumber(d.userPhone || user.whatsappPhone || '6281234567890')
          : user.whatsappPhone;

      if (!targetPhone) {
        res.status(400).json({
          error: 'Akun Anda belum memiliki nomor WhatsApp terdaftar. Hubungi Superadmin untuk melengkapinya.',
        });
        return;
      }

      const normalizedDate = d.transactionDate
        ? /^\d{4}-\d{2}-\d{2}$/.test(d.transactionDate)
          ? `${d.transactionDate}T12:00:00+07:00`
          : toWibIsoString(new Date(d.transactionDate))
        : toWibIsoString(new Date());

      const created = createTransaction({
        userId: user.role === 'USER' ? user.id : undefined,
        userPhone: targetPhone,
        type: d.type,
        amount: d.amount,
        category: d.category,
        paymentMethod: d.paymentMethod,
        description: d.description,
        transactionDate: normalizedDate,
      });

      res.status(201).json({ transaction: created });
    } catch (err) {
      log.error({ err }, 'POST /api/transactions failed');
      res.status(500).json({ error: 'Gagal menyimpan transaksi.' });
    }
  });

  app.delete('/api/transactions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID transaksi tidak valid.' });
        return;
      }

      const scopedPhone =
        user.role === 'SUPERADMIN'
          ? typeof req.query.userPhone === 'string' &&
            req.query.userPhone.trim() &&
            req.query.userPhone !== 'ALL'
            ? normalizePhoneNumber(req.query.userPhone)
            : undefined
          : user.whatsappPhone || '__NO_PHONE__';

      const deleted = deleteTransactionById(id, scopedPhone);
      if (!deleted) {
        res.status(404).json({ error: `Transaksi #${id} tidak ditemukan.` });
        return;
      }

      res.json({ deleted });
    } catch (err) {
      log.error({ err }, 'DELETE /api/transactions/:id failed');
      res.status(500).json({ error: 'Gagal menghapus transaksi.' });
    }
  });

  app.get('/api/export', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
      const userPhone = resolveAuthorizedPhoneScope(user, req.query.userPhone);
      const monthKey = sanitizeMonthQuery(req.query.month);

      const exported =
        format === 'csv'
          ? generateMonthlyCsv(userPhone, monthKey)
          : await generateMonthlyXlsx(userPhone, monthKey);

      res.setHeader('Content-Type', exported.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${exported.fileName}"`
      );
      res.send(exported.buffer);
    } catch (err) {
      log.error({ err }, 'GET /api/export failed');
      res.status(500).json({ error: 'Gagal mengekspor laporan.' });
    }
  });

  // Simulator (strictly scoped to own WhatsApp phone for regular USER)
  app.get('/api/simulator/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone =
        user.role === 'SUPERADMIN'
          ? normalizePhoneNumber(
              typeof req.query.userPhone === 'string' && req.query.userPhone !== 'ALL'
                ? req.query.userPhone
                : user.whatsappPhone || getDistinctUsers()[0] || '6281234567890'
            )
          : user.whatsappPhone || '__NO_PHONE__';

      const messages = getSimulatorMessages(userPhone);
      res.json({ userPhone, messages });
    } catch (err) {
      log.error({ err }, 'GET /api/simulator/messages failed');
      res.status(500).json({ error: 'Gagal memuat riwayat simulator.' });
    }
  });

  app.post('/api/simulator/send', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const parsed = simulatorSendSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Input pesan simulator tidak valid.' });
        return;
      }

      const { userPhone, text, imageBase64, imageMimeType, imageName } = parsed.data;
      const normalizedPhone =
        user.role === 'SUPERADMIN'
          ? normalizePhoneNumber(userPhone || user.whatsappPhone || '6281234567890')
          : user.whatsappPhone;

      if (!normalizedPhone) {
        res.status(400).json({
          error: 'Akun Anda belum terhubung dengan nomor WhatsApp.',
        });
        return;
      }

      let imageBuffer: Buffer | undefined;
      if (imageBase64 && imageMimeType) {
        const cleanBase64 = imageBase64.includes(',')
          ? imageBase64.split(',')[1]
          : imageBase64;
        imageBuffer = Buffer.from(cleanBase64, 'base64');
        if (imageBuffer.byteLength > 8 * 1024 * 1024) {
          res.status(400).json({ error: 'Ukuran gambar struk maksimal 8 MB.' });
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
        userPhone: normalizedPhone,
        text,
        imageBuffer,
        imageMimeType,
        bypassWhitelist: true,
      });

      const currentMonth = getMonthKeyInTimezone(new Date());
      const attachmentUrl = reply.document
        ? `/api/export?format=${reply.document.format}&userPhone=${encodeURIComponent(normalizedPhone)}&month=${encodeURIComponent(currentMonth)}`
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

  app.delete('/api/simulator/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const userPhone =
        user.role === 'SUPERADMIN'
          ? normalizePhoneNumber(
              typeof req.query.userPhone === 'string'
                ? req.query.userPhone
                : user.whatsappPhone || '6281234567890'
            )
          : user.whatsappPhone || '__NO_PHONE__';
      clearSimulatorMessages(userPhone);
      res.json({ cleared: true });
    } catch (err) {
      log.error({ err }, 'DELETE /api/simulator/messages failed');
      res.status(500).json({ error: 'Gagal menghapus riwayat chat simulator.' });
    }
  });

  // =========================================================================
  // SUPERADMIN-ONLY ROUTES (WhatsApp Baileys, Global Settings, Cron, Users)
  // =========================================================================

  app.get('/api/whatsapp/status', requireAuth, requireSuperadmin, (_req, res) => {
    res.json({
      whatsapp: whatsappManager.getStatus(),
      scheduler: recapScheduler.getStatus(),
      geminiConfigured: isGeminiConfigured(),
      smtpConfigured: isSmtpConfigured(),
    });
  });

  app.post('/api/whatsapp/connect', requireAuth, requireSuperadmin, async (req, res) => {
    try {
      const parsed = whatsappConnectSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Parameter koneksi WhatsApp tidak valid.' });
        return;
      }

      const status = await whatsappManager.connect({
        method: parsed.data.method,
        phoneNumber: parsed.data.phoneNumber,
      });
      res.json({ whatsapp: status });
    } catch (err) {
      log.error({ err }, 'POST /api/whatsapp/connect failed');
      res.status(500).json({ error: 'Gagal memulai koneksi WhatsApp.' });
    }
  });

  app.post('/api/whatsapp/disconnect', requireAuth, requireSuperadmin, async (_req, res) => {
    const status = await whatsappManager.disconnect();
    res.json({ whatsapp: status });
  });

  app.post('/api/whatsapp/logout', requireAuth, requireSuperadmin, async (_req, res) => {
    const status = await whatsappManager.logout();
    res.json({ whatsapp: status });
  });

  app.get('/api/settings', requireAuth, requireSuperadmin, (_req, res) => {
    res.json({
      settings: getRuntimeSettings(),
      scheduler: recapScheduler.getStatus(),
    });
  });

  app.patch('/api/settings', requireAuth, requireSuperadmin, (req, res) => {
    try {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pengaturan tidak valid.' });
        return;
      }

      const updated = updateRuntimeSettings(parsed.data);
      recapScheduler.startOrRefresh();
      res.json({
        settings: updated,
        scheduler: recapScheduler.getStatus(),
      });
    } catch (err) {
      log.error({ err }, 'PATCH /api/settings failed');
      res.status(500).json({ error: 'Gagal menyimpan pengaturan.' });
    }
  });

  app.post('/api/scheduler/trigger', requireAuth, requireSuperadmin, async (req, res) => {
    try {
      const targetPhone =
        typeof req.body?.userPhone === 'string' && req.body.userPhone !== 'ALL'
          ? normalizePhoneNumber(req.body.userPhone)
          : undefined;
      const report = await recapScheduler.dispatchDailyRecap(targetPhone);
      res.json({ report, scheduler: recapScheduler.getStatus() });
    } catch (err) {
      log.error({ err }, 'POST /api/scheduler/trigger failed');
      res.status(500).json({ error: 'Gagal mengirim rekap harian.' });
    }
  });

  // Superadmin User Management
  app.get('/api/admin/users', requireAuth, requireSuperadmin, (_req, res) => {
    try {
      const usersList = listAllUsers().map((u) => ({
        ...u,
        transactionCount: u.whatsappPhone ? countTransactions(u.whatsappPhone) : 0,
      }));
      res.json({ users: usersList });
    } catch (err) {
      handleAuthError(res, err, 'Gagal memuat daftar pengguna.');
    }
  });

  app.post('/api/admin/users', requireAuth, requireSuperadmin, (req, res) => {
    try {
      const parsed = adminCreateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data pengguna baru tidak valid.' });
        return;
      }
      const created = adminCreateUser(parsed.data);
      res.status(201).json({ user: created });
    } catch (err) {
      handleAuthError(res, err, 'Gagal menambahkan pengguna.');
    }
  });

  app.patch('/api/admin/users/:id', requireAuth, requireSuperadmin, (req, res) => {
    try {
      const userId = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
      const parsed = adminUpdateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pembaruan data pengguna tidak valid.' });
        return;
      }
      const updated = adminUpdateUser(userId, parsed.data);
      res.json({ user: updated });
    } catch (err) {
      handleAuthError(res, err, 'Gagal memperbarui pengguna.');
    }
  });

  app.delete('/api/admin/users/:id', requireAuth, requireSuperadmin, (req: AuthenticatedRequest, res) => {
    try {
      const userId = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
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
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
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

  const hasSavedSession = fs.existsSync(path.join(env.AUTH_SESSION_DIR, 'creds.json'));
  if (env.WHATSAPP_AUTO_CONNECT || hasSavedSession) {
    void whatsappManager.connect({
      method: env.WHATSAPP_AUTH_METHOD,
      phoneNumber: env.PAIRING_PHONE_NUMBER,
    });
  }

  app.listen(env.PORT, '0.0.0.0', () => {
    log.info(
      {
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
        autoConnectWhatsApp: env.WHATSAPP_AUTO_CONNECT || hasSavedSession,
        smtpConfigured: isSmtpConfigured(),
      },
      `KasWA Server & Dashboard listening on http://0.0.0.0:${env.PORT}`
    );
  });
}

void startServer();
