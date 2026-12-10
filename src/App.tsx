import {
  BarChart3,
  Download,
  LogOut,
  Menu,
  MessageSquareText,
  ReceiptText,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  api,
  downloadAuthenticatedFile,
  formatPhoneLabel,
  getCurrentMonthKey,
  getExportDownloadUrl,
  setAuthToken,
} from './client/api.ts';
import { AdminUsersView } from './client/components/AdminUsersView.tsx';
import { AuthScreen } from './client/components/AuthScreen.tsx';
import { OverviewView } from './client/components/OverviewView.tsx';
import { SimulatorView } from './client/components/SimulatorView.tsx';
import { TransactionsView } from './client/components/TransactionsView.tsx';
import { WhatsAppSettingsView } from './client/components/WhatsAppSettingsView.tsx';
import type { AuthUser, OverviewResponse } from './client/types.ts';

type ActiveTab = 'overview' | 'simulator' | 'transactions' | 'whatsapp' | 'admin_users';

const USER_NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  breadcrumb: string;
  icon: typeof BarChart3;
}> = [
  { id: 'overview', label: 'Ringkasan', breadcrumb: 'Ringkasan Arus Kas', icon: BarChart3 },
  {
    id: 'simulator',
    label: 'Simulator WA',
    breadcrumb: 'Simulator Chat WhatsApp',
    icon: MessageSquareText,
  },
  { id: 'transactions', label: 'Buku Transaksi', breadcrumb: 'Buku Transaksi', icon: ReceiptText },
  {
    id: 'whatsapp',
    label: 'Koneksi WhatsApp',
    breadcrumb: 'Koneksi WhatsApp & Pengaturan',
    icon: Smartphone,
  },
];

const SUPERADMIN_NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  breadcrumb: string;
  icon: typeof ShieldCheck;
}> = [
  {
    id: 'admin_users',
    label: 'Verifikasi Akun',
    breadcrumb: 'Verifikasi & Aktivasi Pengguna',
    icon: ShieldCheck,
  },
];

export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthKey());

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [downloadingExport, setDownloadingExport] = useState(false);

  const isSuperadmin = authUser?.role === 'SUPERADMIN';

  const handleAuthenticated = useCallback((user: AuthUser, token: string) => {
    setAuthToken(token);
    setAuthUser(user);
    setOverview(null);
    setOverviewError(null);
    setActiveTab(user.role === 'SUPERADMIN' ? 'admin_users' : 'overview');
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore network errors when clearing session
    }
    setAuthToken(null);
    setAuthUser(null);
    setOverview(null);
    setOverviewError(null);
    setActiveTab('overview');
    setMobileMenuOpen(false);
  }, []);

  const refreshOverview = useCallback(async () => {
    // Superadmin has no access to users' cashflow data
    if (!authUser || authUser.role === 'SUPERADMIN') return;

    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const data = await api.getOverview(authUser.whatsappPhone, selectedMonth);
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthToken(null);
        setAuthUser(null);
        return;
      }
      setOverviewError(err instanceof Error ? err.message : 'Gagal menghubungi server KasWA.');
    } finally {
      setLoadingOverview(false);
    }
  }, [authUser, selectedMonth]);

  useEffect(() => {
    if (authUser && authUser.role === 'USER') {
      void refreshOverview();
    }
  }, [authUser, refreshOverview]);

  if (!authUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const visibleNavItems = isSuperadmin ? SUPERADMIN_NAV_ITEMS : USER_NAV_ITEMS;
  const currentNav = visibleNavItems.find((n) => n.id === activeTab) ?? visibleNavItems[0];

  const waState = overview?.whatsappStatus.status ?? 'disconnected';
  const waLabel =
    waState === 'connected'
      ? 'WA Terhubung'
      : waState === 'qr_ready'
        ? 'Scan QR'
        : waState === 'pairing_ready'
          ? 'Pairing Code'
          : 'Belum Scan WA';

  const userPhone = authUser.whatsappPhone;
  const exportUrl = getExportDownloadUrl({
    format: 'xlsx',
    userPhone,
    month: selectedMonth,
  });

  async function handleDownloadExcel() {
    setDownloadingExport(true);
    setOverviewError(null);
    try {
      await downloadAuthenticatedFile(exportUrl, `KasWA_Laporan_${selectedMonth}.xlsx`);
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : 'Gagal mengunduh laporan Excel.');
    } finally {
      setDownloadingExport(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center justify-between border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            KasWA
          </span>
          {isSuperadmin && (
            <span className="text-[11px] font-semibold text-[#0F766E]">Admin</span>
          )}
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Navigasi utama">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-100 text-[#0F766E]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Account Summary & Logout */}
        <div className="p-4 border-t border-slate-200 space-y-3">
          {isSuperadmin ? (
            <p className="text-xs text-slate-500 leading-relaxed">
              Mode Superadmin hanya mengelola verifikasi akun. Data arus kas pengguna bersifat privat.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="text-xs text-slate-500 space-y-0.5">
                <p className="font-medium text-slate-700">WhatsApp Tertaut</p>
                <p className="font-mono tabular-nums text-slate-600">
                  {formatPhoneLabel(userPhone)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('whatsapp')}
                className="w-full text-left text-xs text-slate-500 hover:text-slate-900 flex items-center justify-between pt-1"
              >
                <span>Status WhatsApp</span>
                <span
                  className={`font-medium ${
                    waState === 'connected' ? 'text-[#16A34A]' : 'text-[#D97706]'
                  }`}
                >
                  {waLabel}
                </span>
              </button>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{authUser.name}</p>
              <p className="text-[11px] text-slate-500 truncate">
                {isSuperadmin ? 'Superadmin' : authUser.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Keluar dari KasWA"
              aria-label="Keluar dari KasWA"
              className="p-2 text-slate-500 hover:text-[#DC2626] rounded-lg hover:bg-slate-50 shrink-0 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-white h-full border-r border-slate-200 flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-lg font-bold tracking-tight text-slate-900">KasWA</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900"
                aria-label="Tutup menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      isActive ? 'bg-slate-100 text-[#0F766E]' : 'text-slate-600'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">{authUser.name}</p>
                <p className="text-[11px] text-slate-500 truncate">{authUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg hover:text-[#DC2626]"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
              aria-label="Buka navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline">KasWA</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-900 truncate">
                {currentNav.breadcrumb}
              </span>
            </div>
          </div>

          {!isSuperadmin && (
            <button
              type="button"
              disabled={downloadingExport}
              onClick={() => void handleDownloadExcel()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingExport ? 'Mengunduh...' : 'Unduh Excel'}
            </button>
          )}
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1280px] w-full mx-auto">
          {isSuperadmin ? (
            <AdminUsersView currentUserId={authUser.id} />
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  data={overview}
                  loading={loadingOverview}
                  error={overviewError}
                  selectedMonth={selectedMonth}
                  onMonthChange={setSelectedMonth}
                  onNavigate={(tab) => setActiveTab(tab)}
                  canConnectWhatsApp
                />
              )}

              {activeTab === 'simulator' && (
                <SimulatorView
                  users={[userPhone || '6281234567890']}
                  activePhone={userPhone}
                  onActivePhoneChange={() => {}}
                  onDataMutated={() => void refreshOverview()}
                  geminiConfigured={overview?.geminiConfigured ?? true}
                  parserMode={overview?.parserMode ?? 'gemini'}
                  canSwitchParserMode
                  onParserModeChange={async (mode) => {
                    await api.updateSettings({ parserMode: mode });
                    await refreshOverview();
                  }}
                />
              )}

              {activeTab === 'transactions' && (
                <TransactionsView
                  selectedUser={userPhone}
                  selectedMonth={selectedMonth}
                  users={[userPhone || '6281234567890']}
                  onMonthChange={setSelectedMonth}
                  onDataMutated={() => void refreshOverview()}
                  isSuperadmin={false}
                />
              )}

              {activeTab === 'whatsapp' && (
                <WhatsAppSettingsView
                  userPhone={userPhone}
                  onStatusSynced={() => void refreshOverview()}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
