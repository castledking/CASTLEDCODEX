import { readJson, writeJson, now } from '../db.js';
import { decimalStringToCents } from '../money.js';
import {
  markOrderPaid, markOrderFailed, recordRefundEvent, isUniqueViolation,
} from './orders.js';
import { PAYMENT } from '../states.js';
import { log } from '../logger.js';

/**
 * Webhook handling is split in two phases:
 *  1. receive: verify signature, extract a minimal normalized "action"
 *     (ids + amounts only, never the raw payload), insert payment_events with
 *     a unique (provider, event id). Duplicates are acknowledged and dropped.
 *  2. process: a separate pass walks 'received' events inside transactions
 *     and applies them to the order state machine. Fulfillment commands are
 *     never run inside the webhook request.
 */

/** Normalize a verified PayPal webhook event into a minimal action. */
export function extractPayPalAction(event) {
  const type = event?.event_type || '';
  const res = event?.resource || {};
  const base = { provider: 'paypal', eventType: type };

  if (type === 'PAYMENT.CAPTURE.COMPLETED') {
    return {
      ...base,
      action: 'paid',
      orderId: res.custom_id || null,
      captureId: res.id || null,
      amountCents: res.amount?.value ? decimalStringToCents(res.amount.value) : null,
      currency: res.amount?.currency_code || null,
      payerEmail: null,
    };
  }
  if (type === 'PAYMENT.CAPTURE.DENIED' || type === 'PAYMENT.CAPTURE.DECLINED') {
    return { ...base, action: 'failed', orderId: res.custom_id || null, reason: 'PayPal capture denied' };
  }
  if (type === 'PAYMENT.CAPTURE.REFUNDED' || type === 'PAYMENT.CAPTURE.REVERSED') {
    return {
      ...base,
      action: 'refund',
      orderId: res.custom_id || null,
      refundId: res.id || null,
      amountCents: res.amount?.value ? decimalStringToCents(res.amount.value) : null,
      currency: res.amount?.currency_code || null,
      kindHint: type === 'PAYMENT.CAPTURE.REVERSED' ? 'chargeback' : 'refund',
    };
  }
  if (type === 'CUSTOMER.DISPUTE.CREATED') {
    const disputed = Array.isArray(res.disputed_transactions) ? res.disputed_transactions[0] : null;
    return {
      ...base,
      action: 'dispute',
      captureId: disputed?.seller_transaction_id || null,
      refundId: res.dispute_id || null,
    };
  }
  if (type === 'CHECKOUT.ORDER.APPROVED') {
    return { ...base, action: 'approved', paypalOrderId: res.id || null, orderId: res.purchase_units?.[0]?.custom_id || null };
  }
  return { ...base, action: 'ignore' };
}

/** Normalize a verified Stripe event into a minimal action. */
export function extractStripeAction(event) {
  const type = event?.type || '';
  const obj = event?.data?.object || {};
  const base = { provider: 'stripe', eventType: type };

  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    return {
      ...base,
      action: obj.payment_status === 'paid' ? 'paid' : 'pending',
      orderId: obj.metadata?.order_id || null,
      sessionId: obj.id || null,
      paymentIntentId: typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
      amountCents: Number.isInteger(obj.amount_total) ? obj.amount_total : null,
      currency: obj.currency ? obj.currency.toUpperCase() : null,
      payerEmail: obj.customer_details?.email || null,
    };
  }
  if (type === 'checkout.session.async_payment_failed' || type === 'checkout.session.expired') {
    return {
      ...base,
      action: type === 'checkout.session.expired' ? 'canceled' : 'failed',
      orderId: obj.metadata?.order_id || null,
      reason: `Stripe ${type}`,
    };
  }
  if (type === 'charge.refunded' || type === 'refund.created') {
    const charge = type === 'refund.created' ? obj.charge : obj.id;
    return {
      ...base,
      action: 'refund',
      paymentIntentId: typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
      chargeId: typeof charge === 'string' ? charge : null,
      refundId: type === 'refund.created' ? obj.id : (obj.refunds?.data?.[0]?.id || `charge-refund-${obj.id}`),
      amountCents: Number.isInteger(obj.amount_refunded) ? obj.amount_refunded
        : (Number.isInteger(obj.amount) ? obj.amount : null),
      currency: obj.currency ? obj.currency.toUpperCase() : null,
      kindHint: 'refund',
    };
  }
  if (type === 'charge.dispute.created') {
    return {
      ...base,
      action: 'dispute',
      chargeId: typeof obj.charge === 'string' ? obj.charge : null,
      paymentIntentId: typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
      refundId: obj.id || null,
    };
  }
  return { ...base, action: 'ignore' };
}

/**
 * Persist a webhook event. Returns { duplicate, id }.
 * Unique (provider, provider_event_id) guarantees idempotency.
 */
export async function recordEvent(db, { provider, providerEventId, eventType, signatureValid, action }) {
  if (!providerEventId) return { duplicate: false, invalid: true };
  try {
    const inserted = await db('payment_events').insert({
      provider,
      provider_event_id: String(providerEventId).slice(0, 200),
      event_type: String(eventType || 'unknown').slice(0, 100),
      signature_valid: !!signatureValid,
      status: signatureValid ? (action?.action === 'ignore' ? 'skipped' : 'received') : 'failed',
      summary: writeJson(action || null),
      error: signatureValid ? null : 'signature verification failed',
      received_at: now(),
      processed_at: signatureValid && action?.action !== 'ignore' ? null : now(),
    }).returning('id');
    const id = typeof inserted[0] === 'object' ? inserted[0].id : inserted[0];
    return { duplicate: false, id };
  } catch (err) {
    if (isUniqueViolation(err)) return { duplicate: true };
    throw err;
  }
}

async function findOrderForAction(trx, action) {
  if (action.orderId) {
    const byId = await trx('orders').where({ id: action.orderId }).first();
    if (byId) return byId;
  }
  if (action.sessionId) {
    const bySession = await trx('orders').where({ provider_session_id: action.sessionId }).first();
    if (bySession) return bySession;
  }
  if (action.captureId) {
    const byCapture = await trx('orders').where({ provider_capture_id: action.captureId }).first();
    if (byCapture) return byCapture;
  }
  if (action.paymentIntentId) {
    const byIntent = await trx('orders').where({ provider_payment_id: action.paymentIntentId }).first();
    if (byIntent) return byIntent;
  }
  return null;
}

/** Apply one recorded event to the order state machine. */
export async function processEventRow(db, eventRow) {
  const action = readJson(eventRow.summary, null);
  const finish = (status, error = null, orderId = null) =>
    db('payment_events').where({ id: eventRow.id }).update({
      status, error, order_id: orderId, processed_at: now(),
    });

  if (!action || action.action === 'ignore') return finish('skipped');

  try {
    let outcome = 'processed';
    let orderId = null;
    await db.transaction(async (trx) => {
      const order = await findOrderForAction(trx, action);
      if (!order) { outcome = 'skipped'; return; }
      orderId = order.id;

      if (action.action === 'paid') {
        const providerFields = {};
        if (action.captureId) providerFields.provider_capture_id = action.captureId;
        if (action.paymentIntentId) providerFields.provider_payment_id = action.paymentIntentId;
        await markOrderPaid(trx, order, {
          amountCents: action.amountCents,
          currency: action.currency,
          providerFields,
          email: action.payerEmail || null,
        });
      } else if (action.action === 'pending') {
        if (order.payment_status === PAYMENT.CREATED) {
          await trx('orders').where({ id: order.id }).update({
            payment_status: PAYMENT.PENDING,
            provider_payment_id: action.paymentIntentId || order.provider_payment_id,
            updated_at: now(),
          });
        }
      } else if (action.action === 'failed' || action.action === 'canceled') {
        await markOrderFailed(trx, order, action.reason, action.action === 'canceled' ? PAYMENT.CANCELED : PAYMENT.FAILED);
      } else if (action.action === 'refund') {
        const kind = action.kindHint === 'chargeback' ? 'chargeback'
          : (action.amountCents != null && action.amountCents < order.amount_cents ? 'partial_refund' : 'refund');
        await recordRefundEvent(trx, order, {
          provider: action.provider,
          providerRefundId: action.refundId,
          kind,
          amountCents: action.amountCents,
          currency: action.currency,
          notes: `Recorded from ${action.eventType}`,
        });
      } else if (action.action === 'dispute') {
        await recordRefundEvent(trx, order, {
          provider: action.provider,
          providerRefundId: action.refundId,
          kind: 'dispute',
          notes: `Recorded from ${action.eventType}`,
        });
      } else if (action.action === 'approved') {
        // Informational: browser-side capture is expected to follow.
        outcome = 'skipped';
      }
    });
    return finish(outcome, null, orderId);
  } catch (err) {
    log.error('event.process_failed', { eventId: eventRow.id, provider: eventRow.provider, error: err.message });
    return finish('failed', String(err.message).slice(0, 500));
  }
}

/** Process all pending events (called after webhook receipt and by a sweeper). */
export async function processPendingEvents(db) {
  const rows = await db('payment_events').where({ status: 'received' }).orderBy('id', 'asc').limit(50);
  for (const row of rows) {
    await processEventRow(db, row);
  }
  return rows.length;
}
