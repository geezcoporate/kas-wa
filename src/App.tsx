import {
  BarChart3,
  Download,
  Menu,
  MessageSquareText,
  ReceiptText,
  Smartphone,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  api,
  formatPhoneLabel,
  getCurrentMonthKey,
  getExportDownloadUrl,
} from './client/api.ts';
import { OverviewView } from './client/components/OverviewView.tsx';
import { SimulatorView } from './client/components/SimulatorView.tsx';
import { TransactionsView } from './client/components/TransactionsView.tsx';
import { WhatsAppSettingsView } from './client/components/WhatsAppSettingsView.tsx';
import type { OverviewResponse } from './client/types.ts';

type ActiveTab = 'overview' | 'simulator' | 'transactions' | 'whatsapp';

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  breadcrumb: string;
  icon: typeof BarChart3;
}> = [
  { id: 'overview', label: 'Ringkasan', breadcrumb: 'Ringkasan Arus Kas', icon: BarChart3 },
  { id: 'simulator', label: 'Simulator WA', breadcrumb: 'Simulator Chat WhatsApp', icon: MessageSquareText },
  { id: 'transactions', label: 'Buku Transaksi', breadcrumb: 'Buku Transaksi', icon: ReceiptText },
  { id: 'whatsapp', label: 'Koneksi & Pengaturan', breadcrumb: 'Koneksi WhatsApp & Pengaturan', icon: Smartphone },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedUser, setSelectedUser] = useState<string>('ALL');
  const [simulatorPhone, setSimulatorPhone] = useState<string>('6281234567890');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthKey());

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const refreshOverview = useCallback(async () => {
    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const data = await api.getOverview(selectedUser, selectedMonth);
      setOverview(data);
      if (data.users.length > 0 && !data.users.includes(simulatorPhone)) {
        setSimulatorPhone((prev) => (prev === '6281234567890' ? data.users[0] : prev));
      }
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : 'Gagal menghubungi server KasWA.');
    } finally {
      setLoadingOverview(false);
    }
  }, [selectedUser, selectedMonth, simulatorPhone]);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const waState = overview?.whatsappStatus.status ?? 'disconnected';
  const waLabel =
    waState === 'connected'
      ? 'WA Terhubung'
      : waState === 'qr_ready'
        ? 'Scan QR'
        : waState === 'pairing_ready'
          ? 'Pairing Code'
          : 'WA Terputus';

  const exportUrl = getExportDownloadUrl({
    format: 'xlsx',
    userPhone: selectedUser,
    month: selectedMonth,
  });

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            KasWA
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Navigasi utama">
          {NAV_ITEMS.map((item) => {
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

        {/* Bottom Account Scope & Connection Summary */}
        <div className="p-4 border-t border-slate-200 space-y-3">
          <div>
            <label
              htmlFor="sidebar-user-scope"
              className="block text-xs font-medium text-slate-500 mb-1.5"
            >
              Filter Akun Multi-User
            </label>
            <select
              id="sidebar-user-scope"
              value={selectedUser}
              onChange={(e) => {
                setSelectedUser(e.target.value);
                if (e.target.value !== 'ALL') {
                  setSimulatorPhone(e.target.value);
                }
              }}
              className="w-full h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#0F766E]"
            >
              <option value="ALL">Semua Akun</option>
              {(overview?.users ?? []).map((u) => (
                <option key={u} value={u}>
                  {formatPhoneLabel(u)}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('whatsapp')}
            className="w-full text-left text-xs text-slate-500 hover:text-slate-900 flex items-center justify-between pt-1"
          >
            <span>Status Gateway</span>
            <span
              className={`font-medium ${
                waState === 'connected' ? 'text-[#16A34A]' : 'text-slate-700'
              }`}
            >
              {waLabel}
            </span>
          </button>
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
              {NAV_ITEMS.map((item) => {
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
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 truncate">
                {currentNav.breadcrumb}
              </span>
            </div>
          </div>

          <a
            href={exportUrl}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh Excel
          </a>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1280px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              data={overview}
              loading={loadingOverview}
              error={overviewError}
              selectedMonth={selectedMonth}
              onMonthChange={setSelectedMonth}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'simulator' && (
            <SimulatorView
              users={overview?.users ?? ['6281234567890']}
              activePhone={simulatorPhone}
              onActivePhoneChange={setSimulatorPhone}
              onDataMutated={() => void refreshOverview()}
              geminiConfigured={overview?.geminiConfigured ?? true}
              parserMode={overview?.parserMode ?? 'gemini'}
              onParserModeChange={async (mode) => {
                await api.updateSettings({ parserMode: mode });
                await refreshOverview();
              }}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              selectedUser={selectedUser}
              selectedMonth={selectedMonth}
              users={overview?.users ?? ['6281234567890']}
              onMonthChange={setSelectedMonth}
              onDataMutated={() => void refreshOverview()}
            />
          )}

          {activeTab === 'whatsapp' && (
            <WhatsAppSettingsView onStatusSynced={() => void refreshOverview()} />
          )}
        </main>
      </div>
    </div>
  );
}
