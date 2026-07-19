import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Stripe from 'stripe';
import { config } from './config.js';
import { createDb } from './db.js';
import { createPayPalClient } from './services/paypal.js';
import { securityHeaders, cors, errorHandler, notFound } from './middleware.js';
import { publicRoutes } from './routes/public.js';
import { webhookRoutes } from './routes/webhooks.js';
import { bridgeRoutes } from './routes/bridge.js';
import { adminRoutes } from './routes/admin.js';
import { processPendingEvents } from './services/events.js';
import { log } from './logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Build the Express app. Dependencies are injectable for tests.
 */
export function buildApp({ db, paypal, stripe } = {}) {
  const deps = {
    db: db || createDb(),
    paypal: paypal || createPayPalClient(),
    stripe: stripe !== undefined ? stripe
      : (config.stripe.secretKey ? new Stripe(config.stripe.secretKey) : null),
  };

  const app = express();
  app.set('trust proxy', true); // behind nginx
  app.disable('x-powered-by');

  app.use(securityHeaders);
  app.use(cors);

  // Webhooks and bridge need raw bodies — mounted before any json parser.
  app.use('/api/store/webhooks', webhookRoutes(deps));
  app.use('/api/store/bridge/v1', bridgeRoutes(deps));
  app.use('/api/store/admin', adminRoutes(deps));
  app.use('/api/store', publicRoutes(deps));

  // Admin UI (login page is public; all data comes from the authenticated API)
  const adminUiDir = join(__dirname, '..', 'admin-ui');
  app.use('/store/admin', express.static(adminUiDir, { index: 'index.html', fallthrough: true }));

  app.use(notFound);
  app.use(errorHandler);

  return { app, deps };
}

/** Periodic maintenance: sweep unprocessed events (crash recovery). */
export function startSweeper(db, intervalMs = 30_000) {
  const timer = setInterval(() => {
    processPendingEvents(db).catch((err) => log.error('sweeper.failed', { error: err.message }));
  }, intervalMs);
  timer.unref();
  return timer;
}
