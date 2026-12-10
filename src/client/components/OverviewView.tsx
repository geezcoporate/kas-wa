import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  MessageSquareText,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatCompactRupiah,
  formatDateShort,
  formatPhoneLabel,
  formatRupiahClient,
} from '../api.ts';
import type { OverviewResponse } from '../types.ts';

interface OverviewViewProps {
  data: OverviewResponse | null;
  loading: boolean;
  error: string | null;
  selectedMonth: string;
  onMonthChange: (month: string) => void;
  onNavigate: (tab: 'simulator' | 'transactions' | 'whatsapp') => void;
  canConnectWhatsApp: boolean;
}

export function OverviewView({
  data,
  loading,
  error,
  selectedMonth,
  onMonthChange,
  onNavigate,
  canConnectWhatsApp,
}: OverviewViewProps) {
  if (error) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6">
        <h2 className="text-base font-semibold text-slate-900">Gagal Memuat Ringkasan</h2>
        <p className="mt-1 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-xl p-5 h-28 animate-pulse">
              <div className="h-3.5 w-24 bg-slate-200 rounded" />
              <div className="h-7 w-36 bg-slate-200 rounded mt-4" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 h-80 animate-pulse" />
          <div className="bg-white border border-slate-200 rounded-xl p-6 h-80 animate-pulse" />
        </div>
      </div>
    );
  }

  const monthly = data?.monthlyRecap;
  const daily = data?.dailyRecap;
  const recent = data?.recentTransactions ?? [];
  const hasAnyTransactions = (monthly?.count ?? 0) > 0;

  return (
    <div className="space-y-6">
      {/* Page Title & Month Filter Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Ringkasan Arus Kas
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {monthly?.monthLabel ?? selectedMonth}
            <span aria-hidden="true" className="mx-2">·</span>
            {formatPhoneLabel(data?.userPhone ?? 'ALL')}
            <span aria-hidden="true" className="mx-2">·</span>
            <span className="font-mono tabular-nums">{monthly?.count ?? 0}</span> transaksi
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="text-xs font-medium text-slate-500 whitespace-nowrap" htmlFor="overview-month">
            Periode
          </label>
          <input
            id="overview-month"
            type="month"
            value={selectedMonth}
            onChange={(e) => onMonthChange(e.target.value)}
            className="h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E]"
          />
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Pemasukan</span>
            <ArrowUpRight className="w-4 h-4 text-[#16A34A]" aria-hidden="true" />
          </div>
          <p className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 tracking-tight">
            {formatRupiahClient(monthly?.income ?? 0)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Hari ini{' '}
            <span className="font-mono tabular-nums text-[#16A34A] font-medium">
              +{formatRupiahClient(daily?.income ?? 0)}
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Pengeluaran</span>
            <ArrowDownRight className="w-4 h-4 text-[#DC2626]" aria-hidden="true" />
          </div>
          <p className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 tracking-tight">
            {formatRupiahClient(monthly?.expense ?? 0)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Hari ini{' '}
            <span className="font-mono tabular-nums text-[#DC2626] font-medium">
              -{formatRupiahClient(daily?.expense ?? 0)}
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Saldo Bersih Bulan Ini</span>
            <Wallet className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
          </div>
          <p
            className={`mt-3 text-2xl font-semibold font-mono tabular-nums tracking-tight ${
              (monthly?.net ?? 0) < 0 ? 'text-[#DC2626]' : 'text-slate-900'
            }`}
          >
            {formatRupiahClient(monthly?.net ?? 0)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Selisih hari ini{' '}
            <span className="font-mono tabular-nums text-slate-700 font-medium">
              {formatRupiahClient(daily?.net ?? 0)}
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Rata-rata Pengeluaran / Hari</span>
          </div>
          <p className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 tracking-tight">
            {formatRupiahClient(monthly?.avgDailyExpense ?? 0)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Transaksi hari ini{' '}
            <span className="font-mono tabular-nums text-slate-700 font-medium">
              {daily?.count ?? 0} entri
            </span>
          </p>
        </div>
      </div>

      {/* Empty State Banner when no transactions yet */}
      {!hasAnyTransactions ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-[#0F766E]">
            <MessageSquareText className="w-6 h-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-900">
            Belum ada transaksi pada periode {monthly?.monthLabel}
          </h2>
          <p className="mt-2 text-sm text-slate-500 max-w-lg mx-auto leading-relaxed">
            Coba catat transaksi pertama lewat Simulator Chat WhatsApp menggunakan bahasa sehari-hari seperti{' '}
            <span className="font-mono text-slate-800">&ldquo;makan siang warteg 25rb cash&rdquo;</span> atau unggah foto struk belanja untuk uji OCR Gemini.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('simulator')}
              className="px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors whitespace-nowrap"
            >
              Buka Simulator Chat WA
            </button>
            {canConnectWhatsApp && (
              <button
                type="button"
                onClick={() => onNavigate('whatsapp')}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Scan &amp; Hubungkan WhatsApp
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Daily Trend Bar Chart */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Tren Arus Kas Harian
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Perbandingan pemasukan dan pengeluaran harian ({monthly?.monthLabel})
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0F766E]" />
                  Pemasukan
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#E11D48]" />
                  Pengeluaran
                </span>
              </div>
            </div>

            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={monthly?.dailySeries ?? []}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tickFormatter={(v: number) => formatCompactRupiah(v)}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={52}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatRupiahClient(Number(value ?? 0)),
                      name === 'income' ? 'Pemasukan' : 'Pengeluaran',
                    ]}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                      boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                    }}
                  />
                  <Bar dataKey="income" name="income" fill="#0F766E" radius={[3, 3, 0, 0]} maxBarSize={18} />
                  <Bar dataKey="expense" name="expense" fill="#E11D48" radius={[3, 3, 0, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Category Expense Breakdown */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
            <h2 className="text-base font-semibold text-slate-900">
              Pengeluaran per Kategori
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Distribusi pengeluaran bulan berjalan
            </p>

            {monthly && monthly.expenseByCategory.length > 0 ? (
              <div className="mt-5 space-y-4 flex-1">
                {monthly.expenseByCategory.slice(0, 7).map((cat) => (
                  <div key={cat.category}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-slate-800 truncate">
                        {cat.category}
                      </span>
                      <span className="font-mono tabular-nums text-slate-900 font-medium shrink-0">
                        {formatRupiahClient(cat.total)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-3">
                      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0F766E] rounded-full"
                          style={{ width: `${Math.min(100, Math.max(2, cat.percentage))}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-500 w-11 text-right shrink-0">
                        {cat.percentage}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-slate-500 py-10">
                Belum ada pengeluaran pada bulan ini.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recent Transactions Preview */}
      {recent.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Transaksi Terbaru
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                6 catatan terakhir yang masuk dari WhatsApp maupun Simulator
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('transactions')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0F766E] hover:text-[#115E59] whitespace-nowrap shrink-0"
            >
              Lihat Buku Transaksi
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-6 w-16">ID</th>
                  <th className="py-2.5 px-4">Tanggal</th>
                  <th className="py-2.5 px-4">Deskripsi</th>
                  <th className="py-2.5 px-4">Kategori &amp; Metode</th>
                  <th className="py-2.5 px-6 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {recent.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-6 font-mono tabular-nums text-xs text-slate-500">
                      #{tx.id}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatDateShort(tx.transactionDate)}
                    </td>
                    <td className="py-3 px-4 text-slate-900 font-medium">
                      {tx.description}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                      <span>{tx.category}</span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span>{tx.paymentMethod}</span>
                    </td>
                    <td
                      className={`py-3 px-6 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                        tx.type === 'INCOME' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                      }`}
                    >
                      {tx.type === 'INCOME' ? '+' : '-'}
                      {formatRupiahClient(tx.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
