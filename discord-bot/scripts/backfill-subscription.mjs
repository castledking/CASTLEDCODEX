/**
 * Gives every existing subscriber a subscription to a project that was added after they
 * signed up.
 *
 * New projects reach subscribers through syncRoleSubscribers, but only for members with no
 * per-project rows yet: once someone has an explicit selection it is left alone so their
 * picker choices and /subs remove survive. That leaves everyone who subscribed before the
 * project existed silently unsubscribed to it, which is fine for a new plugin and wrong for
 * the release that introduces it.
 *
 * Runs as a dry run unless --apply is passed, and is safe to re-run: the insert is
 * INSERT OR IGNORE, so a subscriber who already has the project is skipped.
 *
 * Usage: node scripts/backfill-subscription.mjs <projectId> [--apply]
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';

const projectId = process.argv[2];
const apply = process.argv.includes('--apply');

if (!projectId || projectId.startsWith('--')) {
  console.error('usage: node scripts/backfill-subscription.mjs <projectId> [--apply]');
  process.exit(2);
}

const dbPath = process.env.DATABASE_PATH || './data/releases.sqlite';
mkdirSync(dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('busy_timeout = 5000');

const known = db.prepare('SELECT 1 FROM projects WHERE project_id = ?').get(projectId);
const allProjectIds = db
  .prepare('SELECT project_id FROM user_subscriptions')
  .all()
  .map(r => r.project_id);
const distinct = new Set(allProjectIds);

console.log(`${apply ? 'APPLY' : 'DRY RUN'}: backfilling '${projectId}'`);
if (!known) {
  // The projects table is populated from projects.json at startup, so this only means the
  // bot is running an older build. Warn but continue: a release will be rejected until it
  // is rebuilt, and this backfill is harmless either way.
  console.warn(`  warning: '${projectId}' is not in the projects table yet — the bot is`);
  console.warn('  probably running an older image. Rebuild it before publishing the release.');
}

// Everyone who is subscribed in any form: the global list is who opted in at all, and the
// per-project rows cover anyone whose global row went missing but who still gets DMs.
const users = new Map();
for (const r of db.prepare('SELECT user_id FROM global_subscriptions').all()) {
  users.set(r.user_id, 'global only');
  distinct.add(r.user_id);
}
for (const r of db.prepare('SELECT DISTINCT user_id, project_id FROM user_subscriptions').all()) {
  users.set(r.user_id, r.project_id);
  distinct.add(r.user_id);
}

const insert = db.prepare(
  'INSERT OR IGNORE INTO user_subscriptions (user_id, project_id) VALUES (?, ?)'
);

let added = 0;
let already = 0;
const run = db.transaction(() => {
  for (const [userId] of users) {
    const has = db
      .prepare('SELECT 1 FROM user_subscriptions WHERE user_id = ? AND project_id = ?')
      .get(userId, projectId);
    if (has) {
      already++;
      continue;
    }
    insert.run(userId, projectId);
    added++;
  }
});

if (apply) {
  run();
} else {
  // Count without writing by replaying what the transaction would do.
  for (const [userId] of users) {
    const has = db
      .prepare('SELECT 1 FROM user_subscriptions WHERE user_id = ? AND project_id = ?')
      .get(userId, projectId);
    if (has) already++;
    else added++;
  }
}

console.log(`  subscribers found : ${users.size}`);
console.log(`  already had it    : ${already}`);
console.log(`  ${apply ? 'added' : 'would add'} : ${added}`);
console.log('');
console.log('  project rows after:');
for (const r of db
  .prepare('SELECT project_id, COUNT(*) c FROM user_subscriptions GROUP BY project_id ORDER BY project_id')
  .all()) {
  const mark = r.project_id === projectId ? '  <-' : '';
  console.log(`    ${String(r.project_id).padEnd(20)} ${String(r.c).padStart(3)}${mark}`);
}

if (!apply) console.log('\nre-run with --apply to make these changes');
