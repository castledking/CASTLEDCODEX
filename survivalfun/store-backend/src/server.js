import { buildApp, startSweeper } from './app.js';
import { config, assertProductionConfig } from './config.js';
import { log } from './logger.js';

if (config.isProduction) assertProductionConfig();

const { app, deps } = buildApp();

// Run pending migrations on boot so deploys stay in sync.
await deps.db.migrate.latest();

startSweeper(deps.db);

app.listen(config.port, '0.0.0.0', () => {
  log.info('store.listening', {
    port: config.port,
    env: config.env,
    paypal: config.paypal.clientId ? config.paypal.environment : 'disabled',
    stripe: config.stripe.secretKey ? (config.stripe.secretKey.startsWith('sk_live') ? 'live' : 'test') : 'disabled',
  });
});
