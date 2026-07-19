import 'dotenv/config';

function int(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer`);
  return n;
}

function parseBridgeKeys(raw) {
  const map = new Map();
  for (const pair of (raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const idx = pair.indexOf(':');
    if (idx <= 0) throw new Error('BRIDGE_KEYS entries must be serverId:secret');
    const serverId = pair.slice(0, idx).trim();
    const secret = pair.slice(idx + 1).trim();
    if (secret.length < 32) throw new Error(`Bridge secret for "${serverId}" is too short (min 32 chars)`);
    map.set(serverId, secret);
  }
  return map;
}

const env = process.env.NODE_ENV || 'development';

export const config = {
  env,
  isProduction: env === 'production',
  isTest: env === 'test',
  port: int('PORT', 4650),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'http://localhost:4650').replace(/\/$/, ''),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),

  database: {
    client: process.env.DATABASE_CLIENT || 'better-sqlite3',
    url: process.env.DATABASE_URL || '',
    filename: process.env.DATABASE_FILENAME || './data/store.sqlite3',
  },

  paypal: {
    environment: process.env.PAYPAL_ENVIRONMENT || 'sandbox',
    clientId: process.env.PAYPAL_CLIENT_ID || '',
    clientSecret: process.env.PAYPAL_CLIENT_SECRET || '',
    webhookId: process.env.PAYPAL_WEBHOOK_ID || '',
    get apiBase() {
      return this.environment === 'live'
        ? 'https://api-m.paypal.com'
        : 'https://api-m.sandbox.paypal.com';
    },
  },

  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  },

  store: {
    currency: (process.env.STORE_CURRENCY || 'USD').toUpperCase(),
    supportUrl: process.env.SUPPORT_URL || 'https://discord.com/invite/TNNfvpM',
    supportEmail: process.env.SUPPORT_EMAIL || 'support@survivalfun.net',
  },

  admin: {
    username: process.env.ADMIN_USERNAME || 'admin',
    passwordHash: process.env.ADMIN_PASSWORD_HASH || '',
    sessionSecret: process.env.SESSION_SECRET || '',
    sessionTtlHours: int('ADMIN_SESSION_TTL_HOURS', 12),
  },

  bridge: {
    keys: parseBridgeKeys(process.env.BRIDGE_KEYS),
    timestampSkewSeconds: int('BRIDGE_TIMESTAMP_SKEW_SECONDS', 300),
    maxBodyBytes: int('BRIDGE_MAX_BODY_BYTES', 64 * 1024),
  },

  username: {
    minLength: int('USERNAME_MIN_LENGTH', 3),
    maxLength: int('USERNAME_MAX_LENGTH', 16),
    regex: new RegExp(process.env.USERNAME_REGEX || '^[A-Za-z0-9_]+$'),
    bedrockPrefix: process.env.BEDROCK_PREFIX ?? '.',
    bedrockMaxLength: int('BEDROCK_MAX_LENGTH', 17),
  },

  fulfillment: {
    defaultServerId: process.env.DEFAULT_SERVER_ID || 'survival',
    onlineRetrySeconds: int('ONLINE_RETRY_SECONDS', 300),
    onlineRequiredExpiryDays: int('ONLINE_REQUIRED_EXPIRY_DAYS', 30),
    maxAttempts: int('FULFILLMENT_MAX_ATTEMPTS', 5),
  },
};

export function assertProductionConfig() {
  const missing = [];
  if (!config.admin.sessionSecret || config.admin.sessionSecret.length < 32) missing.push('SESSION_SECRET (>=32 chars)');
  if (!config.admin.passwordHash) missing.push('ADMIN_PASSWORD_HASH');
  if (!config.stripe.secretKey && !config.paypal.clientId) missing.push('at least one payment provider');
  if (config.isProduction && !config.publicBaseUrl.startsWith('https://')) missing.push('PUBLIC_BASE_URL must be https in production');
  if (missing.length) {
    throw new Error(`Store backend configuration incomplete: ${missing.join(', ')}`);
  }
}
