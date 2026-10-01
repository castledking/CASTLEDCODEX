import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import { z } from 'zod';
import { stmts } from './db.js';
import { projects } from './config.js';
import { updateGlobalMessage } from './release-message.js';
import { SUBSCRIBE_ROLE_ID } from './constants.js';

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

async function syncRoleSubscribers(client, projectId) {
  try {
    const guildId = process.env.GUILD_ID;
    if (!guildId) { console.error('[RoleSync] No GUILD_ID'); return; }
    const guild = await client.guilds.fetch(guildId);
    const role = await guild.roles.fetch(SUBSCRIBE_ROLE_ID);
    if (!role) { console.error('[RoleSync] Role not found'); return; }

    console.log(`[RoleSync] Found role "${role.name}" with ${role.members.size} members`);

    if (role.members.size === 0) {
      await guild.members.fetch();
      console.log(`[RoleSync] After fetch: ${role.members.size} members with role`);
    }

    const projectIds = Object.keys(projects);
    const allProjectIds = projectId ? [projectId] : projectIds;

    let autoSubscribed = 0;
    for (const [userId, member] of role.members) {
      const testTarget = process.env.TEST_TARGET_USER;
      if (testTarget && userId !== testTarget) continue;

      const existing = stmts.getUserSubscriptions.all(userId);
      const subscribedProjects = new Set(existing.map(r => r.project_id));
      // The role seeds new members with every project once. After they have an explicit
      // selection, preserve it so picker choices and /subs remove are not silently undone.
      const missing = existing.length === 0
        ? allProjectIds.filter(id => !subscribedProjects.has(id))
        : [];

      if (missing.length > 0) {
        for (const pid of missing) {
          stmts.subscribeProject.run(userId, pid);
        }
        stmts.subscribe.run(userId);
        autoSubscribed++;
      }
    }
    if (autoSubscribed > 0) {
      console.log(`[RoleSync] Auto-subscribed ${autoSubscribed} role members to [${allProjectIds.join(', ')}]`);
    }
  } catch (err) {
    console.error('[RoleSync] Error:', err.message);
  }
}

export { syncRoleSubscribers };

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

    // A newly configured project may not exist in members' saved selections yet. Sync the
    // Updates role before enqueueing so its first release reaches those subscribers too.
    await syncRoleSubscribers(client, p.projectId);

    // An inaugural release goes to everyone who subscribes to updates, not just the people who
    // already had this project selected. Otherwise the first release of a plugin skips exactly
    // the subscribers who curate their selection, which is the opposite of what a first release
    // is for. Opt in per project with global_send_version, which is a single version so the
    // override is spent after one release rather than becoming the project's permanent rule.
    const projectCfg = projects[p.projectId];
    const broadcast = projectCfg?.global_send_version === p.version;
    if (broadcast) {
      stmts.enqueueAllSubscribers.run(p.eventId);
      console.log(`[Release] ${p.projectId} v${p.version} is its global_send_version: notifying all subscribers`);
    } else {
      stmts.enqueueProjectSubscribers.run(p.eventId, p.projectId);
    }

    res.status(202).json({ accepted: true, eventId: p.eventId, broadcast });

    // Update the global pinned embed on Discord
    updateGlobalMessage(client).catch(err => {
      console.error(`[Release] Failed to update Discord embed:`, err.message);
    });
  });

  app.post('/api/regenerate-changelog', verifySignature, async (_req, res) => {
    const execFileAsync = promisify(execFile);
    try {
      await execFileAsync('node', ['scripts/generate-changelog.mjs'], { timeout: 15000 });
      res.json({ ok: true });
    } catch (err) {
      console.error('[Changelog] Regeneration failed:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  const port = parseInt(process.env.PORT || '3080', 10);
  const host = process.env.HOST || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`[Server] Listening on http://${host}:${port}`);
  });
}
