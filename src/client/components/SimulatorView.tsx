import {
  Download,
  ImagePlus,
  Loader2,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { api, downloadAuthenticatedFile, formatPhoneLabel, formatTimeShort } from '../api.ts';
import type { SimulatorMessage } from '../types.ts';

interface SimulatorViewProps {
  users: string[];
  activePhone: string;
  onActivePhoneChange: (phone: string) => void;
  onDataMutated: () => void;
  geminiConfigured: boolean;
  parserMode: 'local' | 'gemini';
  isSuperadmin: boolean;
  onParserModeChange: (mode: 'local' | 'gemini') => Promise<void>;
}

const NATURAL_EXAMPLES = [
  'makan siang warteg 25rb cash',
  'beli kopi 35k qris bca',
  'gaji masuk 8.5jt',
  'kemarin bayar listrik 300.000',
];

const COMMAND_EXAMPLES = [
  '/keluar 25rb makan cash',
  '/masuk 8.5jt gaji bca',
  '/rekap',
  '/bulan',
  '/riwayat 5',
  '/export',
  '/export csv',
  '/help',
];

/**
 * Safely renders WhatsApp-style *bold* and _italic_ formatting as React nodes without raw HTML.
 */
function renderWhatsAppText(text: string): ReactNode {
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const tokens = line.split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
    return (
      <span key={lineIdx} className="block min-h-[1.25rem]">
        {tokens.map((tok, i) => {
          if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
            return (
              <strong key={i} className="font-semibold text-slate-900">
                {tok.slice(1, -1)}
              </strong>
            );
          }
          if (tok.startsWith('_') && tok.endsWith('_') && tok.length > 2) {
            return (
              <em key={i} className="italic text-slate-600">
                {tok.slice(1, -1)}
              </em>
            );
          }
          return <span key={i}>{tok}</span>;
        })}
      </span>
    );
  });
}

export function SimulatorView({
  users,
  activePhone,
  onActivePhoneChange,
  onDataMutated,
  geminiConfigured,
  parserMode,
  isSuperadmin,
  onParserModeChange,
}: SimulatorViewProps) {
  const [messages, setMessages] = useState<SimulatorMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [inputText, setInputText] = useState('');
  const [customPhone, setCustomPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<{
    base64: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    name: string;
    previewUrl: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    api
      .getSimulatorMessages(activePhone)
      .then((res) => {
        if (mounted) setMessages(res.messages);
      })
      .catch((err) => {
        if (mounted) setError(err instanceof Error ? err.message : 'Gagal memuat chat.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [activePhone]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  async function sendTextOrReceipt(overrideText?: string) {
    const textToSend = (overrideText ?? inputText).trim();
    if (!textToSend && !pendingImage) return;

    setSending(true);
    setError(null);
    try {
      const res = await api.sendSimulatorMessage({
        userPhone: activePhone,
        text: textToSend,
        imageBase64: pendingImage?.base64,
        imageMimeType: pendingImage?.mimeType,
        imageName: pendingImage?.name,
      });

      setMessages((prev) => [...prev, res.userMessage, res.botMessage]);
      if (!overrideText) setInputText('');
      setPendingImage(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim pesan ke bot.');
    } finally {
      setSending(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void sendTextOrReceipt();
  }

  function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Format gambar harus JPG, PNG, atau WEBP.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('Ukuran foto struk maksimal 8 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      setPendingImage({
        base64: dataUrl,
        mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        name: file.name,
        previewUrl: dataUrl,
      });
      setError(null);
    };
    reader.readAsDataURL(file);
  }

  async function handleClearChat() {
    try {
      await api.clearSimulatorMessages(activePhone);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membersihkan riwayat chat.');
    }
  }

  function handleSwitchCustomPhone(e: FormEvent) {
    e.preventDefault();
    const digits = customPhone.replace(/\D/g, '');
    if (digits.length < 8) {
      setError('Masukkan nomor WhatsApp valid minimal 8 digit (contoh: 6281234567890).');
      return;
    }
    const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
    onActivePhoneChange(normalized);
    setCustomPhone('');
    setError(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Simulator Chat WhatsApp
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Terhubung langsung ke parser Gemini, OCR foto struk, command handler, dan SQLite yang sama dengan bot Baileys.
          </p>
        </div>

        <button
          type="button"
          onClick={handleClearChat}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap self-start sm:self-auto"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Bersihkan Chat
        </button>
      </div>

      {parserMode === 'gemini' && !geminiConfigured && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-900">
          GEMINI_API_KEY belum terdeteksi di server. Anda dapat beralih ke mode <strong>Tanpa LLM (Lokal)</strong> di bawah, atau memakai perintah <span className="font-mono">/keluar</span> dan <span className="font-mono">/masuk</span> secara langsung.
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-500 hover:text-red-700"
            aria-label="Tutup pesan error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Chat Column */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl flex flex-col h-[640px] overflow-hidden">
          {/* Chat Header */}
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">KasWA Finance Bot</p>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                Pengirim simulasi: {formatPhoneLabel(activePhone)}
              </p>
            </div>
            {isSuperadmin ? (
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={async () => {
                    if (parserMode === 'local') return;
                    setSwitchingMode(true);
                    try {
                      await onParserModeChange('local');
                    } finally {
                      setSwitchingMode(false);
                    }
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    parserMode === 'local'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tanpa LLM (Lokal)
                </button>
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={async () => {
                    if (parserMode === 'gemini') return;
                    setSwitchingMode(true);
                    try {
                      await onParserModeChange('gemini');
                    } finally {
                      setSwitchingMode(false);
                    }
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    parserMode === 'gemini'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gemini AI
                </button>
              </div>
            ) : (
              <span className="text-xs text-slate-500">
                Parser: {parserMode === 'local' ? 'Lokal (Tanpa LLM)' : 'Gemini AI'}
              </span>
            )}
          </div>

          {/* Message Feed */}
          <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#F8FAFC]">
            {loading ? (
              <div className="space-y-3">
                <div className="h-14 w-64 bg-slate-200/70 rounded-xl animate-pulse" />
                <div className="h-20 w-80 bg-slate-200/70 rounded-xl ml-auto animate-pulse" />
              </div>
            ) : messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <p className="text-sm font-medium text-slate-700">
                  Mulai percakapan dengan KasWA
                </p>
                <p className="mt-1 text-xs text-slate-500 max-w-sm leading-relaxed">
                  Ketik transaksi santai di bawah, unggah foto struk belanja, atau klik salah satu contoh cepat di panel kanan.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.sender === 'USER';
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed border ${
                        isUser
                          ? 'bg-[#0F766E] text-white border-[#0F766E]'
                          : 'bg-white text-slate-800 border-slate-200'
                      }`}
                    >
                      {msg.attachmentName && isUser && (
                        <div className="mb-1.5 text-xs text-teal-100 font-mono">
                          Lampiran struk: {msg.attachmentName}
                        </div>
                      )}

                      <div className={isUser ? 'whitespace-pre-wrap' : 'space-y-0.5'}>
                        {isUser ? msg.content : renderWhatsAppText(msg.content)}
                      </div>

                      {msg.attachmentUrl && msg.attachmentName && !isUser && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadAuthenticatedFile(
                                msg.attachmentUrl!,
                                msg.attachmentName!
                              );
                            } catch (err) {
                              setError(
                                err instanceof Error ? err.message : 'Gagal mengunduh lampiran.'
                              );
                            }
                          }}
                          className="mt-3 inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#0F766E] bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Unduh {msg.attachmentName}
                        </button>
                      )}

                      <div
                        className={`mt-1.5 text-[11px] font-mono tabular-nums text-right ${
                          isUser ? 'text-teal-100/90' : 'text-slate-400'
                        }`}
                      >
                        {formatTimeShort(msg.createdAt)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {sending && (
              <div className="flex justify-start">
                <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-500 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E]" />
                  KasWA sedang memproses pesan...
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Pending Receipt Preview */}
          {pendingImage && (
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={pendingImage.previewUrl}
                  alt="Pratinjau foto struk"
                  className="w-10 h-10 object-cover rounded-md border border-slate-200 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-800 truncate">
                    {pendingImage.name}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Siap dipindai dengan Gemini OCR
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingImage(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Hapus foto struk"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Composer */}
          <form
            onSubmit={handleFormSubmit}
            className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              title="Unggah foto struk belanja (OCR)"
              className="h-10 w-10 flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#0F766E] transition-colors shrink-0 disabled:opacity-50"
            >
              <ImagePlus className="w-4 h-4" />
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder='Tulis transaksi (misal: "kopi 35k qris") atau perintah /rekap...'
              disabled={sending}
              className="flex-1 h-10 px-3.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15"
            />

            <button
              type="submit"
              disabled={sending || (!inputText.trim() && !pendingImage)}
              className="h-10 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#115E59] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              Kirim
            </button>
          </form>
        </div>

        {/* Right Quick Test & Multi-User Sidebar */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              {isSuperadmin ? 'Akun Pengirim (Multi-User)' : 'Akun WhatsApp Tertaut'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Data transaksi terisolasi per nomor WhatsApp.
            </p>
            {isSuperadmin ? (
              <div className="mt-3 space-y-2">
                <select
                  value={activePhone}
                  onChange={(e) => onActivePhoneChange(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#0F766E]"
                >
                  {Array.from(new Set([activePhone, ...users])).map((phone) => (
                    <option key={phone} value={phone}>
                      {formatPhoneLabel(phone)}
                    </option>
                  ))}
                </select>

                <form onSubmit={handleSwitchCustomPhone} className="flex gap-2">
                  <input
                    type="text"
                    value={customPhone}
                    onChange={(e) => setCustomPhone(e.target.value)}
                    placeholder="Tambah nomor (628xxx)"
                    className="flex-1 h-9 px-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0F766E]"
                  />
                  <button
                    type="submit"
                    className="px-3 h-9 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap"
                  >
                    Pakai
                  </button>
                </form>
              </div>
            ) : (
              <p className="mt-3 px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-800">
                {formatPhoneLabel(activePhone)}
              </p>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Uji Pesan Natural Language
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {parserMode === 'local'
                ? 'Mode Lokal aktif — diproses langsung dengan Regex tanpa LLM.'
                : 'Mode Gemini AI aktif — diproses dengan Structured JSON Output.'}
            </p>
            <div className="mt-3 space-y-2">
              {NATURAL_EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendTextOrReceipt(example)}
                  className="w-full text-left px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200/80 rounded-lg hover:border-[#0F766E] hover:text-[#0F766E] transition-colors disabled:opacity-50"
                >
                  &ldquo;{example}&rdquo;
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Perintah Cepat (Commands)
            </h2>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {COMMAND_EXAMPLES.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendTextOrReceipt(cmd)}
                  className="px-3 py-2 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200/80 rounded-lg hover:border-[#0F766E] hover:text-[#0F766E] transition-colors text-left disabled:opacity-50 whitespace-nowrap"
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
