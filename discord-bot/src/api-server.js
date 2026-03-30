/**
 * HTTP API for the Minecraft plugin. VPS hosts this 24/7.
 * Reads/writes data/authorized_licenses.json (same as /licenses in Discord).
 * - POST /api/license/register { "key", "ip" } — register this server IP for the key (deny if >2).
 * - GET /api/license/info?key=xxx — license info (ips, maxIps).
 * - POST /api/license/reset-ips { "key" } — clear IPs for that key.
 */

import express from 'express';
import * as licenses from './licenses.js';

export function createApiServer() {
  const app = express();
  const secret = process.env.LICENSE_API_SECRET?.trim();

  app.use(express.json());

  const auth = (req, res, next) => {
    if (!secret) return next();
    const provided = req.headers['x-license-secret'] || req.query?.secret;
    if (provided !== secret) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  };

  app.post('/api/license/register', auth, async (req, res) => {
    try {
      const { key, ip } = req.body || {};
      if (!key || !ip) {
        res.status(400).json({ allowed: false, message: 'Missing key or ip' });
        return;
      }
      const result = await licenses.registerIp(key, ip);
      res.json(result);
    } catch (e) {
      res.status(500).json({ allowed: false, message: 'Server error' });
    }
  });

  app.post('/api/license/reset-ips', auth, async (req, res) => {
    try {
      const { key } = req.body || {};
      if (!key) {
        res.status(400).json({ ok: false, message: 'Missing key' });
        return;
      }
      const ok = await licenses.resetIps(key);
      if (!ok) {
        res.status(404).json({ ok: false, message: 'License not found' });
        return;
      }
      res.json({ ok: true, message: 'IPs reset' });
    } catch (e) {
      res.status(500).json({ ok: false, message: 'Server error' });
    }
  });

  app.get('/api/license/info', auth, async (req, res) => {
    try {
      const key = req.query?.key;
      if (!key) {
        res.status(400).json({ error: 'Missing key' });
        return;
      }
      const info = await licenses.getLicenseInfo(key);
      if (!info) {
        res.status(404).json({ error: 'License not found' });
        return;
      }
      res.json(info);
    } catch (e) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  return app;
}

export function startApiServer() {
  const port = Number(process.env.LICENSE_API_PORT) || 3040;
  const app = createApiServer();
  const server = app.listen(port, () => {
    console.log(`License API listening on port ${port}`);
  });
  return server;
}
