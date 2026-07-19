import { readJson, writeJson, now } from '../db.js';
import { newOrderId, newOrderReference, newPublicToken } from '../ids.js';
import { assertCents } from '../money.js';
import { validateUsername } from '../username.js';
import { renderCommands } from '../commands.js';
import {
  PAYMENT, FULFILLMENT, assertPaymentTransition, assertFulfillmentTransition, StateError,
} from '../states.js';
import { config } from '../config.js';
import { log } from '../logger.js';
import { randomUUID } from 'node:crypto';

export class PublicError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'PublicError';
    this.public = true;
    this.status = status;
  }
}

export function snapshotPackage(pkg) {
  return {
    id: pkg.id,
    slug: pkg.slug,
    name: pkg.name,
    price_cents: pkg.price_cents,
    currency: pkg.currency,
    purchase_type: pkg.purchase_type,
    duration_days: pkg.duration_days,
    player_requirement: pkg.player_requirement,
    commands: readJson(pkg.commands, []),
    reversal_commands: readJson(pkg.reversal_commands, []),
  };
}

/**
 * Create the internal pending order for a checkout. Price, currency, and
 * commands come exclusively from the packages table — nothing the browser
 * sends about the package is trusted beyond its slug.
 */
export async function createCheckoutOrder(db, {
  packageSlug, username, edition = 'java', quantity = 1, provider, ip, userAgent,
}) {
  if (provider !== 'paypal' && provider !== 'stripe' && provider !== 'manual') {
    throw new PublicError('Unknown payment provider');
  }
  const validated = validateUsername(username, edition);

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw new PublicError('Invalid quantity');

  const pkg = await db('packages').where({ slug: String(packageSlug || ''), active: true }).first();
  if (!pkg) throw new PublicError('Package not found', 404);
  if (qty > pkg.max_quantity) throw new PublicError(`Maximum quantity for this package is ${pkg.max_quantity}`);

  assertCents(pkg.price_cents, 'package price');
  const amountCents = pkg.price_cents * qty;
  const ts = now();

  const order = {
    id: newOrderId(),
    reference: newOrderReference(),
    public_token: newPublicToken(),
    provider,
    username: validated.display,
    username_normalized: validated.normalized,
    edition: validated.edition,
    package_id: pkg.id,
    package_snapshot: writeJson(snapshotPackage(pkg)),
    amount_cents: amountCents,
    currency: pkg.currency,
    quantity: qty,
    payment_status: PAYMENT.CREATED,
    fulfillment_status: FULFILLMENT.NOT_READY,
    needs_review: false,
    ip: ip ? String(ip).slice(0, 64) : null,
    user_agent: userAgent ? String(userAgent).slice(0, 300) : null,
    created_at: ts,
    updated_at: ts,
  };

  await db.transaction(async (trx) => {
    let customer = await trx('customers').where({ username_normalized: validated.normalized }).first();
    if (!customer) {
      const inserted = await trx('customers')
        .insert({
          username_entered: validated.display,
          username_normalized: validated.normalized,
          edition: validated.edition,
          created_at: ts,
          updated_at: ts,
        })
        .returning('id');
      order.customer_id = typeof inserted[0] === 'object' ? inserted[0].id : inserted[0];
    } else {
      order.customer_id = customer.id;
    }
    await trx('orders').insert(order);
  });

  log.info('order.created', { orderId: order.id, reference: order.reference, provider, packageSlug: pkg.slug, amountCents });
  return { order, pkg };
}

/**
 * Transition an order to PAID and enqueue exactly one fulfillment job.
 * MUST be called inside a transaction that has already row-locked the order.
 * Duplicate calls (webhook retries, capture + webhook races) are no-ops.
 * Amount/currency mismatches push the order to manual review instead.
 */
export async function markOrderPaid(trx, order, {
  amountCents, currency, providerFields = {}, email = null,
}) {
  if (order.payment_status === PAYMENT.PAID) return { changed: false };
  if ([PAYMENT.REFUNDED, PAYMENT.PARTIALLY_REFUNDED, PAYMENT.DISPUTED, PAYMENT.CHARGEBACK].includes(order.payment_status)) {
    return { changed: false };
  }

  const ts = now();

  if (amountCents !== order.amount_cents || (currency || '').toUpperCase() !== order.currency) {
    await trx('orders').where({ id: order.id }).update({
      needs_review: true,
      failure_reason: `Amount mismatch: expected ${order.amount_cents} ${order.currency}, provider reported ${amountCents} ${currency}`,
      updated_at: ts,
      ...providerFields,
    });
    log.warn('order.amount_mismatch', { orderId: order.id, expected: order.amount_cents, got: amountCents, currency });
    return { changed: true, review: true };
  }

  assertPaymentTransition(order.payment_status, PAYMENT.PAID);
  assertFulfillmentTransition(order.fulfillment_status, FULFILLMENT.QUEUED);

  const snapshot = readJson(order.package_snapshot, {});
  let commands;
  try {
    commands = renderCommands(snapshot.commands || [], {
      player: order.username,
      uuid: order.java_uuid || undefined,
      orderId: order.reference,
      packageId: String(snapshot.id ?? order.package_id),
      quantity: String(order.quantity),
      amount: String(order.amount_cents),
    });
  } catch (err) {
    await trx('orders').where({ id: order.id }).update({
      payment_status: PAYMENT.PAID,
      fulfillment_status: FULFILLMENT.REQUIRES_REVIEW,
      needs_review: true,
      failure_reason: `Command rendering failed: ${err.message}`,
      paid_at: ts,
      updated_at: ts,
      ...providerFields,
    });
    log.error('order.command_render_failed', { orderId: order.id, error: err.message });
    return { changed: true, review: true };
  }

  // Repeat single-quantity commands for quantity purchases where the command
  // itself does not consume {quantity}.
  const usesQuantity = (snapshot.commands || []).some((c) => c.includes('{quantity}'));
  const finalCommands = usesQuantity || order.quantity === 1
    ? commands
    : Array.from({ length: order.quantity }, () => commands).flat();

  const requirement = snapshot.player_requirement || 'OFFLINE_ALLOWED';
  const expiresAt = requirement === 'ONLINE_REQUIRED'
    ? new Date(Date.now() + config.fulfillment.onlineRequiredExpiryDays * 86400_000).toISOString()
    : null;

  await trx('orders').where({ id: order.id }).update({
    payment_status: PAYMENT.PAID,
    fulfillment_status: FULFILLMENT.QUEUED,
    paid_at: ts,
    updated_at: ts,
    ...providerFields,
  });

  if (email) {
    await trx('customers').where({ id: order.customer_id }).update({ email: String(email).slice(0, 320), updated_at: ts });
  }

  // unique(order_id, kind) makes double-insertion impossible even if two
  // provider callbacks race past the status check.
  try {
    await trx('fulfillment_jobs').insert({
      id: randomUUID(),
      order_id: order.id,
      package_id: order.package_id,
      kind: 'delivery',
      server_id: config.fulfillment.defaultServerId,
      commands: writeJson(finalCommands),
      player_requirement: requirement,
      username: order.username,
      status: FULFILLMENT.QUEUED,
      attempt_count: 0,
      available_at: ts,
      expires_at: expiresAt,
      created_at: ts,
      updated_at: ts,
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    log.warn('order.job_already_exists', { orderId: order.id });
  }

  log.info('order.paid', { orderId: order.id, reference: order.reference });
  return { changed: true };
}

export function isUniqueViolation(err) {
  const msg = String(err?.message || '');
  return (
    err?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    err?.code === '23505' || // postgres
    err?.code === 'ER_DUP_ENTRY' || // mysql
    /UNIQUE constraint failed|duplicate key|Duplicate entry/i.test(msg)
  );
}

/** Record payment failure/cancellation coming from a provider. */
export async function markOrderFailed(trx, order, reason, status = PAYMENT.FAILED) {
  if (order.payment_status === status) return false;
  try {
    assertPaymentTransition(order.payment_status, status);
  } catch (err) {
    if (err instanceof StateError) {
      log.warn('order.failure_ignored', { orderId: order.id, from: order.payment_status, to: status });
      return false;
    }
    throw err;
  }
  await trx('orders').where({ id: order.id }).update({
    payment_status: status,
    failure_reason: String(reason || '').slice(0, 1000),
    updated_at: now(),
  });
  return true;
}

/**
 * Record a refund / dispute / chargeback. Never runs reversal commands here —
 * reversals require explicit admin approval (see admin routes).
 */
export async function recordRefundEvent(trx, order, {
  provider, providerRefundId, kind, amountCents = null, currency = null, notes = null,
}) {
  const ts = now();
  try {
    await trx('refunds').insert({
      order_id: order.id,
      provider,
      provider_refund_id: providerRefundId || null,
      kind,
      amount_cents: amountCents,
      currency: currency ? currency.toUpperCase() : null,
      status: 'needs_review',
      notes,
      created_at: ts,
      updated_at: ts,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return false; // duplicate webhook delivery
    throw err;
  }

  let newStatus = null;
  if (kind === 'refund') newStatus = PAYMENT.REFUNDED;
  else if (kind === 'partial_refund') newStatus = PAYMENT.PARTIALLY_REFUNDED;
  else if (kind === 'dispute') newStatus = PAYMENT.DISPUTED;
  else if (kind === 'chargeback') newStatus = PAYMENT.CHARGEBACK;

  const update = { needs_review: true, refund_status: 'REFUND_RECORDED', updated_at: ts };
  if (newStatus) {
    try {
      if (assertPaymentTransition(order.payment_status, newStatus)) {
        update.payment_status = newStatus;
        if (newStatus === PAYMENT.REFUNDED || newStatus === PAYMENT.PARTIALLY_REFUNDED) update.refunded_at = ts;
      }
    } catch {
      // e.g. refund webhook for an order we never saw paid — keep for review
    }
  }
  await trx('orders').where({ id: order.id }).update(update);
  log.warn('order.refund_recorded', { orderId: order.id, kind, provider, amountCents });
  return true;
}

/** Public order view — never leaks provider payloads or internal ids. */
export function publicOrderView(order, statusLabel) {
  const snapshot = readJson(order.package_snapshot, {});
  return {
    reference: order.reference,
    status: statusLabel,
    paymentStatus: order.payment_status,
    packageName: snapshot.name || 'Package',
    quantity: order.quantity,
    username: order.username,
    amountCents: order.amount_cents,
    currency: order.currency,
    createdAt: order.created_at,
  };
}
