import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';

const dbPath = process.env.DATABASE_PATH || './data/releases.sqlite';
mkdirSync(dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    project_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (project_id, user_id)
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
  upsertProject: db.prepare(`
    INSERT OR REPLACE INTO projects (project_id, name, channel_id, message_id)
    VALUES (?, ?, ?, ?)
  `),

  getProject: db.prepare(`SELECT * FROM projects WHERE project_id = ?`),

  getAllProjects: db.prepare(`SELECT * FROM projects`),

  updateMessageId: db.prepare(`UPDATE projects SET message_id = ? WHERE project_id = ?`),

  subscribe: db.prepare(`
    INSERT OR IGNORE INTO subscriptions (project_id, user_id) VALUES (?, ?)
  `),

  unsubscribe: db.prepare(`
    DELETE FROM subscriptions WHERE project_id = ? AND user_id = ?
  `),

  isSubscribed: db.prepare(`
    SELECT 1 FROM subscriptions WHERE project_id = ? AND user_id = ?
  `),

  getSubscribers: db.prepare(`
    SELECT user_id FROM subscriptions WHERE project_id = ?
  `),

  insertRelease: db.prepare(`
    INSERT OR IGNORE INTO releases (event_id, project_id, version, title, description, release_url, download_url, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),

  markReleaseProcessed: db.prepare(`
    UPDATE releases SET status = 'processed', processed_at = datetime('now') WHERE event_id = ?
  `),

  enqueueSubscribers: db.prepare(`
    INSERT OR IGNORE INTO delivery_jobs (event_id, user_id)
    SELECT ?, user_id FROM subscriptions WHERE project_id = ?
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
