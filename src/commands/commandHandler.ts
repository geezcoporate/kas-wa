import { parseLocalTransactionText } from '../ai/localParser.ts';
import {
  parseNaturalLanguageTransaction,
  parseReceiptImageTransaction,
} from '../ai/transactionParser.ts';
import { normalizePhoneNumber } from '../config/env.ts';
import { createChildLogger } from '../config/logger.ts';
import {
  deleteTransactionById,
  getRecentTransactions,
  getRuntimeSettings,
  getUserRuntimeSettings,
  isPhoneAllowed,
} from '../db/repository.ts';
import { generateMonthlyCsv, generateMonthlyXlsx } from '../services/exportService.ts';
import {
  formatDailyRecapMessage,
  formatMonthlyRecapMessage,
  formatTransactionConfirmation,
  getDailyRecap,
  getMonthlyRecap,
  recordTransaction,
} from '../services/financeService.ts';
import { formatIndonesianDate, formatRupiah } from '../utils/format.ts';

const log = createChildLogger('commands');

export interface BotDocumentAttachment {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  format: 'csv' | 'xlsx';
}

export interface BotReply {
  text: string;
  document?: BotDocumentAttachment;
  transactionId?: number;
  blocked?: boolean;
}

export interface IncomingMessagePayload {
  userId?: number;
  userPhone: string;
  text?: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
  bypassWhitelist?: boolean;
}

export function buildHelpMessage(): string {
  return [
    `*Panduan Bot Keuangan KasWA*`,
    ``,
    `*1. Catat Transaksi (Bahasa Santai)*`,
    `Langsung kirim chat biasa, contoh:`,
    `• _makan siang warteg 25rb cash_`,
    `• _beli kopi 35k qris bca_`,
    `• _gaji masuk 8.5jt_`,
    `• _kemarin bayar listrik 300.000_`,
    ``,
    `*2. Catat Cepat Tanpa LLM (Selalu Lokal)*`,
    `• /keluar <nominal> <catatan> — contoh: _/keluar 25rb makan siang cash_`,
    `• /masuk <nominal> <catatan> — contoh: _/masuk 8.5jt gaji transfer bca_`,
    ``,
    `*3. Foto Struk / Nota (OCR Gemini)*`,
    `Kirim foto struk belanja (boleh ditambah catatan) untuk mencatat total belanja dan itemnya otomatis.`,
    ``,
    `*4. Perintah Laporan & Manajemen*`,
    `• /rekap atau /hari — Ringkasan hari ini`,
    `• /bulan — Rekap bulan ini per kategori`,
    `• /riwayat [jumlah] — N transaksi terakhir (default 5)`,
    `• /hapus <id> — Hapus transaksi berdasarkan ID`,
    `• /export — Unduh laporan Excel (.xlsx) bulan ini`,
    `• /export csv — Unduh laporan CSV bulan ini`,
    `• /help — Menampilkan panduan ini`,
  ].join('\n');
}

export async function handleSlashCommand(
  userPhone: string,
  rawText: string
): Promise<BotReply> {
  const parts = rawText.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const arg1 = parts[1]?.trim();

  switch (cmd) {
    case '/help':
    case '/start':
    case '/menu':
      return { text: buildHelpMessage() };

    case '/keluar':
    case '/out':
    case '/masuk':
    case '/in': {
      const forcedType = cmd === '/masuk' || cmd === '/in' ? 'INCOME' : 'EXPENSE';
      const rest = rawText.trim().slice(parts[0].length).trim();
      if (!rest) {
        return {
          text:
            forcedType === 'EXPENSE'
              ? 'Format: */keluar <nominal> <catatan>*\nContoh: _/keluar 25rb makan siang warteg cash_'
              : 'Format: */masuk <nominal> <catatan>*\nContoh: _/masuk 8.5jt gaji transfer bca_',
        };
      }

      const parsed = parseLocalTransactionText(rest, forcedType);
      if (!parsed.ok) {
        return { text: parsed.message };
      }

      const { transaction, todayRecap, monthRecap } = recordTransaction(
        userPhone,
        parsed.data
      );
      return {
        text: formatTransactionConfirmation(transaction, todayRecap, monthRecap),
        transactionId: transaction.id,
      };
    }

    case '/rekap':
    case '/hari': {
      const recap = getDailyRecap(userPhone);
      return { text: formatDailyRecapMessage(recap) };
    }

    case '/bulan': {
      const monthArg = arg1 && /^\d{4}-\d{2}$/.test(arg1) ? arg1 : undefined;
      const recap = getMonthlyRecap(userPhone, monthArg);
      return { text: formatMonthlyRecapMessage(recap) };
    }

    case '/riwayat': {
      const requestedLimit = arg1 ? Number.parseInt(arg1, 10) : 5;
      const limit = Number.isFinite(requestedLimit)
        ? Math.max(1, Math.min(requestedLimit, 20))
        : 5;

      const items = getRecentTransactions(userPhone, limit);
      if (items.length === 0) {
        return {
          text: `*Riwayat Transaksi*\n\nBelum ada transaksi yang tercatat untuk akun Anda.`,
        };
      }

      const lines = [`*${items.length} Transaksi Terakhir*`, ``];
      for (const tx of items) {
        const sign = tx.type === 'INCOME' ? '+' : '-';
        lines.push(
          `*#${tx.id}* · ${formatIndonesianDate(tx.transactionDate)}`,
          `   ${sign}${formatRupiah(tx.amount)} · ${tx.category} (${tx.paymentMethod})`,
          `   ${tx.description}`
        );
      }
      lines.push(``, `_Untuk menghapus transaksi, ketik: /hapus <id>_`);
      return { text: lines.join('\n') };
    }

    case '/hapus': {
      const id = arg1 ? Number.parseInt(arg1.replace(/^#/, ''), 10) : Number.NaN;
      if (!Number.isInteger(id) || id <= 0) {
        return {
          text: `Format perintah kurang tepat. Gunakan */hapus <id>* (contoh: _/hapus 12_). Ketik /riwayat untuk melihat ID transaksi.`,
        };
      }

      const deleted = deleteTransactionById(id, userPhone);
      if (!deleted) {
        return {
          text: `Transaksi *#${id}* tidak ditemukan pada akun Anda. Ketik /riwayat untuk mengecek ID yang tersedia.`,
        };
      }

      return {
        text: [
          `*Transaksi #${deleted.id} Dihapus*`,
          ``,
          `${deleted.description} — ${formatRupiah(deleted.amount)} (${deleted.category})`,
        ].join('\n'),
      };
    }

    case '/export': {
      const formatArg = arg1?.toLowerCase() === 'csv' ? 'csv' : 'xlsx';
      const monthArg =
        parts[2] && /^\d{4}-\d{2}$/.test(parts[2])
          ? parts[2]
          : arg1 && /^\d{4}-\d{2}$/.test(arg1)
            ? arg1
            : undefined;

      const exportResult =
        formatArg === 'csv'
          ? generateMonthlyCsv(userPhone, monthArg)
          : await generateMonthlyXlsx(userPhone, monthArg);

      if (exportResult.rowCount === 0) {
        return {
          text: `Belum ada transaksi pada bulan ${exportResult.monthKey} untuk diekspor. Catat transaksi terlebih dahulu.`,
        };
      }

      return {
        text: `*Laporan ${exportResult.format.toUpperCase()} Siap*\nFile *${exportResult.fileName}* berisi ${exportResult.rowCount} transaksi telah dibuat.`,
        document: {
          buffer: exportResult.buffer,
          fileName: exportResult.fileName,
          mimeType: exportResult.mimeType,
          format: exportResult.format,
        },
      };
    }

    default:
      return {
        text: `Perintah *${cmd}* belum dikenali. Ketik /help untuk melihat daftar perintah yang tersedia.`,
      };
  }
}

export async function processIncomingMessage(
  payload: IncomingMessagePayload
): Promise<BotReply> {
  const normalizedPhone = normalizePhoneNumber(payload.userPhone);
  if (!normalizedPhone) {
    return {
      text: 'Nomor pengirim tidak valid.',
      blocked: true,
    };
  }

  if (!payload.bypassWhitelist && !isPhoneAllowed(normalizedPhone)) {
    log.warn({ userPhone: normalizedPhone }, 'Blocked message from non-whitelisted number');
    return {
      text: 'Maaf, nomor Anda belum terdaftar pada daftar akses bot ini.',
      blocked: true,
    };
  }

  const text = (payload.text ?? '').trim();

  try {
    // 1. Slash command routing
    if (text.startsWith('/') && !payload.imageBuffer) {
      return await handleSlashCommand(normalizedPhone, text);
    }

    // 2. Receipt OCR flow when image is attached
    if (payload.imageBuffer && payload.imageMimeType) {
      const parsed = await parseReceiptImageTransaction(
        payload.imageBuffer,
        payload.imageMimeType,
        text || undefined
      );

      if (!parsed.ok) {
        return { text: parsed.message };
      }

      const { transaction, todayRecap, monthRecap } = recordTransaction(
        normalizedPhone,
        parsed.data
      );

      return {
        text: formatTransactionConfirmation(
          transaction,
          todayRecap,
          monthRecap,
          parsed.data.items
        ),
        transactionId: transaction.id,
      };
    }

    // 3. Natural language transaction parsing (Local Rule-Based OR Gemini AI)
    const settings =
      typeof payload.userId === 'number'
        ? getUserRuntimeSettings(payload.userId)
        : getRuntimeSettings();
    const parsed =
      settings.parserMode === 'local'
        ? parseLocalTransactionText(text)
        : await parseNaturalLanguageTransaction(text);

    if (!parsed.ok) {
      return { text: parsed.message };
    }

    const { transaction, todayRecap, monthRecap } = recordTransaction(
      normalizedPhone,
      parsed.data
    );

    return {
      text: formatTransactionConfirmation(transaction, todayRecap, monthRecap),
      transactionId: transaction.id,
    };
  } catch (err) {
    log.error({ err, userPhone: normalizedPhone }, 'Unexpected error processing incoming message');
    return {
      text: 'Maaf, terjadi kendala internal saat memproses pesan Anda. Silakan coba beberapa saat lagi atau ketik /help.',
    };
  }
}
