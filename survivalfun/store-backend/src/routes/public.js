import { Router, json } from 'express';
import { readJson, now } from '../db.js';
import { config } from '../config.js';
import { rateLimit } from '../middleware.js';
import {
  createCheckoutOrder, markOrderPaid, markOrderFailed, PublicError, publicOrderView,
} from '../services/orders.js';
import { publicStatus, PAYMENT } from '../states.js';
import { decimalStringToCents } from '../money.js';
import { tryResolveJavaUuid } from '../username.js';
import { log } from '../logger.js';

/**
 * Public storefront API. Prices, package data, and commands are always loaded
 * from the database — nothing price-related from the browser is trusted.
 */
export function publicRoutes({ db, paypal, stripe }) {
  const router = Router();
  router.use(json({ limit: '16kb' }));

  const checkoutLimiter = rateLimit({ windowMs: 60_000, max: 10 });
  const lookupLimiter = rateLimit({ windowMs: 60_000, max: 60 });

  router.get('/health', async (req, res) => {
    try {
      await db.raw('select 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  /** Publishable configuration only. Secrets never appear here. */
  router.get('/config', (req, res) => {
    res.json({
      currency: config.store.currency,
      paypal: config.paypal.clientId
        ? { clientId: config.paypal.clientId, environment: config.paypal.environment }
        : null,
      stripe: config.stripe.publishableKey ? { enabled: true } : null,
      supportUrl: config.store.supportUrl,
      bedrockPrefix: config.username.bedrockPrefix,
      testMode: config.paypal.environment !== 'live' || config.stripe.secretKey.startsWith('sk_test'),
    });
  });

  router.get('/catalog', async (req, res, next) => {
    try {
      const categories = await db('package_categories').where({ active: true }).orderBy('sort_order', 'asc');
      const packages = await db('packages').where({ active: true }).orderBy('sort_order', 'asc');
      res.json({
        categories: categories.map((c) => ({
          id: c.id, name: c.name, slug: c.slug, description: c.description,
        })),
        packages: packages.map((p) => ({
          slug: p.slug,
          name: p.name,
          shortDescription: p.short_description,
          fullDescription: p.full_description,
          categoryId: p.category_id,
          priceCents: p.price_cents,
          originalPriceCents: p.original_price_cents,
          currency: p.currency,
          featured: !!p.featured,
          image: p.image,
          purchaseType: p.purchase_type,
          durationDays: p.duration_days,
          playerRequirement: p.player_requirement,
          maxQuantity: p.max_quantity,
          benefits: readJson(p.benefits, []),
        })),
      });
    } catch (err) { next(err); }
  });

  /** Step 1 (PayPal): create internal order + PayPal order. */
  router.post('/checkout/paypal/create-order', checkoutLimiter, async (req, res, next) => {
    try {
      if (!config.paypal.clientId) throw new PublicError('PayPal is not available', 503);
      const { packageSlug, username, edition, quantity, agreedToTerms } = req.body || {};
      if (agreedToTerms !== true) throw new PublicError('You must agree to the store terms and refund policy');
      const { order, pkg } = await createCheckoutOrder(db, {
        packageSlug, username, edition, quantity,
        provider: 'paypal',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
      const ppOrder = await paypal.createOrder(order, pkg.name);
      await db('orders').where({ id: order.id }).update({ provider_order_id: ppOrder.id, updated_at: now() });
      res.json({ paypalOrderId: ppOrder.id, orderToken: order.public_token, reference: order.reference });
    } catch (err) { next(err); }
  });

  /** Step 2 (PayPal): capture after buyer approval. */
  router.post('/checkout/paypal/capture', checkoutLimiter, async (req, res, next) => {
    try {
      const { paypalOrderId, orderToken } = req.body || {};
      if (typeof paypalOrderId !== 'string' || typeof orderToken !== 'string') {
        throw new PublicError('Invalid capture request');
      }
      const order = await db('orders')
        .where({ provider_order_id: paypalOrderId, public_token: orderToken })
        .first();
      if (!order) throw new PublicError('Order not found', 404);

      if (order.payment_status === PAYMENT.PAID) {
        res.json({ status: 'PAID', orderToken: order.public_token });
        return;
      }

      let capture;
      try {
        capture = await paypal.captureOrder(paypalOrderId, order.id);
      } catch (err) {
        if (err.status === 422) {
          // e.g. INSTRUMENT_DECLINED / already captured — re-check via API
          capture = await paypal.getOrder(paypalOrderId);
        } else throw err;
      }

      const unit = capture?.purchase_units?.[0];
      const cap = unit?.payments?.captures?.[0];
      if (capture?.status === 'COMPLETED' && cap?.status === 'COMPLETED') {
        await db.transaction(async (trx) => {
          const fresh = await trx('orders').where({ id: order.id }).first();
          await markOrderPaid(trx, fresh, {
            amountCents: decimalStringToCents(cap.amount.value),
            currency: cap.amount.currency_code,
            providerFields: { provider_capture_id: cap.id },
            email: capture?.payer?.email_address || null,
          });
        });
        res.json({ status: 'PAID', orderToken: order.public_token });
        return;
      }
      if (cap?.status === 'DECLINED' || capture?.status === 'VOIDED') {
        await db.transaction(async (trx) => {
          const fresh = await trx('orders').where({ id: order.id }).first();
          await markOrderFailed(trx, fresh, 'PayPal capture declined');
        });
        res.json({ status: 'FAILED', orderToken: order.public_token });
        return;
      }
      res.json({ status: 'PENDING', orderToken: order.public_token });
    } catch (err) { next(err); }
  });

  /** Stripe: create a Checkout Session and redirect. */
  router.post('/checkout/stripe', checkoutLimiter, async (req, res, next) => {
    try {
      if (!stripe) throw new PublicError('Card payments are not available', 503);
      const { packageSlug, username, edition, quantity, agreedToTerms } = req.body || {};
      if (agreedToTerms !== true) throw new PublicError('You must agree to the store terms and refund policy');
      const { order, pkg } = await createCheckoutOrder(db, {
        packageSlug, username, edition, quantity,
        provider: 'stripe',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
          quantity: order.quantity,
          price_data: {
            currency: order.currency.toLowerCase(),
            unit_amount: pkg.price_cents,
            product_data: {
              name: pkg.name,
              description: (pkg.short_description || 'Survival Fun package').slice(0, 300),
            },
          },
        }],
        metadata: {
          order_id: order.id,
          package_id: String(pkg.id),
          mc_username: order.username_normalized,
        },
        payment_intent_data: {
          metadata: { order_id: order.id },
        },
        success_url: `${config.publicBaseUrl}/store/order/?token=${order.public_token}&from=stripe`,
        cancel_url: `${config.publicBaseUrl}/store/?canceled=1&ref=${order.reference}`,
      }, { idempotencyKey: `checkout-${order.id}` });

      await db('orders').where({ id: order.id }).update({
        provider_session_id: session.id,
        updated_at: now(),
      });
      res.json({ url: session.url, orderToken: order.public_token, reference: order.reference });
    } catch (err) { next(err); }
  });

  /**
   * Public order status by random token. The status page polls this; it is
   * informational only and plays no part in fulfillment.
   */
  router.get('/orders/:token', lookupLimiter, async (req, res, next) => {
    try {
      const token = String(req.params.token || '');
      if (!/^[a-f0-9]{40,64}$/.test(token)) throw new PublicError('Invalid order token', 404);
      const order = await db('orders').where({ public_token: token }).first();
      if (!order) throw new PublicError('Order not found', 404);
      res.json(publicOrderView(order, publicStatus(order)));
    } catch (err) { next(err); }
  });

  return router;
}

/** Best-effort UUID enrichment; never blocks or fails checkout. */
export async function enrichOrderUuid(db, orderId) {
  try {
    const order = await db('orders').where({ id: orderId }).first();
    if (!order || order.java_uuid || order.edition !== 'java') return;
    const uuid = await tryResolveJavaUuid(order.username);
    if (uuid) {
      await db('orders').where({ id: orderId }).update({ java_uuid: uuid, updated_at: now() });
      await db('customers').where({ id: order.customer_id }).update({ java_uuid: uuid, updated_at: now() });
    }
  } catch (err) {
    log.warn('uuid.enrich_failed', { orderId, error: err.message });
  }
}
