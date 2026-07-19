import knex from 'knex';
import { config } from './config.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function buildKnexConfig(overrides = {}) {
  const client = overrides.client || config.database.client;
  let connection;
  if (client === 'better-sqlite3') {
    const filename = overrides.filename || resolve(config.database.filename);
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    connection = { filename };
  } else {
    connection = overrides.url || config.database.url;
    if (!connection) throw new Error(`DATABASE_URL is required for client "${client}"`);
  }
  return {
    client,
    connection,
    useNullAsDefault: client === 'better-sqlite3',
    pool: client === 'better-sqlite3' ? { min: 1, max: 1 } : { min: 2, max: 10 },
    migrations: { directory: new URL('../migrations', import.meta.url).pathname },
    seeds: { directory: new URL('../seeds', import.meta.url).pathname },
  };
}

export function createDb(overrides = {}) {
  return knex(buildKnexConfig(overrides));
}

/** JSON columns are stored as text for cross-dialect portability. */
export function readJson(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function writeJson(value) {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

export function now() {
  return new Date().toISOString();
}
