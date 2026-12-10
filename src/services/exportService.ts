import ExcelJS from 'exceljs';
import { listTransactions } from '../db/repository.ts';
import {
  formatIndonesianDate,
  formatMonthLabel,
  getMonthBoundsIso,
  getMonthKeyInTimezone,
} from '../utils/format.ts';
import { getMonthlyRecap } from './financeService.ts';

export interface ExportResult {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  format: 'csv' | 'xlsx';
  rowCount: number;
  monthKey: string;
}

/**
 * Escapes CSV cell values and prevents spreadsheet formula injection.
 */
function escapeCsvCell(raw: string | number): string {
  let str = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateMonthlyCsv(userPhone: string, monthKey?: string): ExportResult {
  const targetMonth = monthKey || getMonthKeyInTimezone(new Date());
  const { start, end } = getMonthBoundsIso(targetMonth);
  const rows = listTransactions({
    userPhone,
    startDate: start,
    endDate: end,
  });

  const headers = [
    'ID',
    'Tanggal',
    'Tipe',
    'Nominal (IDR)',
    'Kategori',
    'Metode Pembayaran',
    'Deskripsi',
    'Nomor Pengguna',
    'Dicatat Pada',
  ];

  const csvLines = [headers.map(escapeCsvCell).join(',')];

  for (const row of rows) {
    csvLines.push(
      [
        row.id,
        formatIndonesianDate(row.transactionDate),
        row.type === 'INCOME' ? 'Pemasukan' : 'Pengeluaran',
        row.amount,
        row.category,
        row.paymentMethod,
        row.description,
        row.userPhone,
        row.createdAt,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // UTF-8 BOM ensures Excel opens Indonesian characters cleanly
  const content = `\uFEFF${csvLines.join('\r\n')}`;
  const safeUser = userPhone === 'ALL' ? 'semua-akun' : userPhone;

  return {
    buffer: Buffer.from(content, 'utf-8'),
    fileName: `KasWA_Laporan_${targetMonth}_${safeUser}.csv`,
    mimeType: 'text/csv; charset=utf-8',
    format: 'csv',
    rowCount: rows.length,
    monthKey: targetMonth,
  };
}

export async function generateMonthlyXlsx(
  userPhone: string,
  monthKey?: string
): Promise<ExportResult> {
  const targetMonth = monthKey || getMonthKeyInTimezone(new Date());
  const { start, end } = getMonthBoundsIso(targetMonth);
  const rows = listTransactions({
    userPhone,
    startDate: start,
    endDate: end,
  });
  const recap = getMonthlyRecap(userPhone, targetMonth);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'KasWA Finance Bot';
  workbook.created = new Date();

  // Sheet 1: Ringkasan Bulanan
  const summarySheet = workbook.addWorksheet('Ringkasan');
  summarySheet.columns = [
    { header: 'Metrik', key: 'metric', width: 28 },
    { header: 'Nilai', key: 'value', width: 24 },
  ];

  summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summarySheet.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F766E' },
  };

  summarySheet.addRow({ metric: 'Periode Laporan', value: formatMonthLabel(targetMonth) });
  summarySheet.addRow({
    metric: 'Akun WhatsApp',
    value: userPhone === 'ALL' ? 'Semua Akun' : userPhone,
  });
  summarySheet.addRow({ metric: 'Total Pemasukan', value: recap.income });
  summarySheet.addRow({ metric: 'Total Pengeluaran', value: recap.expense });
  summarySheet.addRow({ metric: 'Saldo Bersih', value: recap.net });
  summarySheet.addRow({ metric: 'Jumlah Transaksi', value: recap.count });

  for (const rowIdx of [4, 5, 6]) {
    summarySheet.getCell(`B${rowIdx}`).numFmt = '"Rp "#,##0';
  }

  summarySheet.addRow({});
  const catHeaderRow = summarySheet.addRow({
    metric: 'Pengeluaran per Kategori',
    value: 'Total (IDR)',
  });
  catHeaderRow.font = { bold: true };
  for (const cat of recap.expenseByCategory) {
    const r = summarySheet.addRow({ metric: `${cat.category} (${cat.percentage}%)`, value: cat.total });
    r.getCell('value').numFmt = '"Rp "#,##0';
  }

  // Sheet 2: Daftar Transaksi
  const txSheet = workbook.addWorksheet('Transaksi');
  txSheet.columns = [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Tanggal', key: 'date', width: 16 },
    { header: 'Tipe', key: 'type', width: 14 },
    { header: 'Nominal', key: 'amount', width: 18 },
    { header: 'Kategori', key: 'category', width: 16 },
    { header: 'Metode', key: 'paymentMethod', width: 16 },
    { header: 'Deskripsi', key: 'description', width: 38 },
    { header: 'Nomor WA', key: 'userPhone', width: 18 },
  ];

  txSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  txSheet.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };

  for (const tx of rows) {
    const safeDesc = /^[=+\-@]/.test(tx.description) ? `'${tx.description}` : tx.description;
    const added = txSheet.addRow({
      id: tx.id,
      date: formatIndonesianDate(tx.transactionDate),
      type: tx.type === 'INCOME' ? 'Pemasukan' : 'Pengeluaran',
      amount: tx.amount,
      category: tx.category,
      paymentMethod: tx.paymentMethod,
      description: safeDesc,
      userPhone: tx.userPhone,
    });
    added.getCell('amount').numFmt = '"Rp "#,##0';
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  const safeUser = userPhone === 'ALL' ? 'semua-akun' : userPhone;

  return {
    buffer: Buffer.from(arrayBuffer),
    fileName: `KasWA_Laporan_${targetMonth}_${safeUser}.xlsx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    format: 'xlsx',
    rowCount: rows.length,
    monthKey: targetMonth,
  };
}
