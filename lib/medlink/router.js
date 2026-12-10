import crypto from 'crypto';
import express from 'express';
import { formatArabicOrderMessage } from './formatter.js';
import { isDataImageUrl, validateReceiptUrlSafety } from './media.js';
import { toWhatsAppJid } from './phone.js';
import { queueWorker } from './queue.js';
import {
  appendLog,
  enqueueOrder,
  getAppConfig,
  getLogs,
  getQueueStats,
  getWebhookSecretHash,
  listQueueOrders,
  retryOrderNow,
  setWebhookSecretHash,
  updateAppConfig,
} from './store.js';
import { configUpdateSchema, incomingOrderSchema, testMessageSchema } from './validation.js';
import { whatsappService } from './whatsapp.js';

function timingSafeHexEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export async function acceptOrderIntoQueue(rawBody) {
  const parsed = incomingOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      status: 400,
      body: { error: firstIssue?.message || 'بيانات الطلب غير صالحة' },
    };
  }

  const order = parsed.data;
  if (order.paymentReceiptUrl && !isDataImageUrl(order.paymentReceiptUrl)) {
    try {
      await validateReceiptUrlSafety(order.paymentReceiptUrl);
    } catch (err) {
      return { status: 400, body: { error: err.message } };
    }
  }

  const formattedMessage = formatArabicOrderMessage(order);
  const { created, order: queued } = enqueueOrder({
    orderId: order.orderId,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    totalAmount: order.totalAmount,
    currency: order.currency,
    formattedMessage,
    paymentReceiptUrl: order.paymentReceiptUrl,
  });

  if (!created) {
    return {
      status: 409,
      body: { error: 'رقم الطلب مسجل مسبقاً في طابور الإرسال', orderId: queued.orderId },
    };
  }

  appendLog('info', 'order_enqueued', { orderId: queued.orderId, hasReceipt: queued.hasReceipt });
  void queueWorker.trigger();

  return {
    status: 202,
    body: { ok: true, orderId: queued.orderId, status: queued.status },
  };
}

export function createMedlinkRouter({ requireChefAuth, internalBridgeToken }) {
  const router = express.Router();

  const requireWebhookOrChef = (req, res, next) => {
    const bridgeHeader = req.get('X-Internal-Bridge');
    if (bridgeHeader && timingSafeHexEqual(bridgeHeader, internalBridgeToken)) {
      return next();
    }

    const secretHeader = req.get('X-Webhook-Secret');
    const savedHash = getWebhookSecretHash();
    if (secretHeader && savedHash) {
      const incomingHash = crypto.createHash('sha256').update(secretHeader).digest('hex');
      if (timingSafeHexEqual(incomingHash, savedHash)) {
        return next();
      }
    }

    return requireChefAuth(req, res, next);
  };

  router.post('/orders', requireWebhookOrChef, async (req, res) => {
    try {
      const result = await acceptOrderIntoQueue(req.body);
      res.status(result.status).json(result.body);
    } catch (err) {
      res.status(500).json({ error: err.message || 'خطأ داخلي في طابور الواتساب' });
    }
  });

  router.get('/status', requireChefAuth, (_req, res) => {
    const config = getAppConfig();
    let targetJid = '';
    try {
      targetJid = toWhatsAppJid(config.recipientNumber, config.defaultCountryCode);
    } catch {
      targetJid = '';
    }

    res.json({
      whatsapp: whatsappService.getState(),
      config: {
        ...config,
        targetJid,
        hasWebhookSecret: Boolean(getWebhookSecretHash()),
      },
      stats: getQueueStats(),
      logs: getLogs(),
    });
  });

  router.get('/orders', requireChefAuth, (req, res) => {
    const status = String(req.query.status || 'all');
    const search = String(req.query.search || '');
    res.json({
      orders: listQueueOrders({ status, search }),
      stats: getQueueStats(),
    });
  });

  router.post('/orders/:orderId/retry', requireChefAuth, (req, res) => {
    const order = retryOrderNow(req.params.orderId);
    if (!order) {
      return res.status(404).json({ error: 'الطلب غير موجود في سجل الواتساب' });
    }
    appendLog('info', 'order_manual_retry', { orderId: order.orderId });
    void queueWorker.trigger();
    res.json({ ok: true, order });
  });

  router.post('/connect', requireChefAuth, async (_req, res) => {
    void whatsappService.connect();
    res.json({ ok: true, whatsapp: whatsappService.getState() });
  });

  router.post('/disconnect', requireChefAuth, async (_req, res) => {
    await whatsappService.disconnect();
    res.json({ ok: true, whatsapp: whatsappService.getState() });
  });

  router.post('/logout', requireChefAuth, async (_req, res) => {
    await whatsappService.logout();
    res.json({ ok: true, whatsapp: whatsappService.getState() });
  });

  router.post('/config', requireChefAuth, (req, res) => {
    const parsed = configUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    }
    const updated = updateAppConfig(parsed.data);
    let targetJid = '';
    try {
      targetJid = toWhatsAppJid(updated.recipientNumber, updated.defaultCountryCode);
    } catch {
      targetJid = '';
    }
    appendLog('info', 'config_updated', { recipient: updated.recipientNumber });
    res.json({ ok: true, config: { ...updated, targetJid } });
  });

  router.post('/test', requireChefAuth, async (req, res) => {
    if (!whatsappService.isConnected()) {
      return res.status(400).json({ error: 'واتساب غير متصل حالياً. يرجى ربط الحساب أولاً.' });
    }
    const parsed = testMessageSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'صيغة الرسالة الاختبارية غير صالحة' });
    }

    try {
      const config = getAppConfig();
      const targetJid = toWhatsAppJid(config.recipientNumber, config.defaultCountryCode);
      const text =
        parsed.data.mode === 'text' && parsed.data.message
          ? parsed.data.message
          : formatArabicOrderMessage({
              orderId: 'TEST-1000',
              customerName: 'عميل تجريبي',
              customerPhone: '0123456789',
              deliveryAddress: 'استلام من الفرع',
              items: [{ name: 'خيار طازج (اختبار)', quantity: 2, price: 20 }],
              subtotal: 40,
              deliveryFee: 0,
              totalAmount: 40,
              currency: 'ج.م',
              customerNotes: 'رسالة اختبار فورية من لوحة ربط الواتساب',
              paymentMethod: 'إنستا باي',
              walletName: 'InstaPay',
              transferReference: '0123456789',
            });

      const result = await whatsappService.sendOrderMessage(targetJid, text, '');
      appendLog('info', 'test_message_sent', { targetJid: result.resolvedJid });
      res.json({ ok: true, ...result });
    } catch (err) {
      appendLog('error', 'test_message_failed', { error: err.message });
      res.status(500).json({ error: err.message || 'فشل إرسال الرسالة التجريبية' });
    }
  });

  router.post('/webhook-secret', requireChefAuth, (_req, res) => {
    const rawSecret = `mlk_${crypto.randomBytes(24).toString('hex')}`;
    const hash = crypto.createHash('sha256').update(rawSecret).digest('hex');
    setWebhookSecretHash(hash);
    appendLog('info', 'webhook_secret_rotated');
    res.json({ ok: true, secret: rawSecret });
  });

  return router;
}
