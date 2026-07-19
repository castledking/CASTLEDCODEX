import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { stmts } from './db.js';
import { updateReleaseMessage } from './release-message.js';

const releaseSchema = z.object({
  eventId: z.string().min(1).max(200),
  projectId: z.string().regex(/^[a-z0-9_-]+$/),
  version: z.string().min(1).max(100),
  title: z.string().min(1).max(256),
  description: z.string().max(4000).default(''),
  releaseUrl: z.string().url(),
  downloadUrl: z.string().url().default(''),
  publishedAt: z.string().datetime().or(z.string().min(1)),
});

function timingSafeEqualHex(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || actual.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

function verifySignature(req, res, next) {
  const supplied = req.get('X-Release-Signature');
  if (!supplied?.startsWith('sha256=')) {
    return res.status(401).json({ error: 'Missing signature' });
  }
  const expected = crypto.createHmac('sha256', process.env.RELEASE_API_SECRET).update(req.rawBody).digest('hex');
  const actual = supplied.slice('sha256='.length);
  if (!timingSafeEqualHex(actual, expected)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }
  next();
}

let discordClient = null;

export function startServer(client) {
  discordClient = client;

  const app = express();
  app.use(express.json({
    limit: '100kb',
    verify(req, _res, buffer) { req.rawBody = buffer; },
  }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, uptime: process.uptime() });
  });

  app.post('/api/releases', verifySignature, async (req, res) => {
    const parsed = releaseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    }

    const p = parsed.data;
    const project = stmts.getProject.get(p.projectId);
    if (!project) {
      return res.status(400).json({ error: `Unknown project: ${p.projectId}` });
    }

    const inserted = stmts.insertRelease.run(
      p.eventId, p.projectId, p.version, p.title, p.description, p.releaseUrl, p.downloadUrl, p.publishedAt,
    );
    if (inserted.changes === 0) {
      return res.status(200).json({ accepted: false, duplicate: true, eventId: p.eventId });
    }

    stmts.enqueueSubscribers.run(p.eventId, p.projectId);
    res.status(202).json({ accepted: true, eventId: p.eventId });

    // Fire-and-forget: update the pinned embed
    updateReleaseMessage(client, p).catch(err => {
      console.error(`[Release] Failed to update embed for ${p.projectId}:`, err.message);
    });
  });

  const port = parseInt(process.env.PORT || '3080', 10);
  app.listen(port, '127.0.0.1', () => {
    console.log(`[Server] Listening on http://127.0.0.1:${port}`);
  });
}
