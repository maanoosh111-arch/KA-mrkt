import { toWhatsAppJid } from './phone.js';
import {
  appendLog,
  claimOrderForSending,
  getAppConfig,
  getNextDueOrder,
  markOrderRetryOrFail,
  markOrderSent,
  recoverInterruptedSendingOrders,
  releaseOrderWithoutAttemptPenalty,
} from './store.js';
import { whatsappService } from './whatsapp.js';

const RETRY_DELAYS_MS = [10_000, 30_000, 90_000, 270_000];
const POLL_INTERVAL_MS = 2500;
const BURST_PACING_MS = 300;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class NotificationQueueWorker {
  constructor() {
    this.timer = null;
    this.processing = false;
  }

  start() {
    const recovered = recoverInterruptedSendingOrders();
    if (recovered > 0) {
      appendLog('warn', 'queue_recovered_interrupted_orders', { count: recovered });
    }

    whatsappService.on('ready', () => {
      void this.trigger();
    });

    if (!this.timer) {
      this.timer = setInterval(() => {
        void this.trigger();
      }, POLL_INTERVAL_MS);
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async trigger() {
    if (this.processing) return;
    if (!whatsappService.isConnected()) return;

    this.processing = true;
    try {
      while (whatsappService.isConnected()) {
        const nextOrder = getNextDueOrder(Date.now());
        if (!nextOrder) break;

        const claimed = claimOrderForSending(nextOrder.orderId);
        if (!claimed) continue;

        const attemptNumber = nextOrder.attempts + 1;
        appendLog('info', 'queue_dispatch_attempt', {
          orderId: nextOrder.orderId,
          attempt: attemptNumber,
        });

        try {
          const config = getAppConfig();
          const recipientJid = toWhatsAppJid(config.recipientNumber, config.defaultCountryCode);
          const result = await whatsappService.sendOrderMessage(
            recipientJid,
            nextOrder.formattedMessage,
            nextOrder.paymentReceiptUrl,
          );
          markOrderSent(nextOrder.orderId, result.messageId, result.resolvedJid);
          appendLog('info', 'queue_dispatch_sent', {
            orderId: nextOrder.orderId,
            messageId: result.messageId,
          });
          await sleep(BURST_PACING_MS);
        } catch (err) {
          const errorMessage = err?.message || 'Unknown WhatsApp send error';
          if (!whatsappService.isConnected()) {
            releaseOrderWithoutAttemptPenalty(
              nextOrder.orderId,
              'تم قطع اتصال واتساب قبل الإرسال؛ بانتظار إعادة الاتصال',
            );
            appendLog('warn', 'queue_paused_disconnected', { orderId: nextOrder.orderId });
            break;
          }

          if (attemptNumber >= nextOrder.maxAttempts) {
            markOrderRetryOrFail(nextOrder.orderId, 'failed', null, errorMessage);
            appendLog('error', 'queue_dispatch_failed', {
              orderId: nextOrder.orderId,
              attempt: attemptNumber,
              error: errorMessage,
            });
          } else {
            const backoffMs = RETRY_DELAYS_MS[Math.min(attemptNumber - 1, RETRY_DELAYS_MS.length - 1)];
            markOrderRetryOrFail(nextOrder.orderId, 'pending', Date.now() + backoffMs, errorMessage);
            appendLog('warn', 'queue_retry_scheduled', {
              orderId: nextOrder.orderId,
              attempt: attemptNumber,
              retryInMs: backoffMs,
              error: errorMessage,
            });
          }
        }
      }
    } finally {
      this.processing = false;
    }
  }
}

export const queueWorker = new NotificationQueueWorker();
