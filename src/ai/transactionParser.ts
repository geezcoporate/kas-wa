import { ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { createChildLogger } from '../config/logger.ts';
import { getDateKeyInTimezone, toWibIsoString } from '../utils/format.ts';
import { GEMINI_MODEL, getGeminiClient } from './geminiClient.ts';

const log = createChildLogger('ai-parser');

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RECEIPT_BYTES = 8 * 1024 * 1024; // 8 MB

export const parsedTransactionSchema = z.object({
  is_transaction: z.boolean(),
  type: z.enum(['INCOME', 'EXPENSE']).optional(),
  amount: z.number().finite().positive().optional(),
  category: z.string().min(1).max(60).optional(),
  payment_method: z.string().min(1).max(60).optional(),
  description: z.string().min(1).max(300).optional(),
  transaction_date: z.string().optional(),
  merchant: z.string().max(120).optional(),
  items: z.array(z.string().max(120)).max(25).optional(),
  reason: z.string().max(300).optional(),
});

export type RawParsedTransaction = z.infer<typeof parsedTransactionSchema>;

export interface ValidatedTransactionInput {
  type: 'INCOME' | 'EXPENSE';
  amount: number;
  category: string;
  paymentMethod: string;
  description: string;
  transactionDate: string;
  merchant?: string;
  items?: string[];
}

export type ParseResult =
  | { ok: true; data: ValidatedTransactionInput }
  | { ok: false; code: 'NOT_A_TRANSACTION' | 'INVALID_DATA' | 'AI_ERROR'; message: string };

const transactionResponseSchema = {
  type: Type.OBJECT,
  properties: {
    is_transaction: {
      type: Type.BOOLEAN,
      description:
        'true jika pesan berisi pencatatan pemasukan atau pengeluaran yang memiliki nominal uang; false jika hanya sapaan, pertanyaan, atau tidak ada nominal jelas.',
    },
    type: {
      type: Type.STRING,
      enum: ['INCOME', 'EXPENSE'],
      description:
        'INCOME untuk pemasukan (gaji, bonus, transfer masuk, jualan, cashback, terima uang). EXPENSE untuk pengeluaran (beli, makan, bayar, topup, parkir, tagihan).',
    },
    amount: {
      type: Type.NUMBER,
      description:
        'Nominal utuh dalam Rupiah (angka bulat positif). Konversi otomatis: 25rb/25k -> 25000, 8.5jt/8,5 juta -> 8500000, 300.000 -> 300000, ceban -> 10000, goceng -> 5000.',
    },
    category: {
      type: Type.STRING,
      description:
        'Pilih salah satu kategori ringkas bahasa Indonesia: Makanan, Minuman, Transportasi, Tagihan, Belanja, Hiburan, Kesehatan, Pendidikan, Gaji, Bonus, Investasi, Transfer, atau Lainnya.',
    },
    payment_method: {
      type: Type.STRING,
      description:
        'Metode pembayaran, contoh: Cash, QRIS, QRIS BCA, Transfer BCA, Transfer Mandiri, GoPay, OVO, Dana, ShopeePay, Debit, Kartu Kredit, atau Lainnya jika tidak disebutkan.',
    },
    description: {
      type: Type.STRING,
      description: 'Deskripsi singkat, rapi, dan jelas dalam bahasa Indonesia (maksimal 120 karakter).',
    },
    transaction_date: {
      type: Type.STRING,
      description:
        'Tanggal & waktu transaksi dalam format ISO 8601 zona WIB (+07:00), contoh: 2026-12-09T12:00:00+07:00. Gunakan tanggal referensi hari ini jika tidak disebut waktu lain.',
    },
    merchant: {
      type: Type.STRING,
      description: 'Nama toko/merchant jika terlihat di pesan atau struk (opsional).',
    },
    items: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Daftar item belanja singkat jika berasal dari foto struk (opsional).',
    },
    reason: {
      type: Type.STRING,
      description:
        'Penjelasan ramah singkat dalam bahasa Indonesia jika is_transaction bernilai false atau nominal tidak jelas.',
    },
  },
  required: ['is_transaction'],
};

function normalizeTransactionDate(rawDate: string | undefined, fallbackIso: string): string {
  if (!rawDate || !rawDate.trim()) return fallbackIso;
  const trimmed = rawDate.trim();
  // If model returns YYYY-MM-DD only, attach current WIB time or noon WIB
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T12:00:00+07:00`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return fallbackIso;
  }
  return toWibIsoString(parsed);
}

function finalizeParsedPayload(rawJson: string, fallbackIso: string): ParseResult {
  let parsedObj: unknown;
  try {
    const cleaned = rawJson
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    parsedObj = JSON.parse(cleaned);
  } catch (err) {
    log.warn({ err, rawJson }, 'Failed to JSON.parse Gemini response');
    return {
      ok: false,
      code: 'INVALID_DATA',
      message: 'Format respons AI tidak valid. Coba kirim ulang dengan menyebutkan nominalnya.',
    };
  }

  const zodResult = parsedTransactionSchema.safeParse(parsedObj);
  if (!zodResult.success) {
    log.warn({ issues: zodResult.error.issues }, 'Zod validation failed for parsed transaction');
    return {
      ok: false,
      code: 'INVALID_DATA',
      message:
        'Saya belum bisa memastikan detail transaksinya. Contoh format: "makan siang warteg 25rb cash" atau "gaji masuk 8.5jt".',
    };
  }

  const v = zodResult.data;
  if (!v.is_transaction) {
    return {
      ok: false,
      code: 'NOT_A_TRANSACTION',
      message:
        v.reason ||
        'Pesan ini belum terlihat seperti transaksi keuangan. Coba tulis contohnya: "beli kopi 35k qris bca" atau ketik /help untuk panduan.',
    };
  }

  if (!v.type || !v.amount || v.amount <= 0) {
    return {
      ok: false,
      code: 'INVALID_DATA',
      message:
        'Nominal transaksi tidak terbaca dengan jelas. Sertakan angkanya, misalnya: "bayar listrik 300rb" atau "gaji 8.5jt".',
    };
  }

  return {
    ok: true,
    data: {
      type: v.type,
      amount: Math.round(v.amount),
      category: v.category?.trim() || 'Lainnya',
      paymentMethod: v.payment_method?.trim() || 'Lainnya',
      description: v.description?.trim() || v.merchant?.trim() || v.category?.trim() || 'Transaksi',
      transactionDate: normalizeTransactionDate(v.transaction_date, fallbackIso),
      merchant: v.merchant?.trim() || undefined,
      items: v.items?.filter(Boolean),
    },
  };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Do not retry auth or bad-request errors
      if (/API_KEY|PERMISSION_DENIED|400|403|404/i.test(msg) || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}

function mapGeminiErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
    return 'API Key Gemini belum aktif atau tidak valid. Periksa GEMINI_API_KEY di panel Settings > Secrets atau file .env.';
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return 'Kuota permintaan Gemini sedang penuh (429). Coba lagi beberapa saat.';
  }
  return `Layanan AI sedang terkendala sementara (${msg.slice(0, 120)}). Silakan coba lagi sebentar lagi.`;
}

export async function parseNaturalLanguageTransaction(text: string): Promise<ParseResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'NOT_A_TRANSACTION',
      message: 'Pesan kosong. Tulis transaksi seperti "makan siang 25rb cash" atau ketik /help.',
    };
  }

  const now = new Date();
  const todayKey = getDateKeyInTimezone(now);
  const nowWibIso = toWibIsoString(now);
  const todayWeekday = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
  }).format(now);

  const systemInstruction = `Kamu adalah asisten ekstraksi transaksi keuangan berbahasa Indonesia yang sangat akurat untuk bot WhatsApp bernama KasWA.
Waktu referensi saat ini (WIB / Asia/Jakarta): ${nowWibIso} (Hari ini: ${todayWeekday}, ${todayKey}).

Aturan penting:
1. Konversi singkatan nominal Indonesia ke angka utuh Rupiah:
   - "rb", "ribu", "k" -> x 1.000 (contoh: 25rb = 25000, 35k = 35000, 1.5rb = 1500)
   - "jt", "juta" -> x 1.000.000 (contoh: 8.5jt = 8500000, 1,2 juta = 1200000)
   - Titik sebagai pemisah ribuan di Indonesia: "300.000" = 300000, "1.250.000" = 1250000
   - Bahasa gaul: "goceng" = 5000, "ceban" = 10000, "goban" = 50000, "cepek" = 100000
2. Jika menyebut waktu relatif ("kemarin", "2 hari lalu", "lusa kemarin", "minggu lalu", atau nama hari seperti "hari sabtu kemarin", "senin lalu", "jumat kemarin"), hitung tanggal ISO akurat terhadap ${todayWeekday} ${todayKey} dengan offset +07:00. Jika tidak menyebut tanggal, gunakan ${nowWibIso}.
3. Jika metode pembayaran tidak disebutkan, isi "Lainnya". Jika disebut spesifik seperti "qris bca", "cash", "tunai", "gopay", "ovo", "dana", "transfer mandiri", rapikan kapitalisasinya (misal "QRIS BCA", "Cash", "GoPay").
4. Bedakan INCOME (gaji, bonus, dapat uang, jual, proyek cair, transfer masuk, refund) dan EXPENSE (makan, beli, bayar, kopi, bensin, parkir, langganan, belanja, tagihan).
5. Jika pesan bukan transaksi keuangan (misalnya sekadar "halo", "tes", "apa kabar", atau tidak punya nominal), set is_transaction = false dan isi field reason dengan balasan ramah singkat.`;

  try {
    const ai = getGeminiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Ekstrak transaksi keuangan dari pesan WhatsApp berikut:\n"${trimmed}"`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: transactionResponseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = response.text ?? '';
    return finalizeParsedPayload(rawText, nowWibIso);
  } catch (err) {
    log.error({ err }, 'Gemini text transaction parsing failed');
    return {
      ok: false,
      code: 'AI_ERROR',
      message: mapGeminiErrorMessage(err),
    };
  }
}

export async function parseReceiptImageTransaction(
  imageBuffer: Buffer,
  mimeType: string,
  caption?: string
): Promise<ParseResult> {
  const normalizedMime = mimeType.toLowerCase().split(';')[0].trim();
  if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    return {
      ok: false,
      code: 'INVALID_DATA',
      message: 'Format gambar tidak didukung. Kirim foto struk dalam format JPG, PNG, atau WEBP.',
    };
  }
  if (imageBuffer.byteLength === 0 || imageBuffer.byteLength > MAX_RECEIPT_BYTES) {
    return {
      ok: false,
      code: 'INVALID_DATA',
      message: 'Ukuran foto struk terlalu besar (maksimal 8 MB) atau file kosong.',
    };
  }

  const now = new Date();
  const todayKey = getDateKeyInTimezone(now);
  const nowWibIso = toWibIsoString(now);

  const systemInstruction = `Kamu adalah mesin OCR & ekstraksi struk belanja berbahasa Indonesia untuk bot keuangan KasWA.
Waktu referensi saat ini (WIB): ${nowWibIso} (Tanggal hari ini: ${todayKey}).

Tugasmu:
1. Baca foto struk/nota/bukti transfer secara teliti.
2. Ambil GRAND TOTAL / TOTAL BAYAR akhir (bukan subtotal sebelum pajak/diskon, bukan uang kembalian) sebagai "amount" (angka bulat positif Rupiah).
3. Ekstrak nama toko/merchant (field "merchant") dan daftar item utama maksimal 6 item (field "items").
4. Buat "description" ringkas seperti "Belanja Indomaret (Kopi, Roti, Air Mineral)" atau nama merchant + ringkasan item.
5. Deteksi metode pembayaran dari struk (QRIS, Cash/Tunai, Debit, Transfer, E-Wallet, atau Lainnya).
6. Gunakan tanggal di struk jika terbaca jelas (format ISO +07:00), atau fallback ke ${nowWibIso}.
7. Jika gambar sama sekali bukan struk/nota/bukti pembayaran atau total tidak terbaca, set is_transaction = false dan jelaskan dengan ramah di field "reason".`;

  try {
    const ai = getGeminiClient();
    const base64Data = imageBuffer.toString('base64');
    const promptText = caption?.trim()
      ? `Ekstrak data transaksi dari foto struk ini. Catatan tambahan dari pengguna: "${caption.trim()}"`
      : 'Ekstrak data transaksi (merchant, total akhir, kategori, metode bayar, tanggal, dan item) dari foto struk belanja ini.';

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime,
                data: base64Data,
              },
            },
            { text: promptText },
          ],
        },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: transactionResponseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = response.text ?? '';
    return finalizeParsedPayload(rawText, nowWibIso);
  } catch (err) {
    log.error({ err }, 'Gemini receipt OCR failed');
    return {
      ok: false,
      code: 'AI_ERROR',
      message: mapGeminiErrorMessage(err),
    };
  }
}
