import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Boom } from '@hapi/boom';
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import { processIncomingMessage } from '../commands/commandHandler.ts';
import { env, normalizePhoneNumber } from '../config/env.ts';
import { createChildLogger } from '../config/logger.ts';
import {
  getApprovedUsers,
  getRuntimeSettings,
  getUserRuntimeSettings,
  isPhoneAllowed,
} from '../db/repository.ts';
import { getUserById, syncUserWhatsAppPhoneIfEmpty } from '../services/authService.ts';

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

class WhatsAppSessionInstance {
  private readonly sessionKey: string;
  private readonly authDir: string;
  private readonly ownerUserId?: number;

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

  // Track bot-originated message IDs to prevent infinite loops during self-chat
  private sentMessageIds = new Set<string>();

  constructor(sessionKey: string, authDir: string, ownerUserId?: number) {
    this.sessionKey = sessionKey;
    this.authDir = authDir;
    this.ownerUserId = ownerUserId;
  }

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

    // Double-check user approval before opening a user-owned WhatsApp socket
    if (this.ownerUserId !== undefined) {
      const owner = getUserById(this.ownerUserId);
      if (!owner || !owner.emailVerified || !owner.adminApproved) {
        this.setStatus(
          'disconnected',
          'Akun belum disetujui Superadmin atau sedang dinonaktifkan.'
        );
        return this.getStatus();
      }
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
      await fs.mkdir(this.authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      const { version } = await fetchLatestBaileysVersion();

      const sock = makeWASocket({
        version,
        auth: state,
        logger: log.child({
          component: 'baileys-socket',
          session: this.sessionKey,
        }) as unknown as Parameters<typeof makeWASocket>[0]['logger'],
        printQRInTerminal: false,
        browser: ['KasWA Finance Bot', 'Chrome', '128.0'],
        markOnlineOnConnect: false,
      });

      this.sock = sock;
      sock.ev.on('creds.update', saveCreds);

      if (this.authMethod === 'pairing' && !sock.authState.creds.registered) {
        setTimeout(async () => {
          try {
            if (!this.sock || this.sock !== sock) return;
            const code = await sock.requestPairingCode(pairingPhone);
            const formattedCode = code.match(/.{1,4}/g)?.join('-') ?? code;
            this.pairingCode = formattedCode;
            this.setStatus('pairing_ready', null);
            log.info(
              { session: this.sessionKey, phone: pairingPhone },
              'WhatsApp Pairing Code generated'
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            log.error({ err, session: this.sessionKey }, 'Failed to request pairing code');
            this.setStatus('disconnected', `Gagal meminta Pairing Code: ${msg}`);
          }
        }, 2500);
      }

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && this.authMethod === 'qr') {
          try {
            if (this.ownerUserId === undefined) {
              qrcodeTerminal.generate(qr, { small: true });
            }
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: { dark: '#0F172A', light: '#FFFFFF' },
            });
            this.setStatus('qr_ready', null);
            log.info({ session: this.sessionKey }, 'WhatsApp QR code ready for scanning');
          } catch (err) {
            log.error({ err, session: this.sessionKey }, 'Failed generating QR data URL');
          }
        }

        if (connection === 'open') {
          this.reconnectAttempts = 0;
          this.qrDataUrl = null;
          this.pairingCode = null;
          this.connectedPhone = normalizePhoneNumber(sock.user?.id ?? '');
          this.connectedName = sock.user?.name ?? null;
          this.setStatus('connected', null);

          if (this.ownerUserId !== undefined && this.connectedPhone) {
            syncUserWhatsAppPhoneIfEmpty(this.ownerUserId, this.connectedPhone);
          }

          log.info(
            {
              session: this.sessionKey,
              phone: this.connectedPhone,
              name: this.connectedName,
            },
            'WhatsApp session connected successfully'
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
            log.info({ session: this.sessionKey }, 'WhatsApp socket disconnected manually');
            return;
          }

          if (isLoggedOut) {
            this.connectedPhone = null;
            this.connectedName = null;
            this.setStatus(
              'logged_out',
              'Sesi WhatsApp telah keluar (loggedOut). Silakan scan ulang QR atau Pairing Code.'
            );
            log.warn({ session: this.sessionKey }, 'WhatsApp session logged out; auto-reconnect halted');
            return;
          }

          this.reconnectAttempts += 1;
          const delayMs = Math.min(3000 * this.reconnectAttempts, 30000);
          this.setStatus(
            'connecting',
            `Koneksi terputus (kode ${statusCode ?? 'unknown'}). Menyambung ulang dalam ${Math.round(delayMs / 1000)} dtk...`
          );
          log.warn(
            { session: this.sessionKey, statusCode, attempt: this.reconnectAttempts, delayMs },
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
      log.error({ err, session: this.sessionKey }, 'Failed starting Baileys socket');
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

      const { senderPhone, isOwnLid } = await this.resolveSenderPhone(sock, msg);
      const botOwnPhone = normalizePhoneNumber(sock.user?.id ?? '');
      const isSelfChat = Boolean(isOwnLid || (botOwnPhone && senderPhone === botOwnPhone));

      let effectivePhone = senderPhone;
      let bypassWhitelist = false;

      if (this.ownerUserId !== undefined) {
        // Multi-tenant per-user WhatsApp session: strictly enforce Superadmin approval & owner isolation
        const owner = getUserById(this.ownerUserId);
        if (!owner || !owner.emailVerified || !owner.adminApproved) {
          log.warn(
            { userId: this.ownerUserId },
            'Disconnecting WhatsApp session because user is no longer approved'
          );
          await this.disconnect();
          return;
        }

        const userSettings = getUserRuntimeSettings(this.ownerUserId);
        const ownerPhone = owner.whatsappPhone || botOwnPhone;

        if (msg.key.fromMe) {
          if (!userSettings.allowSelfChat || !isSelfChat) {
            return;
          }
        } else {
          // Only accept incoming DM on a user's session if it comes from their own registered phone
          if (!ownerPhone || senderPhone !== ownerPhone) {
            return;
          }
        }

        effectivePhone = ownerPhone || senderPhone;
        bypassWhitelist = true;
      } else {
        // Standalone headless CLI mode
        const settings = getRuntimeSettings();
        if (msg.key.fromMe) {
          if (!settings.allowSelfChat || !isSelfChat) {
            return;
          }
        }
        const allowedBySelfChat = Boolean(msg.key.fromMe && settings.allowSelfChat && isSelfChat);
        if (!allowedBySelfChat && !isPhoneAllowed(senderPhone)) {
          log.info(
            { remoteJid, resolvedPhone: senderPhone },
            'Ignoring message from non-whitelisted WhatsApp number'
          );
          return;
        }
        bypassWhitelist = allowedBySelfChat;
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
          session: this.sessionKey,
          userId: this.ownerUserId,
          effectivePhone,
          hasImage: Boolean(imageBuffer),
          textPreview: text.slice(0, 60),
        },
        'Processing incoming WhatsApp message'
      );

      const reply = await processIncomingMessage({
        userId: this.ownerUserId,
        userPhone: effectivePhone,
        text,
        imageBuffer,
        imageMimeType,
        bypassWhitelist,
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
      log.error({ err, session: this.sessionKey }, 'Unhandled error in Baileys messages.upsert');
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
        log.warn({ err, session: this.sessionKey }, 'Socket logout threw error; clearing folder');
      }
      this.sock = null;
    }

    try {
      await fs.rm(this.authDir, { recursive: true, force: true });
    } catch (err) {
      log.warn({ err, authDir: this.authDir }, 'Failed deleting session directory');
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

class WhatsAppMultiSessionManager {
  private readonly userSessions = new Map<number, WhatsAppSessionInstance>();
  private readonly defaultSession = new WhatsAppSessionInstance('default', env.AUTH_SESSION_DIR);

  private getUserAuthDir(userId: number): string {
    return path.join(env.AUTH_SESSION_DIR, `user_${userId}`);
  }

  private getOrCreateUserSession(userId: number): WhatsAppSessionInstance {
    let instance = this.userSessions.get(userId);
    if (!instance) {
      instance = new WhatsAppSessionInstance(
        `user_${userId}`,
        this.getUserAuthDir(userId),
        userId
      );
      this.userSessions.set(userId, instance);
    }
    return instance;
  }

  public getStatusForUser(userId: number): WhatsAppStatusSnapshot {
    const existing = this.userSessions.get(userId);
    if (existing) {
      return existing.getStatus();
    }
    return {
      status: 'disconnected',
      authMethod: env.WHATSAPP_AUTH_METHOD,
      qrDataUrl: null,
      pairingCode: null,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
      reconnectAttempts: 0,
      updatedAt: new Date().toISOString(),
    };
  }

  public isConnectedForUser(userId: number): boolean {
    return this.userSessions.get(userId)?.isConnected() ?? false;
  }

  public async connectForUser(
    userId: number,
    options: ConnectOptions = {}
  ): Promise<WhatsAppStatusSnapshot> {
    const session = this.getOrCreateUserSession(userId);
    return session.connect(options);
  }

  public async disconnectForUser(userId: number): Promise<WhatsAppStatusSnapshot> {
    const session = this.userSessions.get(userId);
    if (!session) {
      return this.getStatusForUser(userId);
    }
    return session.disconnect();
  }

  public async logoutForUser(userId: number): Promise<WhatsAppStatusSnapshot> {
    const session = this.getOrCreateUserSession(userId);
    const snapshot = await session.logout();
    this.userSessions.delete(userId);
    return snapshot;
  }

  public async sendTextMessageForUser(
    userId: number,
    phone: string,
    text: string
  ): Promise<boolean> {
    const session = this.userSessions.get(userId);
    if (!session || !session.isConnected()) {
      return false;
    }
    return session.sendTextMessage(phone, text);
  }

  /**
   * Migrates any legacy single-session root auth_session/creds.json into the first approved
   * user's isolated session directory, then auto-resumes all saved approved user sessions.
   */
  public async autoResumeApprovedUserSessions(): Promise<void> {
    const approvedUsers = getApprovedUsers();
    if (approvedUsers.length === 0) {
      return;
    }

    const legacyCredsPath = path.join(env.AUTH_SESSION_DIR, 'creds.json');
    if (fsSync.existsSync(legacyCredsPath)) {
      const primaryUser = approvedUsers[0];
      const targetDir = this.getUserAuthDir(primaryUser.id);
      if (!fsSync.existsSync(path.join(targetDir, 'creds.json'))) {
        try {
          await fs.mkdir(targetDir, { recursive: true });
          const entries = await fs.readdir(env.AUTH_SESSION_DIR, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.isDirectory() && entry.name.startsWith('user_')) continue;
            await fs.rename(
              path.join(env.AUTH_SESSION_DIR, entry.name),
              path.join(targetDir, entry.name)
            );
          }
          log.info(
            { userId: primaryUser.id, targetDir },
            'Migrated legacy root auth_session into user-scoped session folder'
          );
        } catch (err) {
          log.warn({ err }, 'Failed migrating legacy root auth_session folder');
        }
      }
    }

    for (const user of approvedUsers) {
      const userCreds = path.join(this.getUserAuthDir(user.id), 'creds.json');
      if (fsSync.existsSync(userCreds)) {
        log.info({ userId: user.id }, 'Auto-resuming saved WhatsApp session for approved user');
        void this.connectForUser(user.id, { method: 'qr' });
      }
    }
  }

  // Backward-compatible standalone CLI methods (used by src/bot.ts)
  public getStatus(): WhatsAppStatusSnapshot {
    return this.defaultSession.getStatus();
  }

  public isConnected(): boolean {
    return this.defaultSession.isConnected();
  }

  public connect(options: ConnectOptions = {}): Promise<WhatsAppStatusSnapshot> {
    return this.defaultSession.connect(options);
  }

  public disconnect(): Promise<WhatsAppStatusSnapshot> {
    return this.defaultSession.disconnect();
  }

  public logout(): Promise<WhatsAppStatusSnapshot> {
    return this.defaultSession.logout();
  }

  public sendTextMessage(phone: string, text: string): Promise<boolean> {
    return this.defaultSession.sendTextMessage(phone, text);
  }
}

export const whatsappManager = new WhatsAppMultiSessionManager();
