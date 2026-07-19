import { scryptSync, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { now } from '../db.js';

/** Password hashes look like: scrypt$N$r$p$saltHex$hashHex */
export function hashPassword(password, { N = 16384, r = 8, p = 1 } = {}) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltHex, hashHex] = String(stored || '').split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p),
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const SESSION_COOKIE = 'sfs_admin';

export function sessionCookieName() { return SESSION_COOKIE; }

export async function createSession(db, username) {
  const token = randomBytes(32).toString('hex');
  const csrf = randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + config.admin.sessionTtlHours * 3600_000).toISOString();
  await db('admin_sessions').insert({
    token_hash: createHash('sha256').update(token).digest('hex'),
    username,
    csrf_token: csrf,
    created_at: now(),
    expires_at: expires,
  });
  return { token, csrf, expires };
}

export async function getSession(db, token) {
  if (typeof token !== 'string' || token.length !== 64) return null;
  const hash = createHash('sha256').update(token).digest('hex');
  const session = await db('admin_sessions').where({ token_hash: hash }).first();
  if (!session) return null;
  if (session.expires_at < now()) {
    await db('admin_sessions').where({ token_hash: hash }).del();
    return null;
  }
  return session;
}

export async function destroySession(db, token) {
  if (typeof token !== 'string') return;
  const hash = createHash('sha256').update(token).digest('hex');
  await db('admin_sessions').where({ token_hash: hash }).del();
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function sessionCookie(token, expiresIso) {
  const attrs = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Expires=${new Date(expiresIso).toUTCString()}`,
  ];
  if (config.isProduction) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${config.isProduction ? '; Secure' : ''}`;
}
