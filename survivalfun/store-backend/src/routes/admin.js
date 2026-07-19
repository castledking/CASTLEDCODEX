import { Router, json } from 'express';
import { randomUUID } from 'node:crypto';
import { readJson, writeJson, now } from '../db.js';
import { config } from '../config.js';
import { rateLimit } from '../middleware.js';
import {
  verifyPassword, createSession, getSession, destroySession,
  parseCookies, sessionCookie, clearSessionCookie, sessionCookieName,
} from '../services/auth.js';
import { validateTemplates } from '../commands.js';
import { renderCommands } from '../commands.js';
import { newOrderId, newOrderReference, newPublicToken } from '../ids.js';
import { snapshotPackage, markOrderPaid, isUniqueViolation, PublicError } from '../services/orders.js';
import { PAYMENT, FULFILLMENT, publicStatus } from '../states.js';
import { validateUsername } from '../username.js';
import { staleJobStats } from '../services/fulfillment.js';
import { centsToDecimalString } from '../money.js';
import { log } from '../logger.js';

/**
 * Admin API. Session-cookie auth (scrypt-verified single admin account),
 * CSRF token required on every mutating request, audit log on material
 * actions. Reversal commands only run after explicit approval here.
 */
export function adminRoutes({ db, paypal, stripe }) {
  const router = Router();
  router.use(json({ limit: '256kb' }));

  const loginLimiter = rateLimit({ windowMs: 300_000, max: 10 });

  async function audit(actor, action, entityType, entityId, details) {
    await db('audit_log').insert({
      actor, action, entity_type: entityType, entity_id: entityId ? String(entityId) : null,
      details: writeJson(details || null), created_at: now(),
    });
  }

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      const ok = typeof username === 'string' && typeof password === 'string'
        && username === config.admin.username
        && config.admin.passwordHash
        && verifyPassword(password, config.admin.passwordHash);
      if (!ok) {
        log.warn('admin.login_failed', { ip: req.ip });
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }
      const session = await createSession(db, username);
      res.set('Set-Cookie', sessionCookie(session.token, session.expires));
      await audit(username, 'login', null, null, { ip: req.ip });
      res.json({ ok: true, csrfToken: session.csrf });
    } catch (err) { next(err); }
  });

  // --- everything below requires a session ---
  router.use(async (req, res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const session = await getSession(db, cookies[sessionCookieName()]);
    if (!session) { res.status(401).json({ error: 'Not authenticated' }); return; }
    if (req.method !== 'GET' && req.headers['x-csrf-token'] !== session.csrf_token) {
      res.status(403).json({ error: 'CSRF token missing or invalid' });
      return;
    }
    req.admin = { username: session.username, csrf: session.csrf_token, token: cookies[sessionCookieName()] };
    next();
  });

  router.post('/logout', async (req, res) => {
    await destroySession(db, req.admin.token);
    res.set('Set-Cookie', clearSessionCookie());
    res.json({ ok: true });
  });

  router.get('/me', async (req, res) => {
    const stale = await staleJobStats(db);
    res.json({
      username: req.admin.username,
      csrfToken: req.admin.csrf,
      mode: {
        paypal: config.paypal.clientId ? config.paypal.environment : 'disabled',
        stripe: config.stripe.secretKey
          ? (config.stripe.secretKey.startsWith('sk_live') ? 'live' : 'test')
          : 'disabled',
      },
      staleQueuedJobs: stale.staleQueued,
    });
  });

  // ---------- categories ----------
  router.get('/categories', async (req, res, next) => {
    try { res.json(await db('package_categories').orderBy('sort_order', 'asc')); } catch (e) { next(e); }
  });

  router.post('/categories', async (req, res, next) => {
    try {
      const { name, slug, description, sortOrder, active } = req.body || {};
      if (!name || !slug || !/^[a-z0-9\-]+$/.test(slug)) throw new PublicError('name and a lowercase slug are required');
      const ts = now();
      const [row] = await db('package_categories').insert({
        name: String(name).slice(0, 100), slug, description: description || null,
        sort_order: Number(sortOrder) || 0, active: active !== false, created_at: ts, updated_at: ts,
      }).returning('id');
      await audit(req.admin.username, 'category.create', 'category', typeof row === 'object' ? row.id : row, { slug });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  router.post('/categories/:id', async (req, res, next) => {
    try {
      const patch = {};
      const { name, description, sortOrder, active } = req.body || {};
      if (name !== undefined) patch.name = String(name).slice(0, 100);
      if (description !== undefined) patch.description = description;
      if (sortOrder !== undefined) patch.sort_order = Number(sortOrder) || 0;
      if (active !== undefined) patch.active = !!active;
      patch.updated_at = now();
      const n = await db('package_categories').where({ id: Number(req.params.id) }).update(patch);
      if (!n) throw new PublicError('Category not found', 404);
      await audit(req.admin.username, 'category.update', 'category', req.params.id, patch);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // ---------- packages ----------
  router.get('/packages', async (req, res, next) => {
    try {
      const rows = await db('packages').orderBy(['category_id', 'sort_order']);
      res.json(rows.map((p) => ({
        ...p,
        commands: readJson(p.commands, []),
        reversal_commands: readJson(p.reversal_commands, []),
        benefits: readJson(p.benefits, []),
        metadata: readJson(p.metadata, {}),
      })));
    } catch (e) { next(e); }
  });

  function packagePatchFromBody(body, { forCreate = false } = {}) {
    const patch = {};
    const map = {
      name: (v) => String(v).slice(0, 150),
      slug: (v) => {
        if (!/^[a-z0-9\-]+$/.test(v)) throw new PublicError('slug must be lowercase letters, digits, dashes');
        return v;
      },
      shortDescription: ['short_description', (v) => (v == null ? null : String(v).slice(0, 300))],
      fullDescription: ['full_description', (v) => (v == null ? null : String(v))],
      categoryId: ['category_id', (v) => Number(v)],
      priceCents: ['price_cents', (v) => {
        if (!Number.isInteger(v) || v < 50 || v > 100000000) throw new PublicError('priceCents must be an integer >= 50');
        return v;
      }],
      originalPriceCents: ['original_price_cents', (v) => (v == null ? null : Number(v))],
      currency: (v) => {
        if (!/^[A-Z]{3}$/.test(v)) throw new PublicError('currency must be a 3-letter code');
        return v;
      },
      active: (v) => !!v,
      featured: (v) => !!v,
      image: (v) => (v == null ? null : String(v).slice(0, 500)),
      sortOrder: ['sort_order', (v) => Number(v) || 0],
      purchaseType: ['purchase_type', (v) => {
        if (!['one_time'].includes(v)) throw new PublicError('purchaseType must be one_time');
        return v;
      }],
      durationDays: ['duration_days', (v) => (v == null ? null : Number(v))],
      playerRequirement: ['player_requirement', (v) => {
        if (!['OFFLINE_ALLOWED', 'ONLINE_REQUIRED'].includes(v)) throw new PublicError('invalid playerRequirement');
        return v;
      }],
      maxQuantity: ['max_quantity', (v) => Math.min(Math.max(Number(v) || 1, 1), 100)],
      commands: (v) => writeJson(validateTemplates(v)),
      reversalCommands: ['reversal_commands', (v) => writeJson(validateTemplates(v || []))],
      benefits: (v) => {
        if (!Array.isArray(v) || v.some((b) => typeof b !== 'string')) throw new PublicError('benefits must be strings');
        return writeJson(v.map((b) => b.slice(0, 200)).slice(0, 20));
      },
      metadata: (v) => writeJson(v && typeof v === 'object' ? v : {}),
    };
    for (const [key, def] of Object.entries(map)) {
      if (body[key] === undefined) continue;
      const [col, fn] = Array.isArray(def) ? def : [key, def];
      patch[col] = fn(body[key]);
    }
    if (forCreate) {
      for (const required of ['name', 'slug', 'category_id', 'price_cents', 'commands']) {
        if (patch[required] === undefined) throw new PublicError(`Missing required field: ${required}`);
      }
      patch.currency = patch.currency || config.store.currency;
    }
    return patch;
  }

  router.post('/packages', async (req, res, next) => {
    try {
      const patch = packagePatchFromBody(req.body || {}, { forCreate: true });
      const ts = now();
      const [row] = await db('packages').insert({
        purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 1,
        active: true, featured: false, sort_order: 0,
        reversal_commands: '[]', benefits: '[]', metadata: '{}',
        ...patch, created_at: ts, updated_at: ts,
      }).returning('id');
      const id = typeof row === 'object' ? row.id : row;
      await audit(req.admin.username, 'package.create', 'package', id, { slug: patch.slug });
      res.json({ ok: true, id });
    } catch (e) { next(e); }
  });

  router.post('/packages/:id', async (req, res, next) => {
    try {
      const patch = packagePatchFromBody(req.body || {});
      patch.updated_at = now();
      const n = await db('packages').where({ id: Number(req.params.id) }).update(patch);
      if (!n) throw new PublicError('Package not found', 404);
      await audit(req.admin.username, 'package.update', 'package', req.params.id, { fields: Object.keys(patch) });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  router.post('/packages/:id/clone', async (req, res, next) => {
    try {
      const src = await db('packages').where({ id: Number(req.params.id) }).first();
      if (!src) throw new PublicError('Package not found', 404);
      const ts = now();
      const clone = { ...src, id: undefined, slug: `${src.slug}-copy-${Date.now() % 100000}`, active: false, created_at: ts, updated_at: ts };
      delete clone.id;
      const [row] = await db('packages').insert(clone).returning('id');
      const id = typeof row === 'object' ? row.id : row;
      await audit(req.admin.username, 'package.clone', 'package', id, { from: src.id });
      res.json({ ok: true, id });
    } catch (e) { next(e); }
  });

  // ---------- orders ----------
  router.get('/orders', async (req, res, next) => {
    try {
      const { status, provider, username, packageId, from, to, needsReview, limit = 50, offset = 0 } = req.query;
      let q = db('orders').orderBy('created_at', 'desc').limit(Math.min(Number(limit) || 50, 200)).offset(Number(offset) || 0);
      if (status) q = q.where('payment_status', String(status));
      if (provider) q = q.where('provider', String(provider));
      if (username) q = q.where('username_normalized', 'like', `%${String(username).toLowerCase()}%`);
      if (packageId) q = q.where('package_id', Number(packageId));
      if (from) q = q.where('created_at', '>=', String(from));
      if (to) q = q.where('created_at', '<=', String(to));
      if (needsReview === '1') q = q.where('needs_review', true);
      const rows = await q;
      res.json(rows.map(orderAdminView));
    } catch (e) { next(e); }
  });

  function orderAdminView(o) {
    return {
      ...o,
      package_snapshot: readJson(o.package_snapshot, {}),
      publicStatusLabel: publicStatus(o),
    };
  }

  router.get('/orders/:id', async (req, res, next) => {
    try {
      const order = await db('orders').where({ id: String(req.params.id) }).first();
      if (!order) throw new PublicError('Order not found', 404);
      const jobs = await db('fulfillment_jobs').where({ order_id: order.id });
      const jobIds = jobs.map((j) => j.id);
      const attempts = jobIds.length ? await db('fulfillment_attempts').whereIn('job_id', jobIds).orderBy('id', 'asc') : [];
      const refunds = await db('refunds').where({ order_id: order.id });
      const events = await db('payment_events').where({ order_id: order.id }).orderBy('id', 'asc');
      res.json({
        order: orderAdminView(order),
        jobs: jobs.map((j) => ({ ...j, commands: readJson(j.commands, []) })),
        attempts: attempts.map((a) => ({ ...a, commands: readJson(a.commands, []), results: readJson(a.results, []) })),
        refunds,
        events: events.map((e) => ({ ...e, summary: readJson(e.summary, null) })),
      });
    } catch (e) { next(e); }
  });

  router.post('/orders/:id/notes', async (req, res, next) => {
    try {
      const note = String(req.body?.note || '').slice(0, 2000);
      const order = await db('orders').where({ id: String(req.params.id) }).first();
      if (!order) throw new PublicError('Order not found', 404);
      const stamped = `[${now()} ${req.admin.username}] ${note}`;
      await db('orders').where({ id: order.id }).update({
        admin_notes: order.admin_notes ? `${order.admin_notes}\n${stamped}` : stamped,
        updated_at: now(),
      });
      await audit(req.admin.username, 'order.note', 'order', order.id, null);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  router.post('/orders/:id/review', async (req, res, next) => {
    try {
      const flag = req.body?.needsReview !== false;
      const n = await db('orders').where({ id: String(req.params.id) }).update({ needs_review: flag, updated_at: now() });
      if (!n) throw new PublicError('Order not found', 404);
      await audit(req.admin.username, flag ? 'order.flag_review' : 'order.clear_review', 'order', req.params.id, null);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  /** Requeue a failed / stuck job safely (only from reviewable states). */
  router.post('/orders/:id/retry-fulfillment', async (req, res, next) => {
    try {
      await db.transaction(async (trx) => {
        const order = await trx('orders').where({ id: String(req.params.id) }).first();
        if (!order) throw new PublicError('Order not found', 404);
        if (order.payment_status !== PAYMENT.PAID) throw new PublicError('Order is not paid');
        const job = await trx('fulfillment_jobs').where({ order_id: order.id, kind: 'delivery' }).first();
        if (!job) throw new PublicError('No fulfillment job exists');
        if (![FULFILLMENT.FAILED, FULFILLMENT.REQUIRES_REVIEW, FULFILLMENT.PARTIALLY_SUCCEEDED].includes(job.status)) {
          throw new PublicError(`Job is ${job.status}; only failed/review jobs can be retried`);
        }
        const ts = now();
        await trx('fulfillment_jobs').where({ id: job.id }).update({
          status: FULFILLMENT.QUEUED,
          lease_token: null, lease_owner: null, lease_expires_at: null,
          available_at: ts, updated_at: ts,
        });
        await trx('orders').where({ id: order.id }).update({ fulfillment_status: FULFILLMENT.QUEUED, updated_at: ts });
      });
      await audit(req.admin.username, 'order.retry_fulfillment', 'order', req.params.id, null);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  /** Manual complimentary order: creates a PAID manual order + delivery job. */
  router.post('/orders/manual', async (req, res, next) => {
    try {
      const { packageSlug, username, edition = 'java', quantity = 1, reason } = req.body || {};
      const validated = validateUsername(username, edition);
      const pkg = await db('packages').where({ slug: String(packageSlug || '') }).first();
      if (!pkg) throw new PublicError('Package not found', 404);
      const ts = now();
      const order = {
        id: newOrderId(),
        reference: newOrderReference(),
        public_token: newPublicToken(),
        provider: 'manual',
        username: validated.display,
        username_normalized: validated.normalized,
        edition: validated.edition,
        package_id: pkg.id,
        package_snapshot: writeJson(snapshotPackage(pkg)),
        amount_cents: 0,
        currency: pkg.currency,
        quantity: Math.min(Math.max(Number(quantity) || 1, 1), pkg.max_quantity),
        payment_status: PAYMENT.CREATED,
        fulfillment_status: FULFILLMENT.NOT_READY,
        needs_review: false,
        admin_notes: `[${ts} ${req.admin.username}] Manual complimentary order: ${String(reason || 'no reason given').slice(0, 500)}`,
        created_at: ts,
        updated_at: ts,
      };
      await db.transaction(async (trx) => {
        await trx('orders').insert(order);
        const fresh = await trx('orders').where({ id: order.id }).first();
        await markOrderPaid(trx, fresh, { amountCents: 0, currency: pkg.currency });
      });
      await audit(req.admin.username, 'order.manual_create', 'order', order.id, { packageSlug, username: validated.display });
      res.json({ ok: true, orderId: order.id, reference: order.reference });
    } catch (e) { next(e); }
  });

  /** Provider refund — only with explicit confirm flag from the UI. */
  router.post('/orders/:id/refund', async (req, res, next) => {
    try {
      if (req.body?.confirm !== true) throw new PublicError('Refund requires confirmation');
      const order = await db('orders').where({ id: String(req.params.id) }).first();
      if (!order) throw new PublicError('Order not found', 404);
      if (![PAYMENT.PAID, PAYMENT.PARTIALLY_REFUNDED, PAYMENT.DISPUTED].includes(order.payment_status)) {
        throw new PublicError(`Cannot refund an order in state ${order.payment_status}`);
      }
      const amountCents = req.body?.amountCents == null ? null : Number(req.body.amountCents);
      if (amountCents != null && (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > order.amount_cents)) {
        throw new PublicError('Invalid refund amount');
      }

      if (order.provider === 'paypal') {
        if (!order.provider_capture_id) throw new PublicError('Order has no capture to refund');
        await paypal.refundCapture(order.provider_capture_id, {
          amountCents, currency: order.currency, internalOrderId: order.id,
        });
      } else if (order.provider === 'stripe') {
        if (!order.provider_payment_id) throw new PublicError('Order has no payment intent to refund');
        await stripe.refunds.create({
          payment_intent: order.provider_payment_id,
          ...(amountCents ? { amount: amountCents } : {}),
        }, { idempotencyKey: `admin-refund-${order.id}-${amountCents || 'full'}` });
      } else {
        throw new PublicError('Manual orders cannot be refunded via a provider');
      }
      // the provider webhook records the refund and flags review
      await audit(req.admin.username, 'order.refund_initiated', 'order', order.id, { amountCents });
      res.json({ ok: true, note: 'Refund initiated; the provider webhook will record it.' });
    } catch (e) { next(e); }
  });

  /**
   * Approve reversal commands for a refunded/disputed order. Never automatic:
   * requires confirm=true, runs the package's reversal commands as a separate
   * 'reversal' job (unique per order — a package can never be reversed twice).
   */
  router.post('/orders/:id/approve-reversal', async (req, res, next) => {
    try {
      if (req.body?.confirm !== true) throw new PublicError('Reversal requires confirmation');
      let jobId = null;
      await db.transaction(async (trx) => {
        const order = await trx('orders').where({ id: String(req.params.id) }).first();
        if (!order) throw new PublicError('Order not found', 404);
        if (!order.refund_status) throw new PublicError('Order has no recorded refund/dispute');
        const snapshot = readJson(order.package_snapshot, {});
        const templates = snapshot.reversal_commands || [];
        if (!templates.length) throw new PublicError('Package has no reversal commands configured');
        const commands = renderCommands(templates, {
          player: order.username,
          uuid: order.java_uuid || undefined,
          orderId: order.reference,
          packageId: String(snapshot.id ?? order.package_id),
          quantity: String(order.quantity),
          amount: String(order.amount_cents),
        });
        const ts = now();
        jobId = randomUUID();
        try {
          await trx('fulfillment_jobs').insert({
            id: jobId,
            order_id: order.id,
            package_id: order.package_id,
            kind: 'reversal',
            server_id: config.fulfillment.defaultServerId,
            commands: writeJson(commands),
            player_requirement: 'OFFLINE_ALLOWED',
            username: order.username,
            status: FULFILLMENT.QUEUED,
            attempt_count: 0,
            available_at: ts,
            created_at: ts,
            updated_at: ts,
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw new PublicError('A reversal was already created for this order');
          throw err;
        }
        await trx('orders').where({ id: order.id }).update({ refund_status: 'REVERSAL_PENDING', updated_at: ts });
        await trx('refunds').where({ order_id: order.id }).update({ status: 'reversal_pending', updated_at: ts });
      });
      await audit(req.admin.username, 'order.reversal_approved', 'order', req.params.id, { jobId });
      res.json({ ok: true, jobId });
    } catch (e) { next(e); }
  });

  // ---------- events / jobs / audit ----------
  router.get('/events', async (req, res, next) => {
    try {
      const rows = await db('payment_events').orderBy('id', 'desc').limit(Math.min(Number(req.query.limit) || 100, 500));
      res.json(rows.map((e) => ({ ...e, summary: readJson(e.summary, null) })));
    } catch (e) { next(e); }
  });

  router.get('/jobs', async (req, res, next) => {
    try {
      let q = db('fulfillment_jobs').orderBy('created_at', 'desc').limit(Math.min(Number(req.query.limit) || 100, 500));
      if (req.query.status) q = q.where('status', String(req.query.status));
      const rows = await q;
      res.json(rows.map((j) => ({ ...j, commands: readJson(j.commands, []) })));
    } catch (e) { next(e); }
  });

  router.get('/audit', async (req, res, next) => {
    try {
      const rows = await db('audit_log').orderBy('id', 'desc').limit(200);
      res.json(rows.map((a) => ({ ...a, details: readJson(a.details, null) })));
    } catch (e) { next(e); }
  });

  /** CSV export — no secrets, no provider payloads. */
  router.get('/orders.csv', async (req, res, next) => {
    try {
      const rows = await db('orders').orderBy('created_at', 'desc').limit(10000);
      const esc = (v) => {
        const s = v == null ? '' : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const header = 'reference,provider,username,package,quantity,amount,currency,payment_status,fulfillment_status,needs_review,created_at,paid_at,fulfilled_at';
      const lines = rows.map((o) => {
        const snap = readJson(o.package_snapshot, {});
        return [
          o.reference, o.provider, o.username, snap.name || o.package_id, o.quantity,
          centsToDecimalString(o.amount_cents), o.currency, o.payment_status, o.fulfillment_status,
          o.needs_review ? 'yes' : 'no', o.created_at, o.paid_at || '', o.fulfilled_at || '',
        ].map(esc).join(',');
      });
      res.set('Content-Type', 'text/csv');
      res.set('Content-Disposition', 'attachment; filename="survivalfun-orders.csv"');
      res.send([header, ...lines].join('\n'));
      await audit(req.admin.username, 'orders.export_csv', null, null, { count: rows.length });
    } catch (e) { next(e); }
  });

  return router;
}
