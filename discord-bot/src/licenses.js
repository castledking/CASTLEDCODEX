/**
 * License store: reflects what the VPS authorizes. Stored in data/authorized_licenses.json.
 * Each key allows up to maxIps (default 2) server IPs. Keys are created per Discord user (e.g. at /verify).
 * /licenses in Discord reads this file to show license and allow reset IPs.
 */

import { readFile, writeFile, mkdir } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { parseSpigotProfileLink } from './spigot-profile.js';
import { randomUUID } from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const FILE = process.env.AUTHORIZED_LICENSES_PATH
  ? resolve(String(process.env.AUTHORIZED_LICENSES_PATH))
  : join(DATA_DIR, 'authorized_licenses.json');

const DEFAULT_MAX_IPS = 2;

/** @type {Record<string, { ips: string[], maxIps: number, discordUserId?: string }>} */
// storeMap: key -> original entry object from file (keeps platform/profile/note)
let storeMap = new Map();

async function load() {
  try {
    const raw = await readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    // Support two shapes: object map (legacy) or array of entries (editor-backend)
    storeMap = new Map();
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (entry && typeof entry.key === 'string') {
          storeMap.set(String(entry.key), Object.assign({}, entry));
        }
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        const obj = Object.assign({ key: k }, v);
        storeMap.set(String(k), obj);
      }
    }
  } catch {
    storeMap = new Map();
  }
}

async function save() {
  await mkdir(DATA_DIR, { recursive: true });
  // Persist as array of entries to keep compatibility with editor-backend
  const arr = [];
  for (const [key, entry] of storeMap.entries()) {
    const out = Object.assign({}, entry, { key });
    arr.push(out);
  }
  await writeFile(FILE, JSON.stringify(arr, null, 2), 'utf8');
}

let loaded = false;
async function ensureLoaded() {
  if (!loaded) {
    await load();
    loaded = true;
  }
}

function normalizeKey(key) {
  return String(key).trim();
}

function normalizeIp(ip) {
  return String(ip).trim();
}

/**
 * Create a new license key for a Discord user (e.g. on first /verify).
 */
export async function createLicense(discordUserId, maxIps = DEFAULT_MAX_IPS) {
  await ensureLoaded();
  const key = randomUUID().replace(/-/g, '').slice(0, 24);
  const entry = { key, ips: [], maxIps, discordUserId: String(discordUserId) };
  storeMap.set(key, entry);
  await save();
  return key;
}

/**
 * Get license by key. Returns null if not found.
 */
export async function getLicense(key) {
  await ensureLoaded();
  const k = normalizeKey(key);
  const entry = storeMap.get(k);
  if (!entry) return null;
  return {
    ips: entry.ips || [],
    maxIps: entry.maxIps ?? DEFAULT_MAX_IPS,
    discordUserId: entry.discordUserId || entry.discord || entry.discord_username || '',
  };
}

/**
 * Get license for a Discord user (first one linked to them).
 */
export async function getLicenseByDiscordUser(discordUserId) {
  await ensureLoaded();
  const id = String(discordUserId);
  for (const [key, entry] of storeMap.entries()) {
    const d = entry.discordUserId || entry.discord || entry.discord_username || '';
    if (String(d) === id) return { key, ips: entry.ips || [], maxIps: entry.maxIps ?? DEFAULT_MAX_IPS };
  }
  return null;
}

/**
 * Ensure this Discord user has a license; create if not. Returns the key.
 */
export async function getOrCreateLicenseForUser(discordUserId) {
  const existing = await getLicenseByDiscordUser(discordUserId);
  if (existing) return existing.key;
  return createLicense(discordUserId);
}

/**
 * Register a server IP for this license key.
 */
export async function registerIp(key, serverIp) {
  await ensureLoaded();
  const k = normalizeKey(key);
  const ip = normalizeIp(serverIp);
  const entry = storeMap.get(k);
  if (!entry) return { allowed: false, message: 'Invalid license key' };

  const ips = entry.ips || [];
  if (ips.includes(ip)) return { allowed: true, message: 'Already registered' };

  if (ips.length >= (entry.maxIps ?? DEFAULT_MAX_IPS)) {
    return {
      allowed: false,
      message: `License allows ${entry.maxIps ?? DEFAULT_MAX_IPS} server(s). Already in use. Join our Discord for help.`,
    };
  }

  entry.ips = [...ips, ip];
  storeMap.set(k, entry);
  await save();
  return { allowed: true, message: 'Registered' };
}

/**
 * Reset all IPs for a license.
 */
export async function resetIps(key) {
  await ensureLoaded();
  const k = normalizeKey(key);
  const entry = storeMap.get(k);
  if (!entry) return false;
  entry.ips = [];
  storeMap.set(k, entry);
  await save();
  return true;
}

/**
 * Get license info for API / Discord: { key, ips, maxIps } or null.
 */
export async function getLicenseInfo(key) {
  const license = await getLicense(key);
  if (!license) return null;
  return {
    key: normalizeKey(key),
    ips: license.ips || [],
    maxIps: license.maxIps ?? DEFAULT_MAX_IPS,
  };
}

/**
 * Link a Discord username (and optional Discord userId) to an existing entry by profile URL.
 * If an entry with matching `profile` is found, populate its `discord` / `discord_username` / `discordUserId` fields.
 * Returns the key if updated, otherwise null.
 */
export async function linkDiscordToProfile(profileUrl, discordUsername, discordUserId = null) {
  await ensureLoaded();
  if (!profileUrl) return null;
  const url = String(profileUrl).trim();
  const idFromUrl = parseSpigotProfileLink(url);
  for (const [key, entry] of storeMap.entries()) {
    if (!entry.profile) continue;
    const a = String(entry.profile).trim();
    const entryId = parseSpigotProfileLink(a);
    if (a === url || a.endsWith(url) || url.endsWith(a) || (idFromUrl && entryId && idFromUrl === entryId)) {
      if (discordUsername) entry.discord = discordUsername;
      if (discordUserId) entry.discordUserId = String(discordUserId);
      // also keep a fingerprint field
      entry.discord_username = entry.discord || entry.discord_username || '';
      storeMap.set(key, entry);
      await save();
      return key;
    }
  }
  return null;
}
