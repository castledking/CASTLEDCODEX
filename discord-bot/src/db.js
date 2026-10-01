import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';

const dbPath = process.env.DATABASE_PATH || './data/releases.sqlite';
mkdirSync(dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    project_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    channel_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS global_subscriptions (
    user_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS user_subscriptions (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, project_id)
  );

  CREATE TABLE IF NOT EXISTS releases (
    event_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    version TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    release_url TEXT NOT NULL DEFAULT '',
    download_url TEXT NOT NULL DEFAULT '',
    published_at TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL DEFAULT 'pending',
    received_at TEXT NOT NULL DEFAULT (datetime('now')),
    processed_at TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_releases_project_version
    ON releases (project_id, version);

  CREATE TABLE IF NOT EXISTS delivery_jobs (
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    last_error TEXT,
    sent_at TEXT,
    PRIMARY KEY (event_id, user_id)
  );
`);

const stmts = {
  getConfig: db.prepare(`SELECT value FROM config WHERE key = ?`),
  setConfig: db.prepare(`INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)`),

  upsertProject: db.prepare(`
    INSERT OR REPLACE INTO projects (project_id, name, channel_id)
    VALUES (?, ?, ?)
  `),

  getProject: db.prepare(`SELECT * FROM projects WHERE project_id = ?`),

  getAllProjects: db.prepare(`SELECT * FROM projects`),

  latestPerProject: db.prepare(`
    SELECT project_id, version, release_url, published_at
    FROM releases
    WHERE event_id IN (
      SELECT event_id FROM releases r2
      WHERE r2.project_id = releases.project_id
      ORDER BY r2.received_at DESC LIMIT 1
    )
  `),

  latestRelease: db.prepare(`
    SELECT * FROM releases WHERE project_id = ? ORDER BY received_at DESC LIMIT 1
  `),

  subscribe: db.prepare(`
    INSERT OR IGNORE INTO global_subscriptions (user_id) VALUES (?)
  `),

  unsubscribe: db.prepare(`
    DELETE FROM global_subscriptions WHERE user_id = ?
  `),

  isSubscribed: db.prepare(`
    SELECT 1 FROM global_subscriptions WHERE user_id = ?
  `),

  getAllSubscribers: db.prepare(`
    SELECT user_id FROM global_subscriptions
  `),

  getUserSubscriptions: db.prepare(`
    SELECT project_id FROM user_subscriptions WHERE user_id = ?
  `),

  getSubscriptionsByUser: db.prepare(`
    SELECT user_id, GROUP_CONCAT(project_id, ',') AS project_ids
    FROM user_subscriptions
    GROUP BY user_id
    ORDER BY user_id
  `),

  subscribeProject: db.prepare(`
    INSERT OR IGNORE INTO user_subscriptions (user_id, project_id) VALUES (?, ?)
  `),

  unsubscribeProject: db.prepare(`
    DELETE FROM user_subscriptions WHERE user_id = ? AND project_id = ?
  `),

  unsubscribeAllProjects: db.prepare(`
    DELETE FROM user_subscriptions WHERE user_id = ?
  `),

  hasAnySubscription: db.prepare(`
    SELECT 1 FROM user_subscriptions WHERE user_id = ? LIMIT 1
  `),

  getProjectSubscribers: db.prepare(`
    SELECT user_id FROM user_subscriptions WHERE project_id = ?
  `),

  enqueueProjectSubscribers: db.prepare(`
    INSERT OR IGNORE INTO delivery_jobs (event_id, user_id)
    SELECT ?, user_id FROM user_subscriptions WHERE project_id = ?
  `),

  insertRelease: db.prepare(`
    INSERT OR IGNORE INTO releases (event_id, project_id, version, title, description, release_url, download_url, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),

  markReleaseProcessed: db.prepare(`
    UPDATE releases SET status = 'processed', processed_at = datetime('now') WHERE event_id = ?
  `),

  // Every user who subscribed to updates at all, regardless of which projects they picked.
  // Used for a project's inaugural release, where the audience is everyone rather than
  // whoever had already selected the project before it existed.
  enqueueAllSubscribers: db.prepare(`
    INSERT OR IGNORE INTO delivery_jobs (event_id, user_id)
    SELECT ?, user_id FROM global_subscriptions
  `),

  nextDeliveryJobs: db.prepare(`
    SELECT j.event_id, j.user_id, j.attempts,
           r.title, r.version, r.release_url, r.download_url, r.published_at, r.project_id
    FROM delivery_jobs j
    JOIN releases r ON r.event_id = j.event_id
    WHERE j.status = 'pending'
      AND (j.next_attempt_at IS NULL OR j.next_attempt_at <= datetime('now'))
    ORDER BY r.received_at, j.user_id
    LIMIT 10
  `),

  claimJob: db.prepare(`
    UPDATE delivery_jobs SET status = 'sending', attempts = attempts + 1
    WHERE event_id = ? AND user_id = ? AND status = 'pending'
  `),

  markJobSent: db.prepare(`
    UPDATE delivery_jobs SET status = 'sent', sent_at = datetime('now'), last_error = NULL
    WHERE event_id = ? AND user_id = ?
  `),

  markJobFailed: db.prepare(`
    UPDATE delivery_jobs SET status = 'failed', last_error = ?, attempts = ?
    WHERE event_id = ? AND user_id = ?
  `),

  markJobRetry: db.prepare(`
    UPDATE delivery_jobs SET status = 'pending', next_attempt_at = datetime('now', '+' || ? || ' minutes'),
           last_error = ?, attempts = ?
    WHERE event_id = ? AND user_id = ?
  `),
};

export { db, stmts };
