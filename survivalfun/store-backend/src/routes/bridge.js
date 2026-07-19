import { Router, raw } from 'express';
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { now } from '../db.js';
import { claimJobs, heartbeatJob, completeJob, failJob } from '../services/fulfillment.js';
import { log } from '../logger.js';

/**
 * Fulfillment bridge for the Paper plugin. All requests are HMAC-signed:
 *
 *   signature = HMAC-SHA256(secret,
 *     METHOD + "\n" + PATH + "\n" + TIMESTAMP + "\n" + NONCE + "\n" + SHA256(body))
 *
 * Headers: X-SFS-Server, X-SFS-Timestamp (unix seconds), X-SFS-Nonce,
 * X-SFS-Signature (hex). Nonces are single-use per server; timestamps must be
 * within the configured skew. Secrets never travel in query strings.
 */
export function bridgeRoutes({ db }) {
  const router = Router();

  // periodic nonce cleanup
  const nonceTtlMs = config.bridge.timestampSkewSeconds * 2 * 1000;
  setInterval(() => {
    const cutoff = new Date(Date.now() - nonceTtlMs).toISOString();
    db('bridge_nonces').where('seen_at', '<', cutoff).del().catch(() => {});
  }, 60_000).unref();

  router.use(raw({ type: '*/*', limit: config.bridge.maxBodyBytes }));

  router.use(async (req, res, next) => {
    try {
      const serverId = String(req.headers['x-sfs-server'] || '');
      const timestamp = String(req.headers['x-sfs-timestamp'] || '');
      const nonce = String(req.headers['x-sfs-nonce'] || '');
      const signature = String(req.headers['x-sfs-signature'] || '');

      const fail = (reason) => {
        log.warn('bridge.auth_failed', { serverId: serverId || 'unknown', reason, path: req.path });
        res.status(401).json({ error: 'unauthorized' });
      };

      if (!serverId || !timestamp || !nonce || !signature) return fail('missing headers');
      const secret = config.bridge.keys.get(serverId);
      if (!secret) return fail('unknown server');

      const tsNum = Number.parseInt(timestamp, 10);
      if (!Number.isInteger(tsNum)) return fail('bad timestamp');
      const skew = Math.abs(Date.now() / 1000 - tsNum);
      if (skew > config.bridge.timestampSkewSeconds) return fail('timestamp out of range');

      if (!/^[A-Za-z0-9\-]{8,64}$/.test(nonce)) return fail('bad nonce');

      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const bodyHash = createHash('sha256').update(body).digest('hex');
      // req.baseUrl + req.path is the full mounted path, e.g. /api/store/bridge/v1/jobs/claim
      const path = req.baseUrl + (req.path === '/' ? '' : req.path);
      const payload = `${req.method}\n${path}\n${timestamp}\n${nonce}\n${bodyHash}`;
      const expected = createHmac('sha256', secret).update(payload).digest();

      let given;
      try { given = Buffer.from(signature, 'hex'); } catch { return fail('bad signature encoding'); }
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        return fail('invalid signature');
      }

      // replay protection: nonce is single-use per server
      try {
        await db('bridge_nonces').insert({ server_id: serverId, nonce, seen_at: now() });
      } catch {
        return fail('nonce replayed');
      }

      req.bridge = { serverId };
      req.parsedBody = body.length ? JSON.parse(body.toString('utf8')) : {};
      next();
    } catch (err) {
      log.error('bridge.auth_error', { error: err.message });
      res.status(400).json({ error: 'bad request' });
    }
  });

  router.get('/health', (req, res) => {
    res.json({ ok: true, serverId: req.bridge.serverId, time: now() });
  });

  router.post('/jobs/claim', async (req, res, next) => {
    try {
      const { batchSize, leaseSeconds } = req.parsedBody || {};
      const jobs = await claimJobs(db, {
        serverId: req.bridge.serverId,
        batchSize,
        leaseSeconds,
      });
      res.json({ jobs });
    } catch (err) { next(err); }
  });

  router.post('/jobs/:jobId/heartbeat', async (req, res, next) => {
    try {
      const result = await heartbeatJob(db, {
        jobId: String(req.params.jobId),
        leaseToken: req.parsedBody?.leaseToken,
        serverId: req.bridge.serverId,
        leaseSeconds: req.parsedBody?.leaseSeconds,
      });
      if (!result) { res.status(409).json({ error: 'lease not held' }); return; }
      res.json(result);
    } catch (err) { next(err); }
  });

  router.post('/jobs/:jobId/complete', async (req, res, next) => {
    try {
      const result = await completeJob(db, {
        jobId: String(req.params.jobId),
        leaseToken: req.parsedBody?.leaseToken,
        serverId: req.bridge.serverId,
        results: req.parsedBody?.results,
      });
      if (!result) { res.status(409).json({ error: 'lease not held' }); return; }
      res.json(result);
    } catch (err) { next(err); }
  });

  router.post('/jobs/:jobId/fail', async (req, res, next) => {
    try {
      const result = await failJob(db, {
        jobId: String(req.params.jobId),
        leaseToken: req.parsedBody?.leaseToken,
        serverId: req.bridge.serverId,
        code: typeof req.parsedBody?.code === 'string' ? req.parsedBody.code : 'error',
        message: req.parsedBody?.message,
      });
      if (!result) { res.status(409).json({ error: 'lease not held' }); return; }
      res.json(result);
    } catch (err) { next(err); }
  });

  return router;
}
