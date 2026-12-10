import EventEmitter from 'events';
import fs from 'fs';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { fetchValidatedReceiptBuffer } from './media.js';
import { appendLog } from './store.js';

const AUTH_DIR = path.resolve(process.cwd(), '.baileys_auth');
const TMP_AUTH_DIR = '/tmp/.baileys_auth';

class BaileysWhatsAppService extends EventEmitter {
  constructor() {
    super();
    this.sock = null;
    this.status = 'disconnected'; // disconnected | connecting | qr_ready | connected
    this.qrDataUrl = '';
    this.connectedPhone = '';
    this.lastError = '';
    this.manualDisconnect = false;
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    this.isStarting = false;
    this.authDir = AUTH_DIR;
  }

  resolveAuthDir() {
    try {
      if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
      fs.accessSync(AUTH_DIR, fs.constants.W_OK);
      this.authDir = AUTH_DIR;
    } catch {
      if (!fs.existsSync(TMP_AUTH_DIR)) fs.mkdirSync(TMP_AUTH_DIR, { recursive: true });
      this.authDir = TMP_AUTH_DIR;
    }
    return this.authDir;
  }

  hasSavedSession() {
    const dir = this.resolveAuthDir();
    return fs.existsSync(path.join(dir, 'creds.json'));
  }

  isConnected() {
    return this.status === 'connected' && Boolean(this.sock);
  }

  getState() {
    return {
      status: this.status,
      isConnected: this.isConnected(),
      qrDataUrl: this.status === 'qr_ready' ? this.qrDataUrl : '',
      connectedPhone: this.connectedPhone,
      lastError: this.lastError,
      hasSavedSession: this.hasSavedSession(),
    };
  }

  clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  async initIfSavedSession() {
    if (this.hasSavedSession() && !this.manualDisconnect) {
      await this.connect().catch((err) => {
        this.lastError = err.message;
      });
    }
  }

  async connect() {
    if (this.isStarting || this.status === 'connected') return;
    this.isStarting = true;
    this.manualDisconnect = false;
    this.lastError = '';
    this.qrDataUrl = '';
    this.status = 'connecting';
    this.clearTimers();

    this.watchdogTimer = setTimeout(() => {
      if (this.status === 'connecting') {
        this.lastError = 'انتهت مهلة الاتصال؛ جارٍ إعادة المحاولة';
        this.status = 'disconnected';
        this.isStarting = false;
        if (!this.manualDisconnect) {
          this.scheduleReconnect(3000);
        }
      }
    }, 35_000);

    try {
      const authDir = this.resolveAuthDir();
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      let version;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        version = undefined;
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['Khaled Al-Saleh Market', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        connectTimeoutMs: 25_000,
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
            this.status = 'qr_ready';
            this.clearTimers();
            appendLog('info', 'whatsapp_qr_ready');
          } catch (err) {
            this.lastError = err.message;
          }
        }

        if (connection === 'open') {
          this.clearTimers();
          this.status = 'connected';
          this.qrDataUrl = '';
          this.lastError = '';
          this.isStarting = false;
          const jid = sock.user?.id || '';
          this.connectedPhone = jid.split(':')[0].split('@')[0] || '';
          appendLog('info', 'whatsapp_connected', { phone: this.connectedPhone });
          this.emit('ready');
        }

        if (connection === 'close') {
          this.clearTimers();
          this.isStarting = false;
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const errorMessage = lastDisconnect?.error?.message || 'تم قطع اتصال واتساب';
          const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
          const isStreamRestart = statusCode === DisconnectReason.restartRequired || statusCode === 515;

          this.sock = null;
          this.qrDataUrl = '';

          if (isLoggedOut) {
            this.status = 'disconnected';
            this.connectedPhone = '';
            this.lastError = 'تم تسجيل الخروج من جلسة واتساب. يرجى مسح رمز QR من جديد.';
            appendLog('warn', 'whatsapp_logged_out');
            try {
              fs.rmSync(this.authDir, { recursive: true, force: true });
            } catch {
              // Ignored
            }
            return;
          }

          if (this.manualDisconnect) {
            this.status = 'disconnected';
            return;
          }

          this.status = 'disconnected';
          this.lastError = isStreamRestart ? 'إعادة تشغيل بث واتساب...' : errorMessage;
          appendLog('warn', 'whatsapp_disconnected', { statusCode, error: errorMessage });
          this.scheduleReconnect(isStreamRestart ? 1200 : 3500);
        }
      });
    } catch (err) {
      this.clearTimers();
      this.isStarting = false;
      this.status = 'disconnected';
      this.lastError = err.message;
      appendLog('error', 'whatsapp_connect_error', { error: err.message });
    }
  }

  scheduleReconnect(delayMs = 3000) {
    if (this.manualDisconnect || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualDisconnect) {
        void this.connect();
      }
    }, delayMs);
  }

  async disconnect() {
    this.manualDisconnect = true;
    this.clearTimers();
    this.isStarting = false;
    this.qrDataUrl = '';
    this.status = 'disconnected';
    if (this.sock) {
      try {
        this.sock.end(new Error('Manual disconnect'));
      } catch {
        // Ignored
      }
      this.sock = null;
    }
    appendLog('info', 'whatsapp_manual_disconnect');
  }

  async logout() {
    this.manualDisconnect = true;
    this.clearTimers();
    this.isStarting = false;
    this.qrDataUrl = '';
    this.connectedPhone = '';
    this.status = 'disconnected';
    if (this.sock) {
      try {
        await this.sock.logout();
      } catch {
        // Ignored
      }
      this.sock = null;
    }
    try {
      fs.rmSync(this.resolveAuthDir(), { recursive: true, force: true });
    } catch {
      // Ignored
    }
    appendLog('info', 'whatsapp_session_cleared');
  }

  async sendOrderMessage(recipientJid, text, receiptUrl = '') {
    if (!this.isConnected()) {
      throw new Error('WhatsApp is not connected');
    }

    let targetJid = recipientJid;
    try {
      const check = await this.sock.onWhatsApp(recipientJid);
      if (Array.isArray(check) && check[0]?.exists && check[0]?.jid) {
        targetJid = check[0].jid;
      }
    } catch {
      // Proceed with normalized JID if lookup fails
    }

    let media = null;
    if (receiptUrl && String(receiptUrl).trim()) {
      try {
        media = await fetchValidatedReceiptBuffer(receiptUrl);
      } catch (err) {
        appendLog('warn', 'whatsapp_receipt_media_skipped', { error: err.message });
      }
    }

    let sentMsg;
    if (media) {
      sentMsg = await this.sock.sendMessage(targetJid, {
        image: media.buffer,
        mimetype: media.mimeType,
        caption: text,
      });
    } else {
      sentMsg = await this.sock.sendMessage(targetJid, { text });
    }

    return {
      messageId: sentMsg?.key?.id || '',
      resolvedJid: targetJid,
    };
  }
}

export const whatsappService = new BaileysWhatsAppService();
