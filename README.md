# KasWA — Bot Pencatatan Keuangan WhatsApp & Dashboard Analitik

Bot pencatatan keuangan pribadi dan multi-user melalui WhatsApp berbasis **`@whiskeysockets/baileys`**, **Google Gemini API (`@google/genai`)** untuk parsing bahasa Indonesia sehari-hari dan **OCR foto struk belanja**, **SQLite + Drizzle ORM**, **Pino**, **node-cron**, serta **Web Dashboard** pendamping (QR/Pairing Code, Simulator Chat WhatsApp, Buku Transaksi, dan Analitik).

---

## Fitur Utama

1. **Koneksi WhatsApp Baileys (`src/whatsapp/`)**
   - Login via **QR Code** (di terminal dan Web Dashboard) atau **Pairing Code 8-digit**.
   - Menyimpan kredensial sesi secara persisten di `auth_session/` (`useMultiFileAuthState`).
   - *Auto-reconnect* aman dengan backoff eksponensial dan berhenti otomatis saat `DisconnectReason.loggedOut`.
   - Mengabaikan grup (`@g.us`), status broadcast (`status@broadcast`), dan pesan diri sendiri kecuali `ALLOW_SELF_CHAT=true` (dilengkapi proteksi anti-loop).

2. **Keamanan & Multi-User (`src/config/`, `src/db/`)**
   - Whitelist nomor via `ALLOWED_NUMBERS` (bisa dikelola lewat `.env` maupun Web Dashboard).
   - Isolasi data penuh berdasarkan `user_phone` untuk semua query, rekap, dan penghapusan `/hapus <id>`.

3. **Pencatatan Natural Language, Mode Tanpa LLM & OCR Foto Struk (`src/ai/`)**
   - Memahami bahasa santai Indonesia (*"makan siang warteg 25rb cash"*, *"beli kopi 35k qris bca"*, *"gaji masuk 8.5jt"*, *"kemarin bayar listrik 300.000"*).
   - **Mode Tanpa LLM (`PARSER_MODE=local`)**: parser lokal berbasis aturan & regex tanpa API key dan tanpa biaya token, bisa diaktifkan lewat `.env` atau Web Dashboard.
   - **Mode Gemini AI (`PARSER_MODE=gemini`)**: menggunakan **Structured JSON Output** Google Gemini (`gemini-4-hydrogen`) + validasi ketat **Zod**, serta mendukung **OCR foto struk/nota** (JPG, PNG, WEBP hingga 8 MB).

4. **Perintah Bot (`src/commands/`)**
   - `/keluar <nominal> <catatan>` — Catat pengeluaran secara lokal tanpa LLM (contoh: `/keluar 25rb makan siang cash`).
   - `/masuk <nominal> <catatan>` — Catat pemasukan secara lokal tanpa LLM (contoh: `/masuk 8.5jt gaji transfer bca`).
   - `/rekap` atau `/hari` — Ringkasan pemasukan, pengeluaran, dan selisih hari ini.
   - `/bulan [YYYY-MM]` — Rekap bulan berjalan dikelompokkan per kategori.
   - `/riwayat [jumlah]` — Menampilkan N transaksi terakhir beserta `#ID` (default 5, maks 20).
   - `/hapus <id>` — Menghapus transaksi berdasarkan ID milik pengguna.
   - `/export` — Generate & kirim file **Excel (`.xlsx`)** bulan ini (berisi sheet Ringkasan & Transaksi).
   - `/export csv` — Generate & kirim file **CSV (`.csv`)** bulan ini.
   - `/help` — Panduan singkat cara pakai bot.

5. **Rekap Otomatis Harian (`src/services/schedulerService.ts`)**
   - `node-cron` otomatis setiap pukul **21:00 WIB** (`0 21 * * *`, zona `Asia/Jakarta`), bisa di-toggle lewat `.env` atau Web Dashboard.

---

## Struktur Modul

```text
server.ts                     # Express REST API + Vite/Static Web Dashboard + Baileys Host
src/
├── bot.ts                    # Entrypoint CLI headless (khusus bot WhatsApp + Cron tanpa Web UI)
├── config/
│   ├── env.ts                # Validasi .env dengan Zod & normalisasi nomor 628xxx
│   └── logger.ts             # Konfigurasi Pino structured logger
├── db/
│   ├── schema.ts             # Skema Drizzle ORM (transactions, bot_settings, simulator_messages)
│   ├── index.ts              # Koneksi better-sqlite3 (WAL mode + auto-bootstrap tabel)
│   └── repository.ts         # Query terparameterisasi & isolasi multi-user
├── ai/
│   ├── geminiClient.ts       # Client @google/genai sisi server
│   └── transactionParser.ts  # Prompt NLP + OCR Struk + JSON Schema + validasi Zod
├── services/
│   ├── financeService.ts     # Logika pencatatan, rekap harian/bulanan, format balasan WA
│   ├── exportService.ts      # Generator laporan Excel (.xlsx) & CSV UTF-8
│   └── schedulerService.ts   # Cron job rekap harian 21:00 WIB
├── commands/
│   └── commandHandler.ts     # Router slash command & pesan natural/struk bersama
├── whatsapp/
│   └── baileysManager.ts     # Koneksi Baileys, QR/Pairing, auto-reconnect, download media
└── client/                   # Web Dashboard React + Tailwind CSS + Recharts
```

---

## Instalasi & Konfigurasi Lokal

### 1. Prasyarat
- **Node.js v20 atau v22+**
- **Google Gemini API Key**

### 2. Instalasi Dependensi
```bash
npm install
```

### 3. Konfigurasi Environment (`.env`)
Salin `.env.example` menjadi `.env`:
```bash
cp .env.example .env
```

Isi variabel penting di `.env`:
```env
GEMINI_API_KEY="isi_api_key_gemini_anda"
PORT=3000
DATABASE_PATH="./data/kaswa.db"
AUTH_SESSION_DIR="./auth_session"

# Koneksi WhatsApp
WHATSAPP_AUTO_CONNECT=true
WHATSAPP_AUTH_METHOD=qr          # "qr" atau "pairing"
PAIRING_PHONE_NUMBER=6281234567890

# Keamanan & Whitelist (pisahkan koma)
ALLOWED_NUMBERS="6281234567890"
ALLOW_SELF_CHAT=true

# Rekap Otomatis & Mode Parser
DAILY_RECAP_ENABLED=true
DAILY_RECAP_CRON="0 21 * * *"
TIMEZONE="Asia/Jakarta"
PARSER_MODE="gemini"            # "local" (tanpa LLM) atau "gemini"
LOG_LEVEL="info"

# SMTP Email Konfirmasi Registrasi
APP_URL="http://localhost:3000"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER="email-pengirim@gmail.com"
SMTP_PASS="app-password-smtp-anda"
SMTP_FROM="KasWA <email-pengirim@gmail.com>"

# Akun Superadmin (Opsional, disinkronkan saat server start)
SUPERADMIN_NAME="Superadmin KasWA"
SUPERADMIN_EMAIL="superadmin@domainanda.com"
SUPERADMIN_PASSWORD="ganti-password-kuat-anda"
```

### 3.1. Autentikasi, Verifikasi Email & Migrasi Data Lama
- Akses Web Dashboard dilindungi login (`USER` dan `SUPERADMIN`). Pendaftaran pengguna baru mengirim email konfirmasi via SMTP (`nodemailer`) dan memblokir login sebelum email terverifikasi.
- Untuk memigrasikan seluruh transaksi lama yang belum memiliki pemilik ke satu akun terverifikasi sekaligus membuat akun Superadmin:
```bash
npm run migrate:users -- \
  --user-name="Nama User" \
  --user-email="user@email.com" \
  --user-password="password-user" \
  --admin-name="Superadmin KasWA" \
  --admin-email="superadmin@domainanda.com" \
  --admin-password="password-kuat-superadmin"
```

### 4. Menjalankan Aplikasi

- **Mode Lengkap (Web Dashboard + API + WhatsApp Bot + Cron)** — port `3000`:
  ```bash
  npm run dev
  ```
  Buka `http://localhost:3000` untuk menggunakan **Simulator Chat WA**, melihat **Analitik**, dan melakukan login WhatsApp via **QR Code / Pairing Code**.

- **Mode Headless CLI (Hanya Bot WhatsApp + Cron di Terminal)**:
  ```bash
  npm run bot
  ```

---

## Cara Menjalankan di Server Produksi

### Opsi A — Menggunakan PM2

1. Build aset frontend terlebih dahulu:
   ```bash
   npm run build
   ```
2. Jalankan menggunakan konfigurasi `ecosystem.config.cjs`:
   ```bash
   # Menjalankan full-stack Web Dashboard + WhatsApp Bot
   pm2 start ecosystem.config.cjs --only kaswa-server

   # ATAU hanya menjalankan bot CLI tanpa Web UI
   pm2 start ecosystem.config.cjs --only kaswa-bot-cli

   # Simpan agar otomatis jalan saat server reboot
   pm2 save
   pm2 startup
   ```
3. Lihat QR Code / Pairing Code dan log operasional:
   ```bash
   pm2 logs kaswa-server
   ```

> **Catatan Penting:** Pastikan `instances: 1` pada PM2. Sesi WhatsApp Baileys dan SQLite file lokal tidak boleh dijalankan dalam mode cluster multi-instance.

### Opsi B — Menggunakan Docker & Docker Compose

1. Pastikan file `.env` sudah terisi lengkap.
2. Bangun dan jalankan container:
   ```bash
   docker compose up -d --build
   ```
3. Pantau log QR Code / Pairing Code:
   ```bash
   docker compose logs -f kaswa
   ```

Volume `./data` (database SQLite) dan `./auth_session` (kredensial login WhatsApp) otomatis dipetakan agar data dan sesi tetap aman meskipun container dibangun ulang.
