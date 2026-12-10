import type { ValidatedTransactionInput } from '../ai/transactionParser.ts';
import {
  createTransaction,
  listTransactions,
  type TransactionRecord,
} from '../db/repository.ts';
import {
  formatIndonesianDate,
  formatMonthLabel,
  formatRupiah,
  getDateKeyInTimezone,
  getDayBoundsIso,
  getMonthBoundsIso,
  getMonthKeyInTimezone,
} from '../utils/format.ts';

export interface CategoryBreakdown {
  category: string;
  total: number;
  count: number;
  percentage: number;
}

export interface DailySeriesPoint {
  date: string;
  label: string;
  income: number;
  expense: number;
}

export interface DailyRecap {
  dateKey: string;
  income: number;
  expense: number;
  net: number;
  count: number;
  transactions: TransactionRecord[];
  expenseByCategory: CategoryBreakdown[];
}

export interface MonthlyRecap {
  monthKey: string;
  monthLabel: string;
  income: number;
  expense: number;
  net: number;
  count: number;
  avgDailyExpense: number;
  expenseByCategory: CategoryBreakdown[];
  incomeByCategory: CategoryBreakdown[];
  paymentMethodBreakdown: CategoryBreakdown[];
  dailySeries: DailySeriesPoint[];
}

function buildBreakdown(
  rows: TransactionRecord[],
  keyExtractor: (row: TransactionRecord) => string
): CategoryBreakdown[] {
  const totals = new Map<string, { total: number; count: number }>();
  let grandTotal = 0;

  for (const row of rows) {
    const key = keyExtractor(row) || 'Lainnya';
    const current = totals.get(key) ?? { total: 0, count: 0 };
    current.total += row.amount;
    current.count += 1;
    totals.set(key, current);
    grandTotal += row.amount;
  }

  return Array.from(totals.entries())
    .map(([category, stats]) => ({
      category,
      total: stats.total,
      count: stats.count,
      percentage: grandTotal > 0 ? Math.round((stats.total / grandTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

export function getDailyRecap(userPhone: string, dateKey?: string): DailyRecap {
  const targetDateKey = dateKey || getDateKeyInTimezone(new Date());
  const { start, end } = getDayBoundsIso(targetDateKey);
  const rows = listTransactions({
    userPhone,
    startDate: start,
    endDate: end,
  });

  let income = 0;
  let expense = 0;
  const expenseRows: TransactionRecord[] = [];

  for (const tx of rows) {
    if (tx.type === 'INCOME') {
      income += tx.amount;
    } else {
      expense += tx.amount;
      expenseRows.push(tx);
    }
  }

  return {
    dateKey: targetDateKey,
    income,
    expense,
    net: income - expense,
    count: rows.length,
    transactions: rows,
    expenseByCategory: buildBreakdown(expenseRows, (r) => r.category),
  };
}

export function getMonthlyRecap(userPhone: string, monthKey?: string): MonthlyRecap {
  const targetMonthKey = monthKey || getMonthKeyInTimezone(new Date());
  const { start, end } = getMonthBoundsIso(targetMonthKey);
  const rows = listTransactions({
    userPhone,
    startDate: start,
    endDate: end,
  });

  let income = 0;
  let expense = 0;
  const expenseRows: TransactionRecord[] = [];
  const incomeRows: TransactionRecord[] = [];
  const dailyMap = new Map<string, { income: number; expense: number }>();

  for (const tx of rows) {
    const dayKey = getDateKeyInTimezone(new Date(tx.transactionDate));
    const bucket = dailyMap.get(dayKey) ?? { income: 0, expense: 0 };

    if (tx.type === 'INCOME') {
      income += tx.amount;
      incomeRows.push(tx);
      bucket.income += tx.amount;
    } else {
      expense += tx.amount;
      expenseRows.push(tx);
      bucket.expense += tx.amount;
    }
    dailyMap.set(dayKey, bucket);
  }

  // Build continuous daily series up to today (if current month) or end of month
  const [yStr, mStr] = targetMonthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const daysInMonth = new Date(year, month, 0).getDate();
  const todayKey = getDateKeyInTimezone(new Date());
  const isCurrentMonth = targetMonthKey === todayKey.slice(0, 7);
  const elapsedDays = isCurrentMonth ? Math.max(1, Number(todayKey.slice(8, 10))) : daysInMonth;

  const dailySeries: DailySeriesPoint[] = [];
  for (let day = 1; day <= daysInMonth; day++) {
    const padded = String(day).padStart(2, '0');
    const dateKey = `${targetMonthKey}-${padded}`;
    const values = dailyMap.get(dateKey) ?? { income: 0, expense: 0 };
    dailySeries.push({
      date: dateKey,
      label: `${day}/${month}`,
      income: values.income,
      expense: values.expense,
    });
  }

  return {
    monthKey: targetMonthKey,
    monthLabel: formatMonthLabel(targetMonthKey),
    income,
    expense,
    net: income - expense,
    count: rows.length,
    avgDailyExpense: Math.round(expense / elapsedDays),
    expenseByCategory: buildBreakdown(expenseRows, (r) => r.category),
    incomeByCategory: buildBreakdown(incomeRows, (r) => r.category),
    paymentMethodBreakdown: buildBreakdown(expenseRows, (r) => r.paymentMethod),
    dailySeries,
  };
}

export function recordTransaction(userPhone: string, input: ValidatedTransactionInput) {
  const saved = createTransaction({
    userPhone,
    type: input.type,
    amount: input.amount,
    category: input.category,
    paymentMethod: input.paymentMethod,
    description: input.description,
    transactionDate: input.transactionDate,
  });

  const todayRecap = getDailyRecap(userPhone);
  const monthRecap = getMonthlyRecap(userPhone);

  return {
    transaction: saved,
    todayRecap,
    monthRecap,
  };
}

export function formatTransactionConfirmation(
  tx: TransactionRecord,
  todayRecap: DailyRecap,
  monthRecap: MonthlyRecap,
  items?: string[]
): string {
  const typeLabel = tx.type === 'INCOME' ? 'Pemasukan (+)' : 'Pengeluaran (-)';
  const lines = [
    `*Transaksi Tercatat (#${tx.id})*`,
    ``,
    `Tipe: ${typeLabel}`,
    `Nominal: *${formatRupiah(tx.amount)}*`,
    `Kategori: ${tx.category}`,
    `Metode: ${tx.paymentMethod}`,
    `Catatan: ${tx.description}`,
    `Tanggal: ${formatIndonesianDate(tx.transactionDate)}`,
  ];

  if (items && items.length > 0) {
    lines.push(`Item Struk: ${items.slice(0, 6).join(', ')}`);
  }

  lines.push(
    ``,
    `Ringkasan Hari Ini:`,
    `• Pengeluaran hari ini: ${formatRupiah(todayRecap.expense)}`,
    `• Saldo bersih bulan ini: ${formatRupiah(monthRecap.net)}`,
    ``,
    `_Salah catat? Ketik /hapus ${tx.id}_`
  );

  return lines.join('\n');
}

export function formatDailyRecapMessage(recap: DailyRecap): string {
  const dateLabel = formatIndonesianDate(`${recap.dateKey}T12:00:00+07:00`);
  if (recap.count === 0) {
    return [
      `*Rekap Harian — ${dateLabel}*`,
      ``,
      `Belum ada transaksi yang tercatat hari ini.`,
      `Kirim pesan seperti _"makan siang 25rb cash"_ atau foto struk untuk mulai mencatat.`,
    ].join('\n');
  }

  const lines = [
    `*Rekap Harian — ${dateLabel}*`,
    ``,
    `Pemasukan: *${formatRupiah(recap.income)}*`,
    `Pengeluaran: *${formatRupiah(recap.expense)}*`,
    `Selisih Bersih: *${formatRupiah(recap.net)}*`,
    `Jumlah Transaksi: ${recap.count}`,
  ];

  if (recap.expenseByCategory.length > 0) {
    lines.push(``, `*Pengeluaran per Kategori:*`);
    for (const item of recap.expenseByCategory) {
      lines.push(`• ${item.category}: ${formatRupiah(item.total)} (${item.percentage}%)`);
    }
  }

  lines.push(``, `_Ketik /riwayat untuk lihat daftar ID atau /bulan untuk rekap bulanan._`);
  return lines.join('\n');
}

export function formatMonthlyRecapMessage(recap: MonthlyRecap): string {
  if (recap.count === 0) {
    return [
      `*Rekap Bulanan — ${recap.monthLabel}*`,
      ``,
      `Belum ada transaksi yang tercatat di bulan ini.`,
    ].join('\n');
  }

  const lines = [
    `*Rekap Bulanan — ${recap.monthLabel}*`,
    ``,
    `Total Pemasukan: *${formatRupiah(recap.income)}*`,
    `Total Pengeluaran: *${formatRupiah(recap.expense)}*`,
    `Saldo Bersih: *${formatRupiah(recap.net)}*`,
    `Rata-rata Pengeluaran/Hari: ${formatRupiah(recap.avgDailyExpense)}`,
    `Total Transaksi: ${recap.count}`,
  ];

  if (recap.expenseByCategory.length > 0) {
    lines.push(``, `*Rincian Pengeluaran per Kategori:*`);
    for (const item of recap.expenseByCategory) {
      lines.push(
        `• ${item.category}: ${formatRupiah(item.total)} (${item.percentage}% · ${item.count}x)`
      );
    }
  }

  if (recap.incomeByCategory.length > 0) {
    lines.push(``, `*Rincian Pemasukan:*`);
    for (const item of recap.incomeByCategory) {
      lines.push(`• ${item.category}: ${formatRupiah(item.total)} (${item.count}x)`);
    }
  }

  lines.push(``, `_Ketik /export untuk unduh file Excel atau /export csv untuk file CSV._`);
  return lines.join('\n');
}
