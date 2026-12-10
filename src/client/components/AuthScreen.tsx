import { CheckCircle2, KeyRound, Mail, ShieldAlert, UserPlus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { api, ApiError } from '../api.ts';
import type { AuthStatusResponse, AuthUser } from '../types.ts';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser, token: string) => void;
}

type AuthTab = 'login' | 'register' | 'verify' | 'bootstrap';

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);

  // Login form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [needsVerificationEmail, setNeedsVerificationEmail] = useState<string | null>(null);

  // Register form
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // Email verification form
  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [resendEmail, setResendEmail] = useState('');

  // First-run Superadmin bootstrap form
  const [adminName, setAdminName] = useState('Superadmin KasWA');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((status) => {
        setAuthStatus(status);
      })
      .catch(() => {
        // ignore transient boot error
      });

    // Automatically verify if opened from SMTP confirmation link (?verifyToken=...)
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('verifyToken');
    if (tokenFromUrl) {
      setTab('verify');
      setVerifyTokenInput(tokenFromUrl);
      window.history.replaceState({}, document.title, window.location.pathname);

      setBusy(true);
      api
        .verifyEmail(tokenFromUrl)
        .then((res) => {
          setNotice(res.message);
          setLoginEmail(res.user.email);
          setTab('login');
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Gagal memverifikasi email.');
        })
        .finally(() => setBusy(false));
    }
  }, []);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setNeedsVerificationEmail(null);
    try {
      const res = await api.login(loginEmail, loginPassword);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        setNeedsVerificationEmail(loginEmail.trim());
      }
      setError(err instanceof Error ? err.message : 'Gagal login.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.register({
        name: regName,
        email: regEmail,
        whatsappPhone: regPhone,
        password: regPassword,
      });
      setNotice(res.message);
      setResendEmail(regEmail.trim());
      setRegPassword('');
      setTab('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mendaftar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyManual(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.verifyEmail(verifyTokenInput);
      setNotice(res.message);
      setLoginEmail(res.user.email);
      setVerifyTokenInput('');
      setTab('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token verifikasi tidak valid.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResend(targetEmail: string) {
    if (!targetEmail.trim()) {
      setError('Masukkan alamat email terlebih dahulu.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.resendVerification(targetEmail.trim());
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim ulang email.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBootstrapSuperadmin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.bootstrapSuperadmin({
        name: adminName,
        email: adminEmail,
        password: adminPassword,
      });
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat Superadmin.');
    } finally {
      setBusy(false);
    }
  }

  const showBootstrapOption = Boolean(
    authStatus && !authStatus.hasSuperadmin && !authStatus.envSuperadminConfigured
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-center px-4 py-10">
      <div className="w-full max-w-md mx-auto space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">KasWA</h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Masuk atau daftarkan akun Anda untuk mengakses pencatatan keuangan WhatsApp.
          </p>
        </div>

        {showBootstrapOption && tab !== 'bootstrap' && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
              <span>Belum ada akun Superadmin terdaftar di server ini.</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setTab('bootstrap');
              }}
              className="px-3 py-1.5 font-medium text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              Setup Superadmin
            </button>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          {/* Segmented Auth Mode Switcher */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'login', label: 'Masuk' },
                { id: 'register', label: 'Daftar' },
                { id: 'verify', label: 'Verifikasi' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setError(null);
                }}
                className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {notice && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-3 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-3.5 py-3 text-xs text-red-800 space-y-2">
              <p>{error}</p>
              {needsVerificationEmail && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleResend(needsVerificationEmail)}
                  className="font-medium underline text-red-900 hover:text-red-700"
                >
                  Kirim ulang email konfirmasi ke {needsVerificationEmail}
                </button>
              )}
            </div>
          )}

          {/* TAB: LOGIN */}
          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Masukkan password"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                {busy ? 'Memeriksa...' : 'Masuk ke KasWA'}
              </button>
            </form>
          )}

          {/* TAB: REGISTER */}
          {tab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              {authStatus && !authStatus.smtpConfigured && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 text-xs text-amber-900">
                  SMTP email belum dikonfigurasi di file <span className="font-mono">.env</span> server. Lengkapi <span className="font-mono">SMTP_HOST</span>, <span className="font-mono">SMTP_USER</span>, dan <span className="font-mono">SMTP_PASS</span> agar email konfirmasi dapat terkirim.
                </div>
              )}

              <div>
                <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama Lengkap
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Nama lengkap Anda"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email Aktif (untuk konfirmasi)
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nomor WhatsApp (format 628xxx)
                </label>
                <input
                  id="reg-phone"
                  type="text"
                  required
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  placeholder="6281234567890"
                  className="w-full h-10 px-3.5 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label htmlFor="reg-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Password (minimal 6 karakter)
                </label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={6}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="Buat password akun"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Setelah konfirmasi email via SMTP, akun Anda perlu disetujui oleh Superadmin terlebih dahulu sebelum dapat login dan scan WhatsApp.
              </p>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors disabled:opacity-50"
              >
                <UserPlus className="w-4 h-4" />
                {busy ? 'Mengirim Email Konfirmasi...' : 'Daftar & Kirim Konfirmasi Email'}
              </button>
            </form>
          )}

          {/* TAB: VERIFY EMAIL */}
          {tab === 'verify' && (
            <div className="space-y-5">
              <form onSubmit={handleVerifyManual} className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Klik tautan konfirmasi yang dikirim ke email Anda, atau tempel kode verifikasi dari email di bawah ini.
                </p>
                <div>
                  <label htmlFor="verify-token" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Kode Verifikasi Email
                  </label>
                  <input
                    id="verify-token"
                    type="text"
                    required
                    value={verifyTokenInput}
                    onChange={(e) => setVerifyTokenInput(e.target.value)}
                    placeholder="Tempel token verifikasi dari email..."
                    className="w-full h-10 px-3 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] disabled:opacity-50"
                >
                  <Mail className="w-4 h-4" />
                  {busy ? 'Memverifikasi...' : 'Konfirmasi Email'}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <p className="text-xs font-medium text-slate-700">Belum menerima email?</p>
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={resendEmail}
                    onChange={(e) => setResendEmail(e.target.value)}
                    placeholder="Email terdaftar"
                    className="flex-1 h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0F766E]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResend(resendEmail)}
                    className="px-3 h-9 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap disabled:opacity-50"
                  >
                    Kirim Ulang
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: ONE-TIME FIRST SUPERADMIN CLAIM */}
          {tab === 'bootstrap' && showBootstrapOption && (
            <form onSubmit={handleBootstrapSuperadmin} className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Klaim Akun Superadmin Pertama
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Formulir satu kali ini otomatis terkunci setelah akun Superadmin pertama dibuat.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nama Superadmin
                </label>
                <input
                  type="text"
                  required
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email Superadmin
                </label>
                <input
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="superadmin@domainanda.com"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Password Superadmin (minimal 6 karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Password kuat untuk Superadmin"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTab('login')}
                  className="px-4 h-10 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Kembali
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 h-10 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] disabled:opacity-50"
                >
                  {busy ? 'Menyimpan...' : 'Buat Akun Superadmin'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
