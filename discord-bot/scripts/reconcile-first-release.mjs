/**
 * Undoes a subscription backfill for users who curate their selection.
 *
 * The backfill gives every subscriber a project so an inaugural release reaches them. That is
 * right for people who never touched the picker, and wrong for people who deliberately removed
 * something: it silently puts back the choice they made. Since the inaugural release is now
 * broadcast via global_send_version instead, the backfilled rows are only needed to make the
 * project appear in their picker, and the people who curated should not be given it.
 *
 * Keeps the project for anyone subscribed to every other project (they never touched the
 * picker) and removes it from everyone else, restoring their pre-backfill state.
 *
 * Usage: node scripts/reconcile-first-release.mjs <projectId> [--apply]
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';

const projectId = process.argv[2];
const apply = process.argv.includes('--apply');
if (!projectId || projectId.startsWith('--')) {
  console.error('usage: node scripts/reconcile-first-release.mjs <projectId> [--apply]');
  process.exit(2);
}

const dbPath = process.env.DATABASE_PATH || './data/releases.sqlite';
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma('busy_timeout = 5000');

const otherProjects = db
  .prepare('SELECT DISTINCT project_id FROM user_subscriptions WHERE project_id != ?')
  .all(projectId)
  .map(r => r.project_id);

const users = db
  .prepare(`SELECT DISTINCT user_id FROM user_subscriptions
            WHERE project_id = ? OR user_id IN (SELECT user_id FROM global_subscriptions)`)
  .all(projectId)
  .map(r => r.user_id);

const has = db.prepare('SELECT 1 FROM user_subscriptions WHERE user_id = ? AND project_id = ?');
const others = db.prepare(
  'SELECT project_id FROM user_subscriptions WHERE user_id = ? AND project_id != ?'
);
const drop = db.prepare('DELETE FROM user_subscriptions WHERE user_id = ? AND project_id = ?');

console.log(`${apply ? 'APPLY' : 'DRY RUN'}: reconciling '${projectId}'`);
console.log(`  other projects considered: ${otherProjects.join(', ') || 'none'}`);

const keep = [];
const remove = [];
for (const userId of users) {
  const mine = others.all(userId, projectId).map(r => r.project_id);
  const complete = otherProjects.every(p => mine.includes(p));
  (complete ? keep : remove).push({ userId, missing: otherProjects.filter(p => !mine.includes(p)) });
}

const run = db.transaction(() => {
  for (const { userId } of remove) drop.run(userId, projectId);
});

if (apply) run();

console.log(`  keep (subscribed to every other project): ${keep.length}`);
for (const { userId } of remove) {
  console.log(`  ${apply ? 'removed from' : 'would remove'} ${userId}  (missing: ${remove.find(r => r.userId === userId).missing.join(', ') || 'nothing else'})`);
}
console.log(`  '${projectId}' subscribers now: ${db.prepare('SELECT COUNT(*) c FROM user_subscriptions WHERE project_id = ?').get(projectId).c}`);
if (!apply) console.log('\nre-run with --apply to make these changes');
