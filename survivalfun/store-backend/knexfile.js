import 'dotenv/config';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const client = process.env.DATABASE_CLIENT || 'better-sqlite3';

function connection() {
  if (client === 'better-sqlite3') {
    const filename = resolve(process.env.DATABASE_FILENAME || './data/store.sqlite3');
    mkdirSync(dirname(filename), { recursive: true });
    return { filename };
  }
  if (!process.env.DATABASE_URL) {
    throw new Error(`DATABASE_URL is required for client "${client}"`);
  }
  return process.env.DATABASE_URL;
}

const base = {
  client,
  connection: connection(),
  useNullAsDefault: client === 'better-sqlite3',
  pool: client === 'better-sqlite3' ? { min: 1, max: 1 } : { min: 2, max: 10 },
  migrations: { directory: './migrations' },
  seeds: { directory: './seeds' },
};

export default {
  development: base,
  test: base,
  production: base,
};
