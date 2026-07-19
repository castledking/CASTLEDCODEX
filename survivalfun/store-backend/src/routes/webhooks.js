import { Router, raw } from 'express';
import { extractPayPalAction, extractStripeAction, recordEvent, processPendingEvents } from '../services/events.js';
import { config } from '../config.js';
import { log } from '../logger.js';

/**
 * Webhook endpoints. Both use the raw request body for signature
 * verification, persist the event idempotently, answer fast, and defer all
 * state changes to the async event processor.
 */
export function webhookRoutes({ db, paypal, stripe }) {
  const router = Router();

  const kickProcessor = () => {
    setImmediate(() => {
      processPendingEvents(db).catch((err) => log.error('events.sweep_failed', { error: err.message }));
    });
  };

  router.post('/paypal', raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    try {
      const rawBody = req.body;
      const verified = await paypal.verifyWebhookSignature({ headers: req.headers, rawBody });

      let event = null;
      try { event = JSON.parse(rawBody.toString('utf8')); } catch { /* leave null */ }
      const eventId = event?.id;

      if (!verified) {
        log.warn('webhook.paypal.invalid_signature', { eventId: eventId || 'unknown' });
        if (eventId) {
          await recordEvent(db, {
            provider: 'paypal', providerEventId: eventId, eventType: event?.event_type,
            signatureValid: false, action: null,
          });
        }
        res.status(400).json({ error: 'invalid signature' });
        return;
      }

      const action = extractPayPalAction(event);
      const result = await recordEvent(db, {
        provider: 'paypal', providerEventId: eventId, eventType: event.event_type,
        signatureValid: true, action,
      });
      if (result.invalid) { res.status(400).json({ error: 'missing event id' }); return; }
      res.status(200).json({ received: true, duplicate: !!result.duplicate });
      if (!result.duplicate) kickProcessor();
    } catch (err) {
      log.error('webhook.paypal.error', { error: err.message });
      res.status(500).json({ error: 'webhook error' });
    }
  });

  router.post('/stripe', raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    try {
      if (!stripe || !config.stripe.webhookSecret) {
        res.status(503).json({ error: 'stripe not configured' });
        return;
      }
      let event;
      try {
        event = stripe.webhooks.constructEvent(
          req.body,
          req.headers['stripe-signature'],
          config.stripe.webhookSecret,
        );
      } catch (err) {
        log.warn('webhook.stripe.invalid_signature', { error: err.message });
        res.status(400).json({ error: 'invalid signature' });
        return;
      }

      const action = extractStripeAction(event);
      const result = await recordEvent(db, {
        provider: 'stripe', providerEventId: event.id, eventType: event.type,
        signatureValid: true, action,
      });
      res.status(200).json({ received: true, duplicate: !!result.duplicate });
      if (!result.duplicate) kickProcessor();
    } catch (err) {
      log.error('webhook.stripe.error', { error: err.message });
      res.status(500).json({ error: 'webhook error' });
    }
  });

  return router;
}
