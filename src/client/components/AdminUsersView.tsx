import {
  CheckCircle2,
  MailCheck,
  Plus,
  RefreshCw,
  Shield,
  ShieldBan,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api, formatDateShort, formatPhoneLabel } from '../api.ts';
import type { AdminUserRow, UserRole, WhatsAppConnectionState } from '../types.ts';

interface AdminUsersViewProps {
  currentUserId: number;
}

type StatusFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'UNVERIFIED_EMAIL';

function formatWaStatusLabel(status: WhatsAppConnectionState | null): { text: string; color: string } {
  if (!status || status === 'disconnected') return { text: 'Belum Terhubung', color: 'text-slate-500' };
  if (status === 'connected') return { text: 'WA Terhubung', color: 'text-[#16A34A]' };
  if (status === 'qr_ready' || status === 'pairing_ready' || status === 'connecting') {
    return { text: 'Menunggu Scan', color: 'text-[#D97706]' };
  }
  return { text: 'Sesi Keluar', color: 'text-slate-500' };
}

export function AdminUsersView({ currentUserId }: AdminUsersViewProps) {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);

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
        adminApproved: true,
      });
      setName('');
      setEmail('');
      setPassword('');
      setPhone('');
      setRole('USER');
      setShowAddForm(false);
      setNotice('Akun baru berhasil dibuat dan langsung aktif untuk scan WhatsApp.');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah pengguna.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSetApproval(user: AdminUserRow, approved: boolean) {
    setBusyUserId(user.id);
    setError(null);
    setNotice(null);
    try {
      await api.updateAdminUser(user.id, { adminApproved: approved });
      setNotice(
        approved
          ? `Akun ${user.name} (${user.email}) disetujui. Pengguna kini dapat login dan mulai scan WhatsApp.`
          : `Akses akun ${user.name} (${user.email}) dinonaktifkan dan sesi WhatsApp-nya diputus.`
      );
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status akun.');
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleVerifyEmailManual(user: AdminUserRow) {
    setBusyUserId(user.id);
    setError(null);
    setNotice(null);
    try {
      await api.updateAdminUser(user.id, { emailVerified: true });
      setNotice(`Email ${user.email} dikonfirmasi secara manual.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memverifikasi email.');
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleToggleRole(user: AdminUserRow) {
    if (user.id === currentUserId) return;
    setBusyUserId(user.id);
    setError(null);
    const nextRole: UserRole = user.role === 'SUPERADMIN' ? 'USER' : 'SUPERADMIN';
    try {
      await api.updateAdminUser(user.id, { role: nextRole });
      setNotice(`Role ${user.name} diubah menjadi ${nextRole}.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah role.');
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleDelete(id: number) {
    setBusyUserId(id);
    setError(null);
    try {
      await api.deleteAdminUser(id);
      setConfirmDeleteId(null);
      setNotice('Akun pengguna beserta sesi WhatsApp-nya berhasil dihapus.');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus pengguna.');
    } finally {
      setBusyUserId(null);
    }
  }

  const standardUsers = users.filter((u) => u.role === 'USER');
  const pendingApprovalCount = standardUsers.filter((u) => !u.adminApproved).length;
  const activeUserCount = standardUsers.filter((u) => u.emailVerified && u.adminApproved).length;
  const unverifiedEmailCount = standardUsers.filter((u) => !u.emailVerified).length;

  const filteredUsers = users.filter((u) => {
    if (filter === 'PENDING') return u.role === 'USER' && !u.adminApproved;
    if (filter === 'APPROVED') return u.role === 'USER' && u.adminApproved && u.emailVerified;
    if (filter === 'UNVERIFIED_EMAIL') return !u.emailVerified;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Verifikasi &amp; Aktivasi Akun Pengguna
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Setujui atau nonaktifkan akun pengguna. Akun yang telah disetujui dapat login dan mulai scan WhatsApp sendiri. Data arus kas pengguna bersifat privat.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void loadUsers()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Pengguna
          </button>
        </div>
      </div>

      {/* 4-Column Account Verification Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Akun Pengguna</p>
          <p className="mt-2.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {standardUsers.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Menunggu Verifikasi Admin</p>
          <p
            className={`mt-2.5 text-2xl font-semibold font-mono tabular-nums ${
              pendingApprovalCount > 0 ? 'text-[#D97706]' : 'text-slate-900'
            }`}
          >
            {pendingApprovalCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Akun Aktif (Bisa Scan WA)</p>
          <p className="mt-2.5 text-2xl font-semibold font-mono tabular-nums text-[#16A34A]">
            {activeUserCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Belum Konfirmasi Email</p>
          <p className="mt-2.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {unverifiedEmailCount}
          </p>
        </div>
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
            <h2 className="text-sm font-semibold text-slate-900">Tambah Akun Baru (Langsung Aktif)</h2>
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

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit">
        {(
          [
            { id: 'ALL', label: `Semua (${users.length})` },
            { id: 'PENDING', label: `Menunggu Verifikasi (${pendingApprovalCount})` },
            { id: 'APPROVED', label: `Aktif (${activeUserCount})` },
            { id: 'UNVERIFIED_EMAIL', label: `Belum Konfirmasi Email (${unverifiedEmailCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-5">Nama &amp; Email</th>
                <th className="py-3 px-4">WhatsApp</th>
                <th className="py-3 px-4">Konfirmasi Email</th>
                <th className="py-3 px-4">Verifikasi Superadmin</th>
                <th className="py-3 px-4">Status WA</th>
                <th className="py-3 px-5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                [1, 2, 3].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-3.5 px-5"><div className="h-4 w-44 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-32 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-28 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 bg-slate-200 rounded" /></td>
                    <td className="py-3.5 px-5"><div className="h-4 w-28 bg-slate-200 rounded ml-auto" /></td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-6 text-center text-sm text-slate-500">
                    Tidak ada akun pada kategori ini.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const waMeta = formatWaStatusLabel(u.waStatus);
                  const isBusy = busyUserId === u.id;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-slate-900">{u.name}</p>
                          {u.role === 'SUPERADMIN' && (
                            <span className="text-[11px] font-semibold text-[#0F766E]">
                              SUPERADMIN
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 font-mono">
                          {u.email}
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          {formatDateShort(u.createdAt)}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                        {u.role === 'SUPERADMIN' ? '—' : formatPhoneLabel(u.whatsappPhone)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            u.emailVerified
                              ? 'text-[#16A34A] font-medium'
                              : 'text-[#D97706] font-medium'
                          }
                        >
                          {u.emailVerified ? 'Terkonfirmasi' : 'Belum Konfirmasi'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {u.role === 'SUPERADMIN' ? (
                          <span className="text-slate-500">Admin Sistem</span>
                        ) : u.adminApproved ? (
                          <span className="text-[#16A34A] font-semibold">
                            Disetujui (Aktif)
                          </span>
                        ) : (
                          <span className="text-[#D97706] font-semibold">
                            Menunggu Verifikasi
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {u.role === 'SUPERADMIN' ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span className={`font-medium ${waMeta.color}`}>{waMeta.text}</span>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {u.role === 'USER' && !u.emailVerified && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleVerifyEmailManual(u)}
                              title="Konfirmasi email secara manual"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-50"
                            >
                              <MailCheck className="w-3.5 h-3.5" />
                              Email OK
                            </button>
                          )}

                          {u.role === 'USER' && (
                            u.adminApproved ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSetApproval(u, false)}
                                title="Nonaktifkan akses & putuskan sesi WA pengguna"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-50"
                              >
                                <ShieldBan className="w-3.5 h-3.5" />
                                Nonaktifkan
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSetApproval(u, true)}
                                title="Setujui akun agar bisa login & scan WhatsApp"
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#115E59] disabled:opacity-50"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Setujui Akun
                              </button>
                            )
                          )}

                          {u.id !== currentUserId && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleRole(u)}
                                title="Ubah Role USER / SUPERADMIN"
                                className="p-1.5 text-slate-400 hover:text-[#0F766E] disabled:opacity-50"
                              >
                                <Shield className="w-4 h-4" />
                              </button>
                              {confirmDeleteId === u.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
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
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(u.id)}
                                  title="Hapus akun pengguna"
                                  className="p-1.5 text-slate-400 hover:text-[#DC2626] disabled:opacity-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 flex items-start gap-2.5 leading-relaxed">
        <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
        <span>
          Alur aktivasi akun: Pengguna mendaftar → konfirmasi email via tautan SMTP → Superadmin menekan tombol <strong>Setujui Akun</strong> di halaman ini → pengguna dapat login ke dashboard pribadinya dan memindai QR Code / Pairing Code WhatsApp miliknya sendiri.
        </span>
      </div>
    </div>
  );
}
