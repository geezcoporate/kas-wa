import { CheckCircle2, Plus, Shield, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api, formatDateShort, formatPhoneLabel } from '../api.ts';
import type { AdminUserRow, UserRole } from '../types.ts';

interface AdminUsersViewProps {
  currentUserId: number;
  onUsersChanged: () => void;
}

export function AdminUsersView({ currentUserId, onUsersChanged }: AdminUsersViewProps) {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<UserRole>('USER');
  const [saving, setSaving] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminUsers();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.createAdminUser({
        name,
        email,
        password,
        role,
        whatsappPhone: phone,
        emailVerified: true,
      });
      setName('');
      setEmail('');
      setPassword('');
      setPhone('');
      setRole('USER');
      setShowAddForm(false);
      setNotice('Akun baru berhasil ditambahkan dan langsung terverifikasi.');
      await loadUsers();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah pengguna.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleVerify(user: AdminUserRow) {
    setError(null);
    try {
      await api.updateAdminUser(user.id, { emailVerified: !user.emailVerified });
      setNotice(
        !user.emailVerified
          ? `Email ${user.email} diverifikasi secara manual.`
          : `Status verifikasi ${user.email} dinonaktifkan.`
      );
      await loadUsers();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui verifikasi.');
    }
  }

  async function handleToggleRole(user: AdminUserRow) {
    if (user.id === currentUserId) return;
    setError(null);
    const nextRole: UserRole = user.role === 'SUPERADMIN' ? 'USER' : 'SUPERADMIN';
    try {
      await api.updateAdminUser(user.id, { role: nextRole });
      setNotice(`Role ${user.name} diubah menjadi ${nextRole}.`);
      await loadUsers();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah role.');
    }
  }

  async function handleDelete(id: number) {
    setError(null);
    try {
      await api.deleteAdminUser(id);
      setConfirmDeleteId(null);
      setNotice('Akun pengguna berhasil dihapus.');
      await loadUsers();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus pengguna.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Manajemen Pengguna
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Kelola akun terdaftar, status verifikasi email, nomor WhatsApp tertaut, dan role Superadmin.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          Tambah Pengguna
        </button>
      </div>

      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-900 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleCreateUser}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Tambah Akun Baru</h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nama</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nama lengkap"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@domain.com"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 6 karakter"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                No. WhatsApp
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="628xxxx"
                className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="USER">USER</option>
                <option value="SUPERADMIN">SUPERADMIN</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2">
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
              {saving ? 'Menyimpan...' : 'Simpan Akun'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-5">Nama &amp; Email</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">WhatsApp</th>
                <th className="py-3 px-4">Status Email</th>
                <th className="py-3 px-4 text-right">Transaksi</th>
                <th className="py-3 px-5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                [1, 2, 3].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-3.5 px-5"><div className="h-4 w-44 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-20 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-32 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-10 bg-slate-200 rounded ml-auto" /></td>
                    <td className="py-3.5 px-5"><div className="h-4 w-24 bg-slate-200 rounded ml-auto" /></td>
                  </tr>
                ))
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-5">
                      <p className="font-medium text-slate-900">{u.name}</p>
                      <p className="text-xs text-slate-500 font-mono">
                        {u.email}
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        {formatDateShort(u.createdAt)}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                      <span
                        className={
                          u.role === 'SUPERADMIN' ? 'text-[#0F766E]' : 'text-slate-600'
                        }
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                      {formatPhoneLabel(u.whatsappPhone)}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={
                          u.emailVerified ? 'text-[#16A34A] font-medium' : 'text-[#D97706] font-medium'
                        }
                      >
                        {u.emailVerified ? 'Terverifikasi' : 'Menunggu Konfirmasi'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                      {u.transactionCount}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {!u.emailVerified && (
                          <button
                            type="button"
                            onClick={() => void handleToggleVerify(u)}
                            title="Verifikasi email secara manual"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#0F766E] bg-slate-100 rounded hover:bg-slate-200"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Verifikasi
                          </button>
                        )}
                        {u.id !== currentUserId && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleRole(u)}
                              title="Ganti Role USER / SUPERADMIN"
                              className="p-1.5 text-slate-400 hover:text-[#0F766E]"
                            >
                              <Shield className="w-4 h-4" />
                            </button>
                            {confirmDeleteId === u.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(u.id)}
                                  className="px-2 py-1 text-xs font-medium text-white bg-[#DC2626] rounded"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 text-xs text-slate-600 bg-slate-100 rounded"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(u.id)}
                                title="Hapus pengguna"
                                className="p-1.5 text-slate-400 hover:text-[#DC2626]"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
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
