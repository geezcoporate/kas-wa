import { Download, Plus, Search, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  api,
  downloadAuthenticatedFile,
  formatDateShort,
  formatPhoneLabel,
  formatRupiahClient,
  getExportDownloadUrl,
} from '../api.ts';
import type { TransactionItem, TransactionType } from '../types.ts';

interface TransactionsViewProps {
  selectedUser: string;
  selectedMonth: string;
  users: string[];
  onMonthChange: (month: string) => void;
  onDataMutated: () => void;
  isSuperadmin: boolean;
}

const CATEGORY_PRESETS = [
  'Makanan',
  'Minuman',
  'Transportasi',
  'Tagihan',
  'Belanja',
  'Hiburan',
  'Kesehatan',
  'Pendidikan',
  'Gaji',
  'Bonus',
  'Investasi',
  'Transfer',
  'Lainnya',
];

export function TransactionsView({
  selectedUser,
  selectedMonth,
  users,
  onMonthChange,
  onDataMutated,
  isSuperadmin,
}: TransactionsViewProps) {
  const [items, setItems] = useState<TransactionItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<'ALL' | TransactionType>('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Manual entry form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [formType, setFormType] = useState<TransactionType>('EXPENSE');
  const [formAmount, setFormAmount] = useState('');
  const [formCategory, setFormCategory] = useState('Makanan');
  const [formPayment, setFormPayment] = useState('Cash');
  const [formDescription, setFormDescription] = useState('');
  const [formPhone, setFormPhone] = useState(
    selectedUser !== 'ALL' ? selectedUser : users[0] || '6281234567890'
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (selectedUser !== 'ALL') {
      setFormPhone(selectedUser);
    }
  }, [selectedUser]);

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTransactions({
        userPhone: selectedUser,
        type: typeFilter,
        category: categoryFilter,
        search,
        month: selectedMonth,
      });
      setItems(res.items);
      setCategories(res.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat transaksi.');
    } finally {
      setLoading(false);
    }
  }, [selectedUser, typeFilter, categoryFilter, search, selectedMonth]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTransactions();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadTransactions]);

  async function handleDelete(id: number) {
    setDeletingId(id);
    setError(null);
    try {
      await api.deleteTransaction(id, selectedUser);
      setConfirmDeleteId(null);
      await loadTransactions();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus transaksi.');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCreateManual(e: FormEvent) {
    e.preventDefault();
    const numericAmount = Number.parseInt(formAmount.replace(/\D/g, ''), 10);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Masukkan nominal Rupiah yang valid.');
      return;
    }
    if (!formDescription.trim()) {
      setError('Deskripsi transaksi wajib diisi.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.createTransaction({
        userPhone: formPhone,
        type: formType,
        amount: numericAmount,
        category: formCategory,
        paymentMethod: formPayment,
        description: formDescription.trim(),
      });
      setFormAmount('');
      setFormDescription('');
      setShowAddForm(false);
      await loadTransactions();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan transaksi.');
    } finally {
      setSaving(false);
    }
  }

  const totalIncome = items
    .filter((i) => i.type === 'INCOME')
    .reduce((acc, i) => acc + i.amount, 0);
  const totalExpense = items
    .filter((i) => i.type === 'EXPENSE')
    .reduce((acc, i) => acc + i.amount, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Buku Transaksi
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            <span className="font-mono tabular-nums">{items.length}</span> entri ditampilkan
            <span aria-hidden="true" className="mx-2">·</span>
            Masuk <span className="font-mono tabular-nums text-[#16A34A]">{formatRupiahClient(totalIncome)}</span>
            <span aria-hidden="true" className="mx-2">·</span>
            Keluar <span className="font-mono tabular-nums text-[#DC2626]">{formatRupiahClient(totalExpense)}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              setError(null);
              try {
                await downloadAuthenticatedFile(
                  getExportDownloadUrl({
                    format: 'csv',
                    userPhone: selectedUser,
                    month: selectedMonth,
                  }),
                  `KasWA_Transaksi_${selectedMonth}.csv`
                );
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Gagal mengunduh CSV.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh CSV
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Catat Manual
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Collapsible Manual Transaction Entry */}
      {showAddForm && (
        <form
          onSubmit={handleCreateManual}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Catat Transaksi Baru</h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-slate-400 hover:text-slate-600"
              aria-label="Tutup form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tipe</label>
              <select
                value={formType}
                onChange={(e) => setFormType(e.target.value as TransactionType)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="EXPENSE">Pengeluaran</option>
                <option value="INCOME">Pemasukan</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Nominal (IDR)
              </label>
              <input
                type="number"
                min={1}
                required
                value={formAmount}
                onChange={(e) => setFormAmount(e.target.value)}
                placeholder="25000"
                className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Kategori</label>
              <select
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              >
                {CATEGORY_PRESETS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Metode</label>
              <input
                type="text"
                value={formPayment}
                onChange={(e) => setFormPayment(e.target.value)}
                placeholder="QRIS / Cash"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Deskripsi</label>
              <input
                type="text"
                required
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Makan siang warteg"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <span>Akun WA:</span>
              {isSuperadmin ? (
                <input
                  type="text"
                  value={formPhone}
                  onChange={(e) => setFormPhone(e.target.value)}
                  className="h-8 px-2.5 font-mono text-xs bg-slate-50 border border-slate-200 rounded-md w-40"
                />
              ) : (
                <span className="font-mono tabular-nums text-slate-800">
                  {formatPhoneLabel(selectedUser)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Transaksi'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Segmented Type Filter */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'ALL', label: 'Semua' },
                { id: 'EXPENSE', label: 'Pengeluaran' },
                { id: 'INCOME', label: 'Pemasukan' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  typeFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter kategori"
            className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="ALL">Semua Kategori</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => onMonthChange(e.target.value)}
            aria-label="Filter bulan"
            className="h-9 px-3 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-700"
          />
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari catatan, kategori, metode..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0F766E]"
          />
        </div>
      </div>

      {/* Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-5 w-16">ID</th>
                <th className="py-3 px-4">Tanggal</th>
                <th className="py-3 px-4">Deskripsi &amp; Akun</th>
                <th className="py-3 px-4">Kategori · Metode</th>
                <th className="py-3 px-4 text-right">Nominal</th>
                <th className="py-3 px-5 text-right w-32">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                [1, 2, 3, 4].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-3.5 px-5"><div className="h-3.5 w-8 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-3.5 w-24 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-3.5 w-48 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-3.5 w-28 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-3.5 w-24 bg-slate-200 rounded ml-auto" /></td>
                    <td className="py-3.5 px-5"><div className="h-3.5 w-12 bg-slate-200 rounded ml-auto" /></td>
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-6 text-center text-sm text-slate-500">
                    Tidak ada transaksi yang cocok dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                items.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-5 font-mono tabular-nums text-xs text-slate-500">
                      #{tx.id}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatDateShort(tx.transactionDate)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{tx.description}</p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        {formatPhoneLabel(tx.userPhone)}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      <span>{tx.category}</span>
                      <span aria-hidden="true" className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-500">{tx.paymentMethod}</span>
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                        tx.type === 'INCOME' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                      }`}
                    >
                      {tx.type === 'INCOME' ? '+' : '-'}
                      {formatRupiahClient(tx.amount)}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      {confirmDeleteId === tx.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === tx.id}
                            onClick={() => void handleDelete(tx.id)}
                            className="px-2 py-1 text-xs font-medium text-white bg-[#DC2626] rounded hover:bg-red-700 disabled:opacity-50"
                          >
                            Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-xs font-medium text-slate-600 bg-slate-100 rounded hover:bg-slate-200"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(tx.id)}
                          className="p-1.5 text-slate-400 hover:text-[#DC2626] transition-colors"
                          title={`Hapus transaksi #${tx.id}`}
                          aria-label={`Hapus transaksi #${tx.id}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
