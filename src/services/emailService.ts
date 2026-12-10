import nodemailer from 'nodemailer';
import { env } from '../config/env.ts';
import { createChildLogger } from '../config/logger.ts';

const log = createChildLogger('email');

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    env.SMTP_HOST.trim() && env.SMTP_USER.trim() && env.SMTP_PASS.trim()
  );
}

function createTransporter() {
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE || env.SMTP_PORT === 465,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });
}

export async function sendVerificationEmail(params: {
  toEmail: string;
  toName: string;
  verifyUrl: string;
  token: string;
}): Promise<void> {
  if (!isSmtpConfigured()) {
    throw new Error(
      'Konfigurasi SMTP belum diatur di server (SMTP_HOST, SMTP_USER, SMTP_PASS). Lengkapi file .env agar email konfirmasi dapat dikirim.'
    );
  }

  const fromAddress = env.SMTP_FROM.trim() || `KasWA <${env.SMTP_USER}>`;
  const safeName = escapeHtml(params.toName);
  const safeUrl = escapeHtml(params.verifyUrl);
  const safeToken = escapeHtml(params.token);

  const textBody = [
    `Halo ${params.toName},`,
    ``,
    `Terima kasih telah mendaftar di KasWA (Bot Pencatatan Keuangan WhatsApp).`,
    `Silakan konfirmasi alamat email Anda dengan membuka tautan berikut (berlaku 24 jam):`,
    ``,
    params.verifyUrl,
    ``,
    `Atau masukkan kode verifikasi berikut pada halaman Konfirmasi Email:`,
    params.token,
    ``,
    `Jika Anda tidak merasa mendaftar, abaikan email ini.`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0F172A; background: #F8FAFC;">
      <div style="background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 28px;">
        <h1 style="margin: 0 0 8px 0; font-size: 20px; color: #0F172A;">Konfirmasi Email Akun KasWA</h1>
        <p style="margin: 0 0 16px 0; font-size: 14px; color: #475569; line-height: 1.6;">
          Halo <strong>${safeName}</strong>, klik tombol di bawah untuk mengaktifkan akun KasWA dan menghubungkan nomor WhatsApp Anda.
        </p>
        <div style="margin: 24px 0;">
          <a href="${safeUrl}" style="display: inline-block; padding: 12px 20px; background: #0F766E; color: #FFFFFF; text-decoration: none; font-size: 14px; font-weight: 600; border-radius: 8px;">
            Konfirmasi Email Sekarang
          </a>
        </div>
        <p style="margin: 0 0 8px 0; font-size: 12px; color: #64748B;">
          Atau salin kode verifikasi berikut (berlaku 24 jam):
        </p>
        <div style="font-family: monospace; font-size: 12px; background: #F1F5F9; border: 1px solid #E2E8F0; padding: 10px 12px; border-radius: 6px; word-break: break-all; color: #0F172A;">
          ${safeToken}
        </div>
        <p style="margin: 20px 0 0 0; font-size: 12px; color: #94A3B8;">
          Jika Anda tidak mendaftar di KasWA, abaikan email ini.
        </p>
      </div>
    </div>
  `;

  const transporter = createTransporter();
  await transporter.sendMail({
    from: fromAddress,
    to: params.toEmail,
    subject: 'Konfirmasi Registrasi Akun KasWA',
    text: textBody,
    html: htmlBody,
  });

  log.info({ toEmail: params.toEmail }, 'Verification email sent via SMTP');
}
