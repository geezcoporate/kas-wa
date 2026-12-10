import fs from 'node:fs/promises';
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import type { Boom } from '@hapi/boom';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import { processIncomingMessage } from '../commands/commandHandler.ts';
import { env, normalizePhoneNumber } from '../config/env.ts';
import { createChildLogger } from '../config/logger.ts';
import { getRuntimeSettings, isPhoneAllowed } from '../db/repository.ts';

const log = createChildLogger('whatsapp');

export type WhatsAppConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'pairing_ready'
  | 'connected'
  | 'logged_out';

export interface WhatsAppStatusSnapshot {
  status: WhatsAppConnectionState;
  authMethod: 'qr' | 'pairing';
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  reconnectAttempts: number;
  updatedAt: string;
}

export interface ConnectOptions {
  method?: 'qr' | 'pairing';
  phoneNumber?: string;
}

class WhatsAppBotManager {
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionState = 'disconnected';
  private authMethod: 'qr' | 'pairing' = env.WHATSAPP_AUTH_METHOD;
  private qrDataUrl: string | null = null;
  private pairingCode: string | null = null;
  private connectedPhone: string | null = null;
  private connectedName: string | null = null;
  private lastError: string | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;
  private updatedAt = new Date().toISOString();

  // Track bot-originated message IDs to prevent infinite loops when ALLOW_SELF_CHAT=true
  private sentMessageIds = new Set<string>();

  public getStatus(): WhatsAppStatusSnapshot {
    return {
      status: this.status,
      authMethod: this.authMethod,
      qrDataUrl: this.qrDataUrl,
      pairingCode: this.pairingCode,
      connectedPhone: this.connectedPhone,
      connectedName: this.connectedName,
      lastError: this.lastError,
      reconnectAttempts: this.reconnectAttempts,
      updatedAt: this.updatedAt,
    };
  }

  public isConnected(): boolean {
    return this.status === 'connected' && this.sock !== null;
  }

  private setStatus(next: WhatsAppConnectionState, error: string | null = null) {
    this.status = next;
    this.lastError = error;
    this.updatedAt = new Date().toISOString();
  }

  private rememberSentMessage(id: string | undefined | null) {
    if (!id) return;
    this.sentMessageIds.add(id);
    if (this.sentMessageIds.size > 500) {
      const oldest = this.sentMessageIds.values().next().value;
      if (oldest) this.sentMessageIds.delete(oldest);
    }
  }

  public async connect(options: ConnectOptions = {}): Promise<WhatsAppStatusSnapshot> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.sock) {
      try {
        this.sock.end(undefined);
      } catch {
        // ignore close error on previous socket
      }
      this.sock = null;
    }

    this.manualDisconnect = false;
    this.authMethod = options.method ?? env.WHATSAPP_AUTH_METHOD;
    const pairingPhone = normalizePhoneNumber(
      options.phoneNumber || env.PAIRING_PHONE_NUMBER
    );

    if (this.authMethod === 'pairing' && pairingPhone.length < 10) {
      this.setStatus(
        'disconnected',
        'Nomor telepon Pairing Code harus valid (contoh: 6281234567890).'
      );
      return this.getStatus();
    }

    this.qrDataUrl = null;
    this.pairingCode = null;
    this.setStatus('connecting', null);

    try {
      await fs.mkdir(env.AUTH_SESSION_DIR, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(env.AUTH_SESSION_DIR);
      const { version } = await fetchLatestBaileysVersion();

      const sock = makeWASocket({
        version,
        auth: state,
        logger: log.child({ component: 'baileys-socket' }) as unknown as Parameters<
          typeof makeWASocket
        >[0]['logger'],
        printQRInTerminal: false,
        browser: ['KasWA Finance Bot', 'Chrome', '128.0.0'],
        markOnlineOnConnect: false,
      });

      this.sock = sock;
      sock.ev.on('creds.update', saveCreds);

      // Pairing Code authentication when requested and not yet registered
      if (this.authMethod === 'pairing' && !sock.authState.creds.registered) {
        setTimeout(async () => {
          try {
            if (!this.sock || this.sock !== sock) return;
            const code = await sock.requestPairingCode(pairingPhone);
            const formattedCode = code.match(/.{1,4}/g)?.join('-') ?? code;
            this.pairingCode = formattedCode;
            this.setStatus('pairing_ready', null);
            log.info(
              { pairingCode: formattedCode, phone: pairingPhone },
              'WhatsApp Pairing Code generated'
            );
            console.log(`\n========================================`);
            console.log(`KasWA Pairing Code (${pairingPhone}): ${formattedCode}`);
            console.log(`Buka WhatsApp > Perangkat Tertaut > Tautkan dengan nomor telepon`);
            console.log(`========================================\n`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            log.error({ err }, 'Failed to request pairing code');
            this.setStatus('disconnected', `Gagal meminta Pairing Code: ${msg}`);
          }
        }, 2500);
      }

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && this.authMethod === 'qr') {
          try {
            qrcodeTerminal.generate(qr, { small: true });
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: { dark: '#0F172A', light: '#FFFFFF' },
            });
            this.setStatus('qr_ready', null);
            log.info('WhatsApp QR code ready for scanning');
          } catch (err) {
            log.error({ err }, 'Failed generating QR data URL');
          }
        }

        if (connection === 'open') {
          this.reconnectAttempts = 0;
          this.qrDataUrl = null;
          this.pairingCode = null;
          this.connectedPhone = normalizePhoneNumber(sock.user?.id ?? '');
          this.connectedName = sock.user?.name ?? null;
          this.setStatus('connected', null);
          log.info(
            { phone: this.connectedPhone, name: this.connectedName },
            'WhatsApp Bot connected successfully'
          );
        }

        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;

          this.qrDataUrl = null;
          this.pairingCode = null;
          this.sock = null;

          if (this.manualDisconnect) {
            this.setStatus('disconnected', null);
            log.info('WhatsApp socket disconnected manually');
            return;
          }

          if (isLoggedOut) {
            this.connectedPhone = null;
            this.connectedName = null;
            this.setStatus(
              'logged_out',
              'Sesi WhatsApp telah keluar (loggedOut). Silakan login ulang dengan QR atau Pairing Code.'
            );
            log.warn('WhatsApp session logged out; auto-reconnect halted');
            return;
          }

          this.reconnectAttempts += 1;
          const delayMs = Math.min(3000 * this.reconnectAttempts, 30000);
          this.setStatus(
            'connecting',
            `Koneksi terputus (kode ${statusCode ?? 'unknown'}). Menyambung ulang dalam ${Math.round(delayMs / 1000)} dtk...`
          );
          log.warn(
            { statusCode, attempt: this.reconnectAttempts, delayMs },
            'WhatsApp disconnected; scheduling safe auto-reconnect'
          );

          this.reconnectTimer = setTimeout(() => {
            void this.connect({ method: this.authMethod, phoneNumber: pairingPhone });
          }, delayMs);
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
          await this.handleIncomingBaileysMessage(sock, msg);
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.error({ err }, 'Failed starting Baileys socket');
      this.setStatus('disconnected', `Gagal memulai koneksi WhatsApp: ${msg}`);
    }

    return this.getStatus();
  }

  private async resolveSenderPhone(
    sock: WASocket,
    msg: WAMessage
  ): Promise<{ senderPhone: string; isOwnLid: boolean }> {
    const remoteJid = msg.key.remoteJid ?? '';
    const remoteJidAlt = msg.key.remoteJidAlt ?? '';
    const participantAlt = msg.key.participantAlt ?? '';

    const ownLidDigits = normalizePhoneNumber(sock.user?.lid ?? '');
    const remoteDigits = normalizePhoneNumber(remoteJid);
    const isOwnLid = Boolean(
      remoteJid.endsWith('@lid') && ownLidDigits && remoteDigits === ownLidDigits
    );

    if (isOwnLid && sock.user?.id) {
      return { senderPhone: normalizePhoneNumber(sock.user.id), isOwnLid: true };
    }

    if (remoteJid.endsWith('@s.whatsapp.net')) {
      return { senderPhone: remoteDigits, isOwnLid: false };
    }

    if (remoteJidAlt.endsWith('@s.whatsapp.net')) {
      return { senderPhone: normalizePhoneNumber(remoteJidAlt), isOwnLid: false };
    }

    if (participantAlt.endsWith('@s.whatsapp.net')) {
      return { senderPhone: normalizePhoneNumber(participantAlt), isOwnLid: false };
    }

    if (remoteJid.endsWith('@lid')) {
      try {
        const mappedPn = await sock.signalRepository?.lidMapping?.getPNForLID(remoteJid);
        if (mappedPn) {
          return { senderPhone: normalizePhoneNumber(mappedPn), isOwnLid: false };
        }
      } catch (err) {
        log.warn({ err, remoteJid }, 'Failed looking up PN for LID');
      }
    }

    return { senderPhone: remoteDigits, isOwnLid: false };
  }

  private unwrapMessageContent(message: NonNullable<WAMessage['message']>) {
    let current = message;
    for (let depth = 0; depth < 4; depth++) {
      if (current.ephemeralMessage?.message) {
        current = current.ephemeralMessage.message;
      } else if (current.viewOnceMessage?.message) {
        current = current.viewOnceMessage.message;
      } else if (current.viewOnceMessageV2?.message) {
        current = current.viewOnceMessageV2.message;
      } else if (current.documentWithCaptionMessage?.message) {
        current = current.documentWithCaptionMessage.message;
      } else {
        break;
      }
    }
    return current;
  }

  private async handleIncomingBaileysMessage(sock: WASocket, msg: WAMessage) {
    try {
      if (!msg.message || !msg.key.remoteJid) return;

      const remoteJid = msg.key.remoteJid;

      // Ignore group chats, status broadcasts, and newsletters
      if (
        remoteJid === 'status@broadcast' ||
        remoteJid.endsWith('@g.us') ||
        remoteJid.endsWith('@newsletter')
      ) {
        return;
      }

      // Skip messages sent by this bot itself
      if (msg.key.id && this.sentMessageIds.has(msg.key.id)) {
        return;
      }

      const settings = getRuntimeSettings();
      const { senderPhone, isOwnLid } = await this.resolveSenderPhone(sock, msg);
      const botOwnPhone = normalizePhoneNumber(sock.user?.id ?? '');

      // Ignore self-sent messages unless ALLOW_SELF_CHAT is enabled and chatting with self
      if (msg.key.fromMe) {
        const isSelfChat = Boolean(
          isOwnLid || (botOwnPhone && senderPhone === botOwnPhone)
        );
        if (!settings.allowSelfChat || !isSelfChat) {
          return;
        }
      }

      // Enforce whitelist (allow self-chat with own bot number when allowSelfChat is enabled)
      const allowedBySelfChat = Boolean(
        msg.key.fromMe && settings.allowSelfChat && senderPhone === botOwnPhone
      );
      if (!allowedBySelfChat && !isPhoneAllowed(senderPhone)) {
        log.info(
          {
            remoteJid,
            remoteJidAlt: msg.key.remoteJidAlt,
            resolvedPhone: senderPhone,
            allowedNumbers: settings.allowedNumbers,
          },
          'Ignoring message from non-whitelisted WhatsApp number'
        );
        return;
      }

      const innerMsg = this.unwrapMessageContent(msg.message);

      const text =
        innerMsg.conversation ??
        innerMsg.extendedTextMessage?.text ??
        innerMsg.imageMessage?.caption ??
        '';

      let imageBuffer: Buffer | undefined;
      let imageMimeType: string | undefined;

      if (innerMsg.imageMessage) {
        try {
          const downloaded = await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              logger: log.child({ component: 'media-download' }) as unknown as NonNullable<
                Parameters<typeof downloadMediaMessage>[3]
              >['logger'],
              reuploadRequest: sock.updateMediaMessage,
            }
          );
          if (Buffer.isBuffer(downloaded)) {
            imageBuffer = downloaded;
            imageMimeType = innerMsg.imageMessage.mimetype || 'image/jpeg';
          }
        } catch (err) {
          log.error({ err, senderPhone }, 'Failed downloading receipt image from WhatsApp');
          await this.sendTextToJid(
            sock,
            remoteJid,
            'Maaf, gagal mengunduh foto struk Anda. Coba kirim ulang gambarnya.'
          );
          return;
        }
      }

      if (!text.trim() && !imageBuffer) {
        return;
      }

      log.info(
        {
          remoteJid,
          remoteJidAlt: msg.key.remoteJidAlt,
          senderPhone,
          hasImage: Boolean(imageBuffer),
          textPreview: text.slice(0, 60),
        },
        'Processing incoming WhatsApp message'
      );

      const reply = await processIncomingMessage({
        userPhone: senderPhone,
        text,
        imageBuffer,
        imageMimeType,
        bypassWhitelist: allowedBySelfChat,
      });

      if (reply.blocked) return;

      if (reply.document) {
        const sentDoc = await sock.sendMessage(remoteJid, {
          document: reply.document.buffer,
          mimetype: reply.document.mimeType,
          fileName: reply.document.fileName,
          caption: reply.text,
        });
        this.rememberSentMessage(sentDoc?.key?.id);
      } else {
        await this.sendTextToJid(sock, remoteJid, reply.text);
      }
    } catch (err) {
      log.error({ err }, 'Unhandled error in Baileys messages.upsert handler');
    }
  }

  private async sendTextToJid(sock: WASocket, jid: string, text: string) {
    const sent = await sock.sendMessage(jid, { text });
    this.rememberSentMessage(sent?.key?.id);
  }

  public async sendTextMessage(phone: string, text: string): Promise<boolean> {
    if (!this.sock || this.status !== 'connected') {
      return false;
    }
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return false;

    const jid = `${normalized}@s.whatsapp.net`;
    await this.sendTextToJid(this.sock, jid, text);
    return true;
  }

  public async disconnect(): Promise<WhatsAppStatusSnapshot> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sock) {
      try {
        this.sock.end(undefined);
      } catch {
        // ignore
      }
      this.sock = null;
    }
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.setStatus('disconnected', null);
    return this.getStatus();
  }

  public async logout(): Promise<WhatsAppStatusSnapshot> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sock) {
      try {
        await this.sock.logout();
      } catch (err) {
        log.warn({ err }, 'Socket logout threw error; clearing local auth directory anyway');
      }
      this.sock = null;
    }

    try {
      await fs.rm(env.AUTH_SESSION_DIR, { recursive: true, force: true });
    } catch (err) {
      log.warn({ err }, 'Failed deleting auth_session folder');
    }

    this.qrDataUrl = null;
    this.pairingCode = null;
    this.connectedPhone = null;
    this.connectedName = null;
    this.reconnectAttempts = 0;
    this.setStatus('logged_out', null);
    return this.getStatus();
  }
}

export const whatsappManager = new WhatsAppBotManager();
