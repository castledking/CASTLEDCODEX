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

  CREATE TABLE IF NOT EXISTS xp_users (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    messages INTEGER NOT NULL DEFAULT 0,
    last_xp_at INTEGER,
    last_message TEXT,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS tickets (
    channel_id TEXT PRIMARY KEY,
    channel_name TEXT,
    guild_id TEXT NOT NULL,
    message_id TEXT,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    project TEXT NOT NULL,
    project_label TEXT NOT NULL,
    type TEXT NOT NULL,
    type_label TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    claimed_by TEXT,
    claimed_by_name TEXT,
    created_at TEXT NOT NULL,
    closed_at TEXT,
    closed_by TEXT,
    closed_by_name TEXT,
    close_reason TEXT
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

  // Everyone who follows at least one project, whichever it is. Used for a project's inaugural
  // release, where the audience is everyone rather than whoever had already selected the project
  // before it existed. The project selections decide, not global_subscriptions: the picker does
  // not write there, and someone who deselected everything was told they get no more DMs.
  enqueueAllSubscribers: db.prepare(`
    INSERT OR IGNORE INTO delivery_jobs (event_id, user_id)
    SELECT DISTINCT ?, user_id FROM user_subscriptions
  `),

  // Rows are only ever added, so the row order is the order in which releases were announced.
  hasEarlierRelease: db.prepare(`
    SELECT 1 FROM releases
    WHERE project_id = @projectId
      AND rowid < COALESCE(
        (SELECT rowid FROM releases WHERE project_id = @projectId AND version = @version),
        9223372036854775807)
    LIMIT 1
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

  // --- Tickets ---
  insertTicket: db.prepare(`
    INSERT INTO tickets (
      channel_id, channel_name, guild_id, user_id, username,
      project, project_label, type, type_label, details, created_at
    )
    VALUES (
      @channel_id, @channel_name, @guild_id, @user_id, @username,
      @project, @project_label, @type, @type_label, @details, @created_at
    )
  `),

  getTicket: db.prepare(`SELECT * FROM tickets WHERE channel_id = ?`),

  setTicketMessage: db.prepare(`UPDATE tickets SET message_id = ? WHERE channel_id = ?`),

  setTicketClaimed: db.prepare(`
    UPDATE tickets SET claimed_by = ?, claimed_by_name = ? WHERE channel_id = ?
  `),

  closeTicket: db.prepare(`
    UPDATE tickets
    SET status = 'closed', closed_at = ?, closed_by = ?, closed_by_name = ?, close_reason = ?
    WHERE channel_id = ?
  `),

  // --- XP / activity roles ---
  getXpUser: db.prepare(`SELECT * FROM xp_users WHERE guild_id = ? AND user_id = ?`),

  allXpUsers: db.prepare(`SELECT * FROM xp_users WHERE guild_id = ?`),

  upsertXpUser: db.prepare(`
    INSERT INTO xp_users (guild_id, user_id, xp, messages, last_xp_at, last_message)
    VALUES (@guild_id, @user_id, @xp, @messages, @last_xp_at, @last_message)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET
      xp = excluded.xp,
      messages = excluded.messages,
      last_xp_at = excluded.last_xp_at,
      last_message = excluded.last_message
  `),

  setXpLastMessage: db.prepare(`
    INSERT INTO xp_users (guild_id, user_id, xp, messages, last_message)
    VALUES (?, ?, 0, 0, ?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET last_message = excluded.last_message
  `),
};

export { db, stmts };
