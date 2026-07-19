import { config } from './config.js';
import { log } from './logger.js';

/** Simple in-memory sliding-window rate limiter (single-instance service). */
export function rateLimit({ windowMs = 60_000, max = 30, key = (req) => req.ip }) {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, arr] of hits) {
      const kept = arr.filter((t) => t > cutoff);
      if (kept.length === 0) hits.delete(k);
      else hits.set(k, kept);
    }
  }, windowMs).unref();

  return (req, res, next) => {
    const k = key(req);
    const cutoff = Date.now() - windowMs;
    const arr = (hits.get(k) || []).filter((t) => t > cutoff);
    if (arr.length >= max) {
      res.status(429).json({ error: 'Too many requests, slow down.' });
      return;
    }
    arr.push(Date.now());
    hits.set(k, arr);
    next();
  };
}

export function securityHeaders(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.set('Cache-Control', 'no-store');
  next();
}

/** Strict CORS: same-origin by default, explicit allowlist otherwise. */
export function cors(req, res, next) {
  const origin = req.headers.origin;
  if (origin && config.allowedOrigins.includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'GET,POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type,X-CSRF-Token');
    res.set('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
  next();
}

/** Uniform error handler: generic public messages, detailed server logs. */
export function errorHandler(err, req, res, _next) {
  if (err?.public) {
    res.status(err.status || 400).json({ error: err.message });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request too large' });
    return;
  }
  log.error('request.error', { path: req.path, method: req.method, error: err?.message, stack: err?.stack?.split('\n').slice(0, 4).join(' | ') });
  res.status(500).json({ error: 'Internal error' });
}

export function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}
