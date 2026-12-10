import type { ParseResult } from './transactionParser.ts';
import { getDateKeyInTimezone, toWibIsoString } from '../utils/format.ts';

const INCOME_KEYWORDS = [
  'gaji',
  'gajian',
  'bonus',
  'thr',
  'pemasukan',
  'uang masuk',
  'transfer masuk',
  'tf masuk',
  'terima uang',
  'terima transfer',
  'dapat uang',
  'dpt uang',
  'jualan',
  'omzet',
  'omset',
  'profit',
  'fee',
  'invoice',
  'proyek cair',
  'project cair',
  'cair',
  'freelance',
  'dividen',
  'cashback',
  'refund',
  'komisi',
  'honor',
  'uang saku',
  'masuk',
];

const CATEGORY_RULES: Array<{ category: string; keywords: string[]; incomeOnly?: boolean }> = [
  { category: 'Gaji', keywords: ['gaji', 'gajian', 'honor', 'salary'], incomeOnly: true },
  { category: 'Bonus', keywords: ['bonus', 'thr', 'komisi', 'cashback', 'tip'], incomeOnly: true },
  { category: 'Investasi', keywords: ['dividen', 'saham', 'reksadana', 'deposito', 'crypto', 'emas'] },
  {
    category: 'Minuman',
    keywords: [
      'kopi',
      'coffee',
      'latte',
      'americano',
      'matcha',
      'boba',
      'es teh',
      'teh',
      'jus',
      'starbucks',
      'kenangan',
      'janji jiwa',
      'fore',
      'tuku',
      'minum',
      'minuman',
    ],
  },
  {
    category: 'Makanan',
    keywords: [
      'makan',
      'warteg',
      'nasi',
      'padang',
      'bakso',
      'mie',
      'mi ayam',
      'soto',
      'sate',
      'ayam',
      'sarapan',
      'lunch',
      'dinner',
      'jajan',
      'snack',
      'roti',
      'pizza',
      'burger',
      'resto',
      'warung',
      'kafe',
      'cafe',
      'pecel',
      'gofood',
      'grabfood',
      'shopeefood',
      'makanan',
      'lauk',
      'gorengan',
    ],
  },
  {
    category: 'Transportasi',
    keywords: [
      'bensin',
      'pertamax',
      'pertalite',
      'bbm',
      'parkir',
      'tol',
      'gojek',
      'grab',
      'goride',
      'gocar',
      'maxim',
      'ojol',
      'ojek',
      'kereta',
      'krl',
      'mrt',
      'lrt',
      'transjakarta',
      'bus',
      'angkot',
      'servis',
      'oli',
      'tambal ban',
      'transport',
      'transportasi',
      'pesawat',
    ],
  },
  {
    category: 'Tagihan',
    keywords: [
      'listrik',
      'pln',
      'token',
      'pdam',
      'air',
      'wifi',
      'internet',
      'indihome',
      'biznet',
      'firstmedia',
      'pulsa',
      'kuota',
      'paket data',
      'kos',
      'kost',
      'kontrakan',
      'sewa',
      'cicilan',
      'bpjs',
      'ipl',
      'tagihan',
      'pajak',
      'netflix',
      'spotify',
      'youtube',
      'icloud',
      'langganan',
    ],
  },
  {
    category: 'Belanja',
    keywords: [
      'belanja',
      'indomaret',
      'alfamart',
      'alfamidi',
      'superindo',
      'supermarket',
      'minimarket',
      'tokopedia',
      'shopee',
      'lazada',
      'blibli',
      'baju',
      'celana',
      'sepatu',
      'sabun',
      'shampo',
      'skincare',
      'groceries',
      'pasar',
    ],
  },
  {
    category: 'Kesehatan',
    keywords: [
      'obat',
      'apotek',
      'dokter',
      'klinik',
      'rumah sakit',
      'vitamin',
      'gym',
      'olahraga',
      'kesehatan',
      'medical',
      'gigi',
    ],
  },
  {
    category: 'Hiburan',
    keywords: [
      'nonton',
      'bioskop',
      'xxi',
      'cgv',
      'game',
      'steam',
      'liburan',
      'hotel',
      'konser',
      'karaoke',
      'hiburan',
      'wisata',
    ],
  },
  {
    category: 'Pendidikan',
    keywords: ['buku', 'kursus', 'kelas', 'les', 'spp', 'kuliah', 'seminar', 'udemy', 'pendidikan'],
  },
  {
    category: 'Transfer',
    keywords: ['kirim uang', 'sedekah', 'donasi', 'zakat', 'infaq', 'patungan'],
  },
];

const PAYMENT_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\bqris\s+bca\b/i, label: 'QRIS BCA' },
  { regex: /\bqris\s+mandiri\b/i, label: 'QRIS Mandiri' },
  { regex: /\bqris\s+bri\b/i, label: 'QRIS BRI' },
  { regex: /\bqris\s+bni\b/i, label: 'QRIS BNI' },
  { regex: /\bqris\s+gopay\b/i, label: 'QRIS GoPay' },
  { regex: /\bqris\b/i, label: 'QRIS' },
  { regex: /\b(?:transfer|tf)\s+bca\b/i, label: 'Transfer BCA' },
  { regex: /\b(?:transfer|tf)\s+mandiri\b/i, label: 'Transfer Mandiri' },
  { regex: /\b(?:transfer|tf)\s+bri\b/i, label: 'Transfer BRI' },
  { regex: /\b(?:transfer|tf)\s+bni\b/i, label: 'Transfer BNI' },
  { regex: /\b(?:transfer|tf)\s+bsi\b/i, label: 'Transfer BSI' },
  { regex: /\b(?:transfer|tf)\s+jago\b/i, label: 'Transfer Jago' },
  { regex: /\b(?:transfer|tf)\s+seabank\b/i, label: 'Transfer SeaBank' },
  { regex: /\bgopay\b/i, label: 'GoPay' },
  { regex: /\bovo\b/i, label: 'OVO' },
  { regex: /\bdana\b/i, label: 'Dana' },
  { regex: /\b(?:shopeepay|spay)\b/i, label: 'ShopeePay' },
  { regex: /\blinkaja\b/i, label: 'LinkAja' },
  { regex: /\b(?:kartu\s+kredit|kredit|cc)\b/i, label: 'Kartu Kredit' },
  { regex: /\bdebit\b/i, label: 'Debit' },
  { regex: /\b(?:cash|tunai)\b/i, label: 'Cash' },
  { regex: /\b(?:transfer|tf)\b/i, label: 'Transfer' },
  { regex: /\b(?:e-?wallet)\b/i, label: 'E-Wallet' },
  { regex: /\bbca\b/i, label: 'Transfer BCA' },
  { regex: /\bmandiri\b/i, label: 'Transfer Mandiri' },
  { regex: /\bbri\b/i, label: 'Transfer BRI' },
  { regex: /\bbni\b/i, label: 'Transfer BNI' },
];

const SLANG_AMOUNTS: Array<{ regex: RegExp; amount: number }> = [
  { regex: /\bseceng\b/i, amount: 1_000 },
  { regex: /\bgoceng\b/i, amount: 5_000 },
  { regex: /\bceban\b/i, amount: 10_000 },
  { regex: /\bgoban\b/i, amount: 50_000 },
  { regex: /\bcepek\b/i, amount: 100_000 },
];

const INDONESIAN_WEEKDAYS: Record<string, number> = {
  minggu: 0,
  ahad: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  'jum’at': 5,
  sabtu: 6,
};

const INDONESIAN_MONTHS: Record<string, number> = {
  jan: 1,
  januari: 1,
  feb: 2,
  februari: 2,
  mar: 3,
  maret: 3,
  apr: 4,
  april: 4,
  mei: 5,
  jun: 6,
  juni: 6,
  jul: 7,
  juli: 7,
  agu: 8,
  ags: 8,
  agustus: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
};

function getTodayWibParts(): { year: number; month: number; day: number; dow: number } {
  const todayKey = getDateKeyInTimezone(new Date());
  const [y, m, d] = todayKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { year: y, month: m, day: d, dow };
}

function shiftDateDays(daysDelta: number): string {
  const { year, month, day } = getTodayWibParts();
  const shifted = new Date(Date.UTC(year, month - 1, day + daysDelta));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}T12:00:00+07:00`;
}

function resolvePastWeekday(dayNameRaw: string): string {
  const key = dayNameRaw.toLowerCase();
  const targetDow = INDONESIAN_WEEKDAYS[key];
  const { dow: todayDow } = getTodayWibParts();
  let diff = (todayDow - targetDow + 7) % 7;
  if (diff === 0) diff = 7; // "sabtu kemarin" on a Saturday means last week's Saturday
  return shiftDateDays(-diff);
}

function extractRelativeDate(text: string): { iso: string; remainingText: string } {
  const nowIso = toWibIsoString(new Date());

  // 1. Named weekdays with relative qualifiers:
  //    "hari sabtu kemarin", "sabtu lalu", "hari minggu kemarin", "hari minggu lalu", "pas hari jumat"
  const weekdayMatch = text.match(
    /\b(?:(?:pas|waktu|pada)\s+)?(?:hari\s+)?(senin|selasa|rabu|kamis|jum['’]?at|sabtu|ahad)\s+(?:kemarin|kmrn|kemaren|lalu|yang\s+lalu|tadi)\b|\b(?:(?:pas|waktu|pada)\s+)?hari\s+(minggu|senin|selasa|rabu|kamis|jum['’]?at|sabtu|ahad)(?:\s+(?:kemarin|kmrn|kemaren|lalu|yang\s+lalu))?\b|\b(minggu)\s+(?:kemarin|kmrn|kemaren)\b/i
  );
  if (weekdayMatch) {
    const matchedDay = weekdayMatch[1] || weekdayMatch[2] || weekdayMatch[3];
    if (matchedDay) {
      return {
        iso: resolvePastWeekday(matchedDay),
        remainingText: text.replace(weekdayMatch[0], ' '),
      };
    }
  }

  // 2. "2 hari lalu" / "3 hari yang lalu"
  const daysAgoMatch = text.match(/\b(\d{1,2})\s+hari\s+(?:yang\s+)?lalu\b/i);
  if (daysAgoMatch) {
    const days = Number.parseInt(daysAgoMatch[1], 10);
    if (days >= 1 && days <= 60) {
      return {
        iso: shiftDateDays(-days),
        remainingText: text.replace(daysAgoMatch[0], ' '),
      };
    }
  }

  // 3. "kemarin lusa" / "lusa kemarin"
  const lusaKemarin = text.match(/\b(?:kemarin\s+lusa|lusa\s+kemarin)\b/i);
  if (lusaKemarin) {
    return {
      iso: shiftDateDays(-2),
      remainingText: text.replace(lusaKemarin[0], ' '),
    };
  }

  // 4. "kemarin" / "kmrn" / "kemaren"
  const kemarin = text.match(/\b(?:kemarin|kmrn|kemaren)\b/i);
  if (kemarin) {
    return {
      iso: shiftDateDays(-1),
      remainingText: text.replace(kemarin[0], ' '),
    };
  }

  // 5. "minggu lalu" / "pekan lalu" (7 days ago)
  const mingguLalu = text.match(/\b(?:minggu|pekan)\s+lalu\b/i);
  if (mingguLalu) {
    return {
      iso: shiftDateDays(-7),
      remainingText: text.replace(mingguLalu[0], ' '),
    };
  }

  // 6. Explicit Indonesian date with month name: "tgl 5 des", "5 desember", "5 des 2026"
  const monthNamesPattern = Object.keys(INDONESIAN_MONTHS).join('|');
  const namedDateMatch = text.match(
    new RegExp(
      `\\b(?:(?:tgl|tanggal)\\s+)?(\\d{1,2})\\s+(${monthNamesPattern})(?:\\s+(\\d{4}))?\\b`,
      'i'
    )
  );
  if (namedDateMatch) {
    const { year: curYear } = getTodayWibParts();
    const day = Number.parseInt(namedDateMatch[1], 10);
    const month = INDONESIAN_MONTHS[namedDateMatch[2].toLowerCase()];
    const year = namedDateMatch[3] ? Number.parseInt(namedDateMatch[3], 10) : curYear;
    if (month && day >= 1 && day <= 31) {
      const maxDay = new Date(year, month, 0).getDate();
      const clampedDay = String(Math.min(day, maxDay)).padStart(2, '0');
      const paddedMonth = String(month).padStart(2, '0');
      return {
        iso: `${year}-${paddedMonth}-${clampedDay}T12:00:00+07:00`,
        remainingText: text.replace(namedDateMatch[0], ' '),
      };
    }
  }

  // 7. Numeric date DD/MM or DD/MM/YYYY or DD-MM-YYYY
  const numericDateMatch = text.match(
    /\b(?:(?:tgl|tanggal)\s+)?(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{4}))?\b/i
  );
  if (numericDateMatch) {
    const { year: curYear } = getTodayWibParts();
    const day = Number.parseInt(numericDateMatch[1], 10);
    const month = Number.parseInt(numericDateMatch[2], 10);
    const year = numericDateMatch[3] ? Number.parseInt(numericDateMatch[3], 10) : curYear;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const maxDay = new Date(year, month, 0).getDate();
      const clampedDay = String(Math.min(day, maxDay)).padStart(2, '0');
      const paddedMonth = String(month).padStart(2, '0');
      return {
        iso: `${year}-${paddedMonth}-${clampedDay}T12:00:00+07:00`,
        remainingText: text.replace(numericDateMatch[0], ' '),
      };
    }
  }

  // 8. Day of current month: "tgl 5" / "tanggal 12"
  const tglMatch = text.match(/\b(?:tgl|tanggal)\s+(\d{1,2})\b/i);
  if (tglMatch) {
    const day = Number.parseInt(tglMatch[1], 10);
    if (day >= 1 && day <= 31) {
      const { year, month } = getTodayWibParts();
      const maxDay = new Date(year, month, 0).getDate();
      const clampedDay = String(Math.min(day, maxDay)).padStart(2, '0');
      const paddedMonth = String(month).padStart(2, '0');
      return {
        iso: `${year}-${paddedMonth}-${clampedDay}T12:00:00+07:00`,
        remainingText: text.replace(tglMatch[0], ' '),
      };
    }
  }

  return { iso: nowIso, remainingText: text };
}

function parseDecimalNumber(raw: string): number {
  const normalized = raw.replace(',', '.');
  return Number.parseFloat(normalized);
}

function extractAmount(text: string): { amount: number | null; remainingText: string } {
  // 1. Millions: 8.5jt, 8,5 juta, Rp 2jt
  const jtMatch = text.match(/(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(?:jt|juta)\b/i);
  if (jtMatch) {
    const val = parseDecimalNumber(jtMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return {
        amount: Math.round(val * 1_000_000),
        remainingText: text.replace(jtMatch[0], ' '),
      };
    }
  }

  // 2. Thousands: 25rb, 35k, 1.5 ribu, Rp25rb
  const rbMatch = text.match(/(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(?:rb|ribu|k)\b/i);
  if (rbMatch) {
    const val = parseDecimalNumber(rbMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return {
        amount: Math.round(val * 1_000),
        remainingText: text.replace(rbMatch[0], ' '),
      };
    }
  }

  // 3. Formatted Indonesian thousands: 300.000, 1.250.000, Rp 25.000
  const dottedMatch = text.match(/(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+)(?:\b|,00)/i);
  if (dottedMatch) {
    const val = Number.parseInt(dottedMatch[1].replace(/\./g, ''), 10);
    if (Number.isFinite(val) && val > 0) {
      return {
        amount: val,
        remainingText: text.replace(dottedMatch[0], ' '),
      };
    }
  }

  // 4. Explicit Rp prefix or plain >= 3-digit integer (e.g. Rp 50000 or 25000)
  const plainMatch = text.match(/(?:rp\.?\s*)(\d+)|\b(\d{3,12})\b/i);
  if (plainMatch) {
    const rawNum = plainMatch[1] ?? plainMatch[2];
    const val = Number.parseInt(rawNum, 10);
    if (Number.isFinite(val) && val > 0) {
      return {
        amount: val,
        remainingText: text.replace(plainMatch[0], ' '),
      };
    }
  }

  // 5. Indonesian slang amounts
  for (const slang of SLANG_AMOUNTS) {
    const m = text.match(slang.regex);
    if (m) {
      return {
        amount: slang.amount,
        remainingText: text.replace(m[0], ' '),
      };
    }
  }

  return { amount: null, remainingText: text };
}

function extractPaymentMethod(text: string): { paymentMethod: string; remainingText: string } {
  for (const item of PAYMENT_PATTERNS) {
    const m = text.match(item.regex);
    if (m) {
      return {
        paymentMethod: item.label,
        remainingText: text.replace(m[0], ' '),
      };
    }
  }
  return { paymentMethod: 'Lainnya', remainingText: text };
}

function detectType(text: string, forcedType?: 'INCOME' | 'EXPENSE'): 'INCOME' | 'EXPENSE' {
  if (forcedType) return forcedType;
  const lower = text.toLowerCase();
  for (const kw of INCOME_KEYWORDS) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
      return 'INCOME';
    }
  }
  return 'EXPENSE';
}

function detectCategory(text: string, type: 'INCOME' | 'EXPENSE'): string {
  const lower = text.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.incomeOnly && type !== 'INCOME') continue;
    for (const kw of rule.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
        return rule.category;
      }
    }
  }
  return type === 'INCOME' ? 'Gaji' : 'Lainnya';
}

function cleanDescription(text: string, fallbackCategory: string): string {
  const cleaned = text
    .replace(/\b(?:rp\.?|idr|pakai|pake|via|dengan|ke|di|untuk|buat)\b/gi, ' ')
    .replace(/[-_,;|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return fallbackCategory;
  }

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Pure local, zero-LLM rule-based Indonesian transaction parser.
 * Understands natural Indonesian shorthand (25rb, 35k, 8.5jt, 300.000, kemarin, cash, qris bca)
 * without making any external API call.
 */
export function parseLocalTransactionText(
  rawText: string,
  forcedType?: 'INCOME' | 'EXPENSE'
): ParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'NOT_A_TRANSACTION',
      message:
        'Pesan kosong. Contoh format lokal: "makan siang warteg 25rb cash" atau "/keluar 25rb makan siang cash".',
    };
  }

  const dateRes = extractRelativeDate(trimmed);
  const amountRes = extractAmount(dateRes.remainingText);

  if (!amountRes.amount || amountRes.amount <= 0) {
    return {
      ok: false,
      code: 'NOT_A_TRANSACTION',
      message:
        'Nominal transaksi belum ditemukan. Sertakan nominal seperti "25rb", "35k", "8.5jt", atau "300.000" — contoh: "beli kopi 35k qris" atau "/keluar 25rb makan siang cash".',
    };
  }

  const type = detectType(trimmed, forcedType);
  const paymentRes = extractPaymentMethod(amountRes.remainingText);
  const category = detectCategory(trimmed, type);
  const description = cleanDescription(paymentRes.remainingText, category);

  return {
    ok: true,
    data: {
      type,
      amount: amountRes.amount,
      category,
      paymentMethod: paymentRes.paymentMethod,
      description: description.slice(0, 120),
      transactionDate: dateRes.iso,
    },
  };
}
