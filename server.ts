import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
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
import { generateMonthlyCsv, generateMonthlyXlsx } from './src/services/exportService.ts';
import { getDailyRecap, getMonthlyRecap } from './src/services/financeService.ts';
import { recapScheduler } from './src/services/schedulerService.ts';
import { getMonthBoundsIso, getMonthKeyInTimezone, toWibIsoString } from './src/utils/format.ts';
import { whatsappManager } from './src/whatsapp/baileysManager.ts';

const log = createChildLogger('server');

const manualTxSchema = z.object({
  userPhone: z.string().min(6).max(32),
  type: z.enum(['INCOME', 'EXPENSE']),
  amount: z.coerce.number().int().positive().max(1_000_000_000_000),
  category: z.string().trim().min(1).max(60),
  paymentMethod: z.string().trim().min(1).max(60).default('Lainnya'),
  description: z.string().trim().min(1).max(300),
  transactionDate: z.string().optional(),
});

const simulatorSendSchema = z.object({
  userPhone: z.string().min(6).max(32),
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

function sanitizeUserPhoneQuery(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.trim().toUpperCase() === 'ALL') {
    return 'ALL';
  }
  return normalizePhoneNumber(raw) || 'ALL';
}

function sanitizeMonthQuery(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return getMonthKeyInTimezone(new Date());
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  // 1. Overview & Analytics
  app.get('/api/overview', (req, res) => {
    try {
      const userPhone = sanitizeUserPhoneQuery(req.query.userPhone);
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
        users: getDistinctUsers(),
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

  // 2. Transactions CRUD
  app.get('/api/transactions', (req, res) => {
    try {
      const userPhone = sanitizeUserPhoneQuery(req.query.userPhone);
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

  app.post('/api/transactions', (req, res) => {
    try {
      const parsed = manualTxSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Data transaksi tidak valid.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const d = parsed.data;
      const normalizedDate = d.transactionDate
        ? /^\d{4}-\d{2}-\d{2}$/.test(d.transactionDate)
          ? `${d.transactionDate}T12:00:00+07:00`
          : toWibIsoString(new Date(d.transactionDate))
        : toWibIsoString(new Date());

      const created = createTransaction({
        userPhone: normalizePhoneNumber(d.userPhone),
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

  app.delete('/api/transactions/:id', (req, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID transaksi tidak valid.' });
        return;
      }

      const scopedPhone =
        typeof req.query.userPhone === 'string' &&
        req.query.userPhone.trim() &&
        req.query.userPhone !== 'ALL'
          ? normalizePhoneNumber(req.query.userPhone)
          : undefined;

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

  // 3. Export CSV & Excel (.xlsx)
  app.get('/api/export', async (req, res) => {
    try {
      const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
      const userPhone = sanitizeUserPhoneQuery(req.query.userPhone);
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

  // 4. WhatsApp Chat & Receipt OCR Simulator (uses shared core bot engine)
  app.get('/api/simulator/messages', (req, res) => {
    try {
      const userPhone = normalizePhoneNumber(
        typeof req.query.userPhone === 'string' && req.query.userPhone !== 'ALL'
          ? req.query.userPhone
          : getDistinctUsers()[0] || '6281234567890'
      );
      const messages = getSimulatorMessages(userPhone);
      res.json({ userPhone, messages });
    } catch (err) {
      log.error({ err }, 'GET /api/simulator/messages failed');
      res.status(500).json({ error: 'Gagal memuat riwayat simulator.' });
    }
  });

  app.post('/api/simulator/send', async (req, res) => {
    try {
      const parsed = simulatorSendSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Input pesan simulator tidak valid.' });
        return;
      }

      const { userPhone, text, imageBase64, imageMimeType, imageName } = parsed.data;
      const normalizedPhone = normalizePhoneNumber(userPhone) || '6281234567890';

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
        bypassWhitelist: true, // Simulator allows previewing any selected user phone cleanly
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

  app.delete('/api/simulator/messages', (req, res) => {
    try {
      const userPhone = normalizePhoneNumber(
        typeof req.query.userPhone === 'string' ? req.query.userPhone : '6281234567890'
      );
      clearSimulatorMessages(userPhone);
      res.json({ cleared: true });
    } catch (err) {
      log.error({ err }, 'DELETE /api/simulator/messages failed');
      res.status(500).json({ error: 'Gagal menghapus riwayat chat simulator.' });
    }
  });

  // 5. WhatsApp Baileys Control Routes
  app.get('/api/whatsapp/status', (_req, res) => {
    res.json({
      whatsapp: whatsappManager.getStatus(),
      scheduler: recapScheduler.getStatus(),
      geminiConfigured: isGeminiConfigured(),
    });
  });

  app.post('/api/whatsapp/connect', async (req, res) => {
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

  app.post('/api/whatsapp/disconnect', async (_req, res) => {
    const status = await whatsappManager.disconnect();
    res.json({ whatsapp: status });
  });

  app.post('/api/whatsapp/logout', async (_req, res) => {
    const status = await whatsappManager.logout();
    res.json({ whatsapp: status });
  });

  // 6. Settings & Cron Scheduler
  app.get('/api/settings', (_req, res) => {
    res.json({
      settings: getRuntimeSettings(),
      scheduler: recapScheduler.getStatus(),
    });
  });

  app.patch('/api/settings', (req, res) => {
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

  app.post('/api/scheduler/trigger', async (req, res) => {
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
      },
      `KasWA Server & Dashboard listening on http://0.0.0.0:${env.PORT}`
    );
  });
}

void startServer();
