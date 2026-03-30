/**
 * Verification store: tracks which Discord usernames and/or Spigot user IDs
 * are verified for which Spigot resources. You populate this from SpigotMC's
 * author dashboard (buyers list) or from contact details (Discord username).
 */

import { readFile, writeFile, mkdir } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { parseSpigotProfileLink } from './spigot-profile.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const FILE = join(DATA_DIR, 'verified.json');

/**
 * Store shape: { [resourceId]: { discord: { [usernameLower]: true }, spigot: { [userId]: true } } }
 * Legacy: { [resourceId]: { [key]: true } } with string keys → migrated to discord.
 */
let store = {};

function normalizeUsername(name) {
  return String(name).trim().toLowerCase();
}

function normalizeSpigotId(id) {
  const s = String(id).trim().replace(/\D/g, '');
  return s || null;
}

function getResourceEntry(resourceId) {
  const key = String(resourceId);
  if (!store[key]) store[key] = { discord: {}, spigot: {} };
  const entry = store[key];
  // Migrate legacy format (flat discord usernames)
  if (!entry.discord && !entry.spigot && typeof entry === 'object') {
    const discord = {};
    for (const k of Object.keys(entry)) {
      if (entry[k]) discord[k] = true;
    }
    store[key] = { discord, spigot: {} };
    return store[key];
  }
  entry.discord = entry.discord || {};
  entry.spigot = entry.spigot || {};
  return entry;
}

async function load() {
  try {
    const raw = await readFile(FILE, 'utf8');
    store = JSON.parse(raw);
    if (typeof store !== 'object' || store === null) store = {};
  } catch {
    store = {};
  }
}

async function save() {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(store, null, 2), 'utf8');
}

let loaded = false;
async function ensureLoaded() {
  if (!loaded) {
    await load();
    loaded = true;
  }
}

/**
 * Check if a Discord username OR Spigot user ID is verified for a resource.
 */
export async function isVerifiedByDiscord(resourceId, discordUsername) {
  await ensureLoaded();
  const entry = getResourceEntry(resourceId);
  const user = normalizeUsername(discordUsername);
  return !!(entry.discord && entry.discord[user]);
}

export async function isVerifiedBySpigotId(resourceId, spigotUserId) {
  await ensureLoaded();
  const id = normalizeSpigotId(spigotUserId);
  if (!id) return false;
  const entry = getResourceEntry(resourceId);
  return !!(entry.spigot && entry.spigot[id]);
}

/**
 * Check if user is verified for this resource (by Discord username or Spigot ID).
 */
export async function isVerified(resourceId, discordUsername, spigotUserId = null) {
  if (discordUsername && (await isVerifiedByDiscord(resourceId, discordUsername))) return true;
  if (spigotUserId && (await isVerifiedBySpigotId(resourceId, spigotUserId))) return true;
  return false;
}

/**
 * Get all resource IDs this Discord username or Spigot ID is verified for (their "license").
 */
export async function getVerifiedResourceIds(discordUsername, spigotUserId = null) {
  await ensureLoaded();
  const ids = new Set();
  const discordNorm = discordUsername ? normalizeUsername(discordUsername) : null;
  const spigotNorm = spigotUserId ? normalizeSpigotId(spigotUserId) : null;
  for (const resourceId of Object.keys(store)) {
    const entry = getResourceEntry(resourceId);
    if (discordNorm && entry.discord && entry.discord[discordNorm]) ids.add(resourceId);
    if (spigotNorm && entry.spigot && entry.spigot[spigotNorm]) ids.add(resourceId);
  }
  return Array.from(ids);
}

/**
 * Add a Discord username as verified for a resource (admin only).
 */
export async function addVerifiedDiscord(resourceId, discordUsername) {
  await ensureLoaded();
  const entry = getResourceEntry(resourceId);
  entry.discord[normalizeUsername(discordUsername)] = true;
  await save();
  return true;
}

/**
 * Add a Spigot user ID (or profile URL) as verified for a resource.
 */
export async function addVerifiedSpigot(resourceId, spigotUserIdOrProfileUrl) {
  await ensureLoaded();
  const fromUrl = parseSpigotProfileLink(spigotUserIdOrProfileUrl);
  const id = fromUrl || normalizeSpigotId(spigotUserIdOrProfileUrl);
  if (!id) return false;
  const entry = getResourceEntry(resourceId);
  entry.spigot[id] = true;
  await save();
  return true;
}

/**
 * Add verified by Discord username or by Spigot profile link / user ID.
 */
export async function addVerified(resourceId, discordUsernameOrSpigot) {
  const input = String(discordUsernameOrSpigot).trim();
  const fromUrl = parseSpigotProfileLink(input);
  if (fromUrl) return addVerifiedSpigot(resourceId, input);
  if (/^\d+$/.test(input)) return addVerifiedSpigot(resourceId, input);
  return addVerifiedDiscord(resourceId, input);
}

/**
 * Remove by Discord username or Spigot ID or profile URL.
 */
export async function removeVerified(resourceId, discordUsernameOrSpigotId) {
  await ensureLoaded();
  const entry = getResourceEntry(resourceId);
  const fromUrl = parseSpigotProfileLink(discordUsernameOrSpigotId);
  const asSpigot = fromUrl || (/^\d+$/.test(String(discordUsernameOrSpigotId).trim()) ? normalizeSpigotId(discordUsernameOrSpigotId) : null);
  if (asSpigot && entry.spigot[asSpigot]) {
    delete entry.spigot[asSpigot];
    await save();
    return true;
  }
  const user = normalizeUsername(discordUsernameOrSpigotId);
  if (entry.discord[user]) {
    delete entry.discord[user];
    await save();
    return true;
  }
  return false;
}

/**
 * List all verified for a resource (discord usernames and spigot IDs).
 */
export async function listVerified(resourceId) {
  await ensureLoaded();
  const entry = getResourceEntry(resourceId);
  const discord = Object.keys(entry.discord || {});
  const spigot = Object.keys(entry.spigot || {});
  return { discord, spigot };
}

/**
 * Merge synced buyer data from SpigotMC (e.g. from sync-buyers script).
 * Each item: { resourceId, spigotId, discordUsername? }.
 * Adds all Spigot IDs and any Discord usernames (from profile/contact) so users can /verify with no link.
 */
export async function mergeSynced(entries) {
  await ensureLoaded();
  for (const { resourceId, spigotId, discordUsername } of entries) {
    const rid = String(resourceId);
    const sid = normalizeSpigotId(spigotId);
    if (!rid || !sid) continue;
    const entry = getResourceEntry(rid);
    entry.spigot[sid] = true;
    if (discordUsername && String(discordUsername).trim()) {
      entry.discord[normalizeUsername(discordUsername)] = true;
    }
  }
  await save();
}

/**
 * Scrape a public SpigotMC profile URL for a Discord username (best-effort).
 * Returns a username string (e.g. "name#1234" or plain username) or null.
 */
export async function scrapeDiscordFromProfileLink(profileUrl) {
  try {
    const res = await fetch(String(profileUrl).trim(), { redirect: 'follow' });
    if (!res.ok) return null;
    const body = await res.text();
    const lower = body.toLowerCase();
    if (!lower.includes('discord')) return null;
    const patterns = [
      /discord[:\s\-]*@?([a-zA-Z0-9_.-]{2,32})/i,
      /discord\.com\/users\/(\d+)/i,
      /(?:username|user|discord)\s*[:\-]\s*([a-zA-Z0-9_.-]{2,32})/i,
    ];
    for (const re of patterns) {
      const m = body.match(re);
      if (m && m[1]) return m[1].trim();
    }
    return null;
  } catch {
    return null;
  }
}
