import {
  Clock,
  KeyRound,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unplug,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api, formatPhoneLabel } from '../api.ts';
import type {
  RuntimeBotSettings,
  SchedulerStatus,
  WhatsAppStatusSnapshot,
} from '../types.ts';

interface WhatsAppSettingsViewProps {
  onStatusSynced: () => void;
}

const STATUS_LABELS: Record<WhatsAppStatusSnapshot['status'], { text: string; color: string }> = {
  connected: { text: 'Terhubung', color: 'text-[#16A34A]' },
  qr_ready: { text: 'Menunggu Scan QR', color: 'text-[#D97706]' },
  pairing_ready: { text: 'Menunggu Pairing Code', color: 'text-[#D97706]' },
  connecting: { text: 'Menyambungkan...', color: 'text-[#D97706]' },
  logged_out: { text: 'Sesi Keluar (Login Ulang)', color: 'text-[#DC2626]' },
  disconnected: { text: 'Terputus', color: 'text-slate-600' },
};

export function WhatsAppSettingsView({ onStatusSynced }: WhatsAppSettingsViewProps) {
  const [waStatus, setWaStatus] = useState<WhatsAppStatusSnapshot | null>(null);
  const [scheduler, setScheduler] = useState<SchedulerStatus | null>(null);
  const [settings, setSettings] = useState<RuntimeBotSettings | null>(null);

  const [authMethod, setAuthMethod] = useState<'qr' | 'pairing'>('qr');
  const [pairingPhone, setPairingPhone] = useState('');
  const [newWhitelistNumber, setNewWhitelistNumber] = useState('');
  const [cronInput, setCronInput] = useState('0 21 * * *');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const loadAll = useCallback(async () => {
    try {
      const [statusRes, settingsRes] = await Promise.all([
        api.getWhatsAppStatus(),
        api.getSettings(),
      ]);
      setWaStatus(statusRes.whatsapp);
      setScheduler(statusRes.scheduler);
      setSettings(settingsRes.settings);
      setCronInput(settingsRes.settings.dailyRecapCron);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat status WhatsApp.',
      });
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll status smoothly while connecting or waiting for QR / pairing code
  useEffect(() => {
    if (!waStatus) return;
    if (
      waStatus.status === 'connecting' ||
      waStatus.status === 'qr_ready' ||
      waStatus.status === 'pairing_ready'
    ) {
      const interval = setInterval(() => {
        api
          .getWhatsAppStatus()
          .then((res) => {
            setWaStatus(res.whatsapp);
            setScheduler(res.scheduler);
            if (res.whatsapp.status === 'connected') {
              onStatusSynced();
            }
          })
          .catch(() => {
            // silent poll retry
          });
      }, 2500);
      return () => clearInterval(interval);
    }
  }, [waStatus, onStatusSynced]);

  async function handleConnect() {
    setBusyAction('connect');
    setFeedback(null);
    try {
      const res = await api.connectWhatsApp({
        method: authMethod,
        phoneNumber: authMethod === 'pairing' ? pairingPhone : undefined,
      });
      setWaStatus(res.whatsapp);
      setFeedback({
        type: 'success',
        text:
          authMethod === 'qr'
            ? 'Sesi Baileys dimulai. Tunggu QR Code muncul untuk dipindai.'
            : 'Permintaan Pairing Code dikirim. Tunggu kode 8-digit muncul di layar.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memulai koneksi WhatsApp.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDisconnect() {
    setBusyAction('disconnect');
    setFeedback(null);
    try {
      const res = await api.disconnectWhatsApp();
      setWaStatus(res.whatsapp);
      onStatusSynced();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memutus koneksi.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleLogout() {
    setBusyAction('logout');
    setFeedback(null);
    try {
      const res = await api.logoutWhatsApp();
      setWaStatus(res.whatsapp);
      setFeedback({
        type: 'success',
        text: 'Sesi Baileys telah keluar dan folder auth_session dibersihkan.',
      });
      onStatusSynced();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal logout sesi WhatsApp.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAddWhitelist(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    const digits = newWhitelistNumber.replace(/\D/g, '');
    if (digits.length < 8) {
      setFeedback({
        type: 'error',
        text: 'Masukkan nomor WhatsApp valid (contoh: 6281234567890).',
      });
      return;
    }

    setBusyAction('whitelist');
    setFeedback(null);
    try {
      const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
      const nextList = Array.from(new Set([...settings.allowedNumbers, normalized]));
      const res = await api.updateSettings({ allowedNumbers: nextList });
      setSettings(res.settings);
      setNewWhitelistNumber('');
      setFeedback({ type: 'success', text: `Nomor ${formatPhoneLabel(normalized)} ditambahkan ke whitelist.` });
      onStatusSynced();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan whitelist.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemoveWhitelist(phone: string) {
    if (!settings) return;
    setBusyAction('whitelist');
    try {
      const nextList = settings.allowedNumbers.filter((n) => n !== phone);
      const res = await api.updateSettings({ allowedNumbers: nextList });
      setSettings(res.settings);
      onStatusSynced();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui whitelist.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleSetting(key: 'allowSelfChat' | 'dailyRecapEnabled', nextValue: boolean) {
    setBusyAction(key);
    setFeedback(null);
    try {
      const res = await api.updateSettings({ [key]: nextValue });
      setSettings(res.settings);
      setScheduler(res.scheduler);
      setFeedback({ type: 'success', text: 'Pengaturan bot berhasil diperbarui.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah pengaturan.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleParserModeChange(mode: 'local' | 'gemini') {
    setBusyAction('parserMode');
    setFeedback(null);
    try {
      const res = await api.updateSettings({ parserMode: mode });
      setSettings(res.settings);
      onStatusSynced();
      setFeedback({
        type: 'success',
        text:
          mode === 'local'
            ? 'Mode Parser Lokal (Tanpa LLM) diaktifkan untuk seluruh pesan teks.'
            : 'Mode Parser Gemini AI diaktifkan untuk pesan teks dan OCR struk.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah mode parser.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveCron(e: FormEvent) {
    e.preventDefault();
    setBusyAction('cron');
    setFeedback(null);
    try {
      const res = await api.updateSettings({ dailyRecapCron: cronInput });
      setSettings(res.settings);
      setScheduler(res.scheduler);
      setFeedback({
        type: 'success',
        text: `Jadwal cron rekap harian diperbarui (${res.scheduler.cronExpression} WIB).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui jadwal cron.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTriggerRecapNow() {
    setBusyAction('trigger');
    setFeedback(null);
    try {
      const res = await api.triggerDailyRecap();
      setScheduler(res.scheduler);
      const count = res.report?.recipients.length ?? 0;
      const waDelivered =
        res.report?.recipients.filter((r) => r.deliveredViaWhatsApp).length ?? 0;
      setFeedback({
        type: 'success',
        text: `Rekap harian dikirim ke ${count} akun (${waDelivered} terkirim via WhatsApp, seluruhnya tersimpan di Simulator Chat).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan rekap manual.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  const statusMeta = waStatus ? STATUS_LABELS[waStatus.status] : STATUS_LABELS.disconnected;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Koneksi WhatsApp &amp; Pengaturan Bot
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Kelola autentikasi Baileys (QR Code atau Pairing Code), daftar nomor whitelist, dan jadwal rekap otomatis 21:00 WIB.
        </p>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-sm border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Section 1: WhatsApp Baileys Pairing */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-[#0F766E]">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Gateway WhatsApp (@whiskeysockets/baileys)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Status:{' '}
                <span className={`font-semibold ${statusMeta.color}`}>{statusMeta.text}</span>
                {waStatus?.connectedPhone && (
                  <>
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    <span className="font-mono text-slate-700">
                      {formatPhoneLabel(waStatus.connectedPhone)}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Muat Ulang
            </button>
            {waStatus?.status === 'connected' || waStatus?.status === 'connecting' ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <Unplug className="w-3.5 h-3.5" />
                Putuskan
              </button>
            ) : null}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#DC2626] bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout Sesi
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Controls */}
          <div className="lg:col-span-7 space-y-4">
            <div>
              <span className="block text-xs font-medium text-slate-600 mb-2">
                Metode Login Perangkat Tertaut
              </span>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setAuthMethod('qr')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors ${
                    authMethod === 'qr'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  QR Code
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMethod('pairing')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors ${
                    authMethod === 'pairing'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Pairing Code
                </button>
              </div>
            </div>

            {authMethod === 'pairing' && (
              <div>
                <label
                  htmlFor="pairing-phone"
                  className="block text-xs font-medium text-slate-600 mb-1.5"
                >
                  Nomor WhatsApp untuk Pairing Code (format 628xxx)
                </label>
                <input
                  id="pairing-phone"
                  type="text"
                  value={pairingPhone}
                  onChange={(e) => setPairingPhone(e.target.value)}
                  placeholder="6281234567890"
                  className="w-full max-w-sm h-10 px-3.5 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>
            )}

            <div className="pt-1">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleConnect()}
                className="px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors disabled:opacity-50"
              >
                {busyAction === 'connect'
                  ? 'Memulai Sesi...'
                  : waStatus?.status === 'connected'
                    ? 'Sambungkan Ulang Sesi'
                    : authMethod === 'qr'
                      ? 'Tampilkan QR Code Login'
                      : 'Minta Pairing Code'}
              </button>
            </div>

            {waStatus?.lastError && (
              <p className="text-xs text-[#DC2626] leading-relaxed">
                Catatan koneksi: {waStatus.lastError}
              </p>
            )}

            <div className="pt-2 text-xs text-slate-500 space-y-1 leading-relaxed">
              <p>
                1. Buka WhatsApp di ponsel Anda → Setelan → Perangkat Tertaut → Tautkan Perangkat.
              </p>
              <p>
                2. Pindai QR Code di sebelah kanan atau pilih &ldquo;Tautkan dengan nomor telepon&rdquo; untuk memasukkan Pairing Code.
              </p>
              <p>
                3. Sesi disimpan otomatis di folder lokal <span className="font-mono text-slate-700">auth_session</span> dengan auto-reconnect aman (berhenti otomatis bila loggedOut).
              </p>
            </div>
          </div>

          {/* QR / Pairing Display Area */}
          <div className="lg:col-span-5 flex flex-col items-center justify-center min-h-[240px] bg-slate-50 border border-slate-200 rounded-xl p-6 text-center">
            {waStatus?.status === 'connected' ? (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-[#16A34A]">
                  WhatsApp Aktif &amp; Siap Menerima Pesan
                </p>
                <p className="text-sm font-mono text-slate-800">
                  {waStatus.connectedPhone ? formatPhoneLabel(waStatus.connectedPhone) : 'Perangkat Tertaut'}
                </p>
                {waStatus.connectedName && (
                  <p className="text-xs text-slate-500">{waStatus.connectedName}</p>
                )}
              </div>
            ) : waStatus?.qrDataUrl ? (
              <div className="space-y-3">
                <img
                  src={waStatus.qrDataUrl}
                  alt="QR Code login WhatsApp Baileys"
                  className="w-52 h-52 mx-auto rounded-lg border border-slate-200 bg-white p-2"
                />
                <p className="text-xs text-slate-600">
                  Pindai QR ini melalui menu Perangkat Tertaut di WhatsApp
                </p>
              </div>
            ) : waStatus?.pairingCode ? (
              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-500">
                  Masukkan Kode Pairing di WhatsApp
                </p>
                <p className="text-3xl font-mono font-bold tracking-[0.2em] text-slate-900 bg-white border border-slate-200 rounded-lg px-5 py-3">
                  {waStatus.pairingCode}
                </p>
                <p className="text-xs text-slate-500">
                  Kode berlaku singkat. Segera masukkan di ponsel Anda.
                </p>
              </div>
            ) : (
              <div className="space-y-2 text-slate-500">
                <QrCode className="w-10 h-10 mx-auto text-slate-400" />
                <p className="text-sm font-medium text-slate-700">
                  {waStatus?.status === 'connecting'
                    ? 'Menghubungkan ke server WhatsApp...'
                    : 'Belum ada sesi aktif'}
                </p>
                <p className="text-xs text-slate-500 max-w-xs">
                  Klik tombol di sebelah kiri untuk menghasilkan QR Code atau Pairing Code.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Section 2 & 3 Grid: Whitelist + Cron Scheduler */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Whitelist & Self-Chat */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-[#0F766E]">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Whitelist &amp; Akses Multi-User
              </h2>
              <p className="text-xs text-slate-500">
                Hanya nomor terdaftar yang diproses oleh bot WhatsApp.
              </p>
            </div>
          </div>

          <form onSubmit={handleAddWhitelist} className="flex gap-2">
            <input
              type="text"
              value={newWhitelistNumber}
              onChange={(e) => setNewWhitelistNumber(e.target.value)}
              placeholder="Tambah nomor (contoh: 6281234567890)"
              className="flex-1 h-10 px-3 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
            />
            <button
              type="submit"
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah
            </button>
          </form>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {settings && settings.allowedNumbers.length > 0 ? (
              settings.allowedNumbers.map((num) => (
                <div
                  key={num}
                  className="px-3.5 py-2.5 flex items-center justify-between text-sm"
                >
                  <span className="font-mono tabular-nums text-slate-800">
                    {formatPhoneLabel(num)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveWhitelist(num)}
                    className="p-1 text-slate-400 hover:text-[#DC2626]"
                    aria-label={`Hapus ${num}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            ) : (
              <div className="px-3.5 py-4 text-xs text-slate-500">
                Daftar whitelist kosong — semua nomor chat pribadi saat ini diizinkan. Tambahkan nomor Anda untuk membatasi akses.
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900">Izinkan Self-Chat</p>
              <p className="text-xs text-slate-500">
                Proses pesan yang dikirim ke ruang chat &ldquo;Message Yourself&rdquo; (nomor sendiri).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings?.allowSelfChat)}
              onClick={() =>
                void handleToggleSetting('allowSelfChat', !settings?.allowSelfChat)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                settings?.allowSelfChat ? 'bg-[#0F766E]' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  settings?.allowSelfChat ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Mode Parser Pesan Teks</p>
              <p className="text-xs text-slate-500">
                Pilih Lokal (Regex tanpa biaya API) atau Gemini AI. Perintah /keluar dan /masuk selalu berjalan lokal.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto shrink-0">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleParserModeChange('local')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  settings?.parserMode === 'local'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tanpa LLM
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleParserModeChange('gemini')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  settings?.parserMode !== 'local'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Gemini AI
              </button>
            </div>
          </div>
        </div>

        {/* Daily Recap Cron Scheduler */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-[#0F766E]">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Rekap Otomatis Harian (Cron)
              </h2>
              <p className="text-xs text-slate-500">
                Kirim ringkasan pengeluaran harian otomatis pada zona waktu {scheduler?.timezone ?? 'Asia/Jakarta'}.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <p className="text-sm font-medium text-slate-900">Aktifkan Rekap Otomatis</p>
              <p className="text-xs text-slate-500">
                Default setiap pukul 21:00 WIB (<span className="font-mono">0 21 * * *</span>).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings?.dailyRecapEnabled)}
              onClick={() =>
                void handleToggleSetting('dailyRecapEnabled', !settings?.dailyRecapEnabled)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                settings?.dailyRecapEnabled ? 'bg-[#0F766E]' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  settings?.dailyRecapEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <form onSubmit={handleSaveCron} className="space-y-2">
            <label htmlFor="cron-expr" className="block text-xs font-medium text-slate-600">
              Ekspresi Jadwal Cron
            </label>
            <div className="flex gap-2">
              <input
                id="cron-expr"
                type="text"
                value={cronInput}
                onChange={(e) => setCronInput(e.target.value)}
                className="flex-1 h-10 px-3 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
              <button
                type="submit"
                disabled={busyAction !== null}
                className="px-4 h-10 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
              >
                Simpan Jadwal
              </button>
            </div>
          </form>

          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-500">
              {scheduler?.lastRun ? (
                <>
                  Terakhir berjalan:{' '}
                  <span className="font-mono text-slate-700">
                    {new Date(scheduler.lastRun.triggeredAt).toLocaleString('id-ID')}
                  </span>
                </>
              ) : (
                'Belum ada riwayat pengiriman rekap pada sesi ini.'
              )}
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleTriggerRecapNow()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] whitespace-nowrap disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Kirim Rekap Sekarang
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
