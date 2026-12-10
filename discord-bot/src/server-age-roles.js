import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Events, PermissionFlagsBits } from 'discord.js';
import { getRolePromotion, reportRolePromotion } from './role-promotions.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// server-age-roles.md lists one role per line: "<roleId> - <Name>, <time required>".
export const DEFAULT_SERVER_AGE_ROLES_PATH =
  process.env.SERVER_AGE_ROLES_PATH?.trim() || join(__dirname, '..', 'server-age-roles.md');

const REASON = 'Server age role sync';
const DEFAULT_SWEEP_INTERVAL_MS = 3_600_000; // 1 hour

// Millisecond lengths used for the plain-age check. Calendar units (month/year)
// additionally get a calendar-aware cutoff check in memberQualifies().
const UNIT_MS = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000, // 30 days
  year: 31_536_000_000, // 365 days
};

const UNIT_ALIASES = {
  s: 'second', sec: 'second', secs: 'second', second: 'second', seconds: 'second',
  m: 'minute', min: 'minute', mins: 'minute', minute: 'minute', minutes: 'minute',
  h: 'hour', hr: 'hour', hrs: 'hour', hour: 'hour', hours: 'hour',
  d: 'day', day: 'day', days: 'day',
  w: 'week', wk: 'week', wks: 'week', week: 'week', weeks: 'week',
  mo: 'month', mos: 'month', month: 'month', months: 'month',
  y: 'year', yr: 'year', yrs: 'year', year: 'year', years: 'year',
};

const NEW_MEMBER_RE = /\b(new\s*member|new|none|immediately|no\s+time)\b/;

const LINE_RE = /^(?:[-*+]\s+)?(\d+)\s*(?:[-–—:])?\s*(.*)$/;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** Parse a human duration like "new member", "1 week", "3 months", "1 year". */
export function parseDuration(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (NEW_MEMBER_RE.test(lower) || lower === '0') {
    return { amount: 0, unit: 'day' };
  }

  const match = lower.match(/(\d+(?:\.\d+)?)\s*([a-z]+)/);
  if (!match) return null;
  const amount = Number.parseFloat(match[1]);
  const unit = UNIT_ALIASES[match[2]];
  if (!Number.isFinite(amount) || !unit) return null;
  return { amount, unit };
}

/** Milliseconds a duration represents (approximate for calendar units). */
export function durationMs(duration) {
  if (!duration || !Number.isFinite(duration.amount)) return 0;
  const unitMs = UNIT_MS[duration.unit];
  if (!Number.isFinite(unitMs)) return Number.NaN;
  return duration.amount * unitMs;
}

/**
 * Parse server-age-roles.md content into ascending tiers:
 *   [{ roleId, name, duration: { amount, unit }, requiredMs }, ...]
 * Non-matching lines (headings, blanks, comments) are ignored.
 */
export function parseServerAgeRoles(markdown) {
  const tiers = [];
  const lines = String(markdown ?? '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) continue; // markdown heading
    if (line.startsWith('//') || line.startsWith('<!--')) continue; // comments
    if (line.startsWith('>')) continue; // blockquote

    const match = line.match(LINE_RE);
    if (!match) continue;

    const roleId = match[1];
    const rest = (match[2] ?? '').trim();
    if (!rest) continue;

    let name = rest;
    let durationText = rest;
    const commaIdx = rest.indexOf(',');
    if (commaIdx >= 0) {
      name = rest.slice(0, commaIdx).trim();
      durationText = rest.slice(commaIdx + 1).trim();
    }

    const duration = parseDuration(durationText) ?? parseDuration(name) ?? { amount: 0, unit: 'day' };
    name = name || `Role ${roleId}`;

    tiers.push({ roleId, name, duration, requiredMs: durationMs(duration) });
  }

  tiers.sort((a, b) => a.requiredMs - b.requiredMs);
  return tiers;
}

/** Read + parse the server age roles markdown file. Missing file => empty list. */
export function loadServerAgeRoles(configPath = DEFAULT_SERVER_AGE_ROLES_PATH) {
  let markdown;
  try {
    markdown = readFileSync(configPath, 'utf-8');
  } catch (err) {
    console.warn(`[ServerAgeRoles] Cannot read ${configPath}: ${err.message}`);
    return [];
  }
  const tiers = parseServerAgeRoles(markdown);
  if (tiers.length === 0) {
    console.warn(`[ServerAgeRoles] No roles parsed from ${configPath}`);
  }
  return tiers;
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) {
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : Number(value);
  }
  return Number.NaN;
}

/** Shift a date by a signed amount; calendar-aware (UTC) for month/year. */
function shiftDate(date, unit, amount) {
  const out = new Date(date.getTime());
  if (unit === 'month' || unit === 'year') {
    const dayOfMonth = out.getUTCDate();
    out.setUTCDate(1);
    if (unit === 'month') out.setUTCMonth(out.getUTCMonth() + amount);
    else out.setUTCFullYear(out.getUTCFullYear() + amount);
    // Clamp to last day of target month (e.g. Jan 31 -> Feb 28/29).
    const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
    out.setUTCDate(Math.min(dayOfMonth, lastDay));
    return out;
  }
  const ms = UNIT_MS[unit];
  if (!Number.isFinite(ms)) return out;
  return new Date(out.getTime() + amount * ms);
}

/**
 * Is a member who joined at joinedAt old enough (in server) for `duration`?
 * Qualifies if plain age >= required ms, OR a calendar-aware cutoff passes
 * (covers 28/29/31-day months and leap years). Boundary is inclusive.
 */
export function memberQualifies(joinedAt, duration, now = new Date()) {
  const joinedMs = toMs(joinedAt);
  const nowMs = toMs(now);
  if (!Number.isFinite(joinedMs) || !Number.isFinite(nowMs)) return false;

  const amount = Number(duration?.amount ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) return joinedMs <= nowMs; // no time required

  const ageMs = nowMs - joinedMs;
  if (ageMs < 0) return false; // joined in the future

  const requiredMs = durationMs(duration);
  if (!Number.isFinite(requiredMs)) return false;
  if (ageMs >= requiredMs) return true;

  // Calendar-aware: joined + duration <= now (correct 28/29/31-day months,
  // leap years, month-end clamping; timezone-independent).
  return shiftDate(new Date(joinedMs), duration.unit, amount).getTime() <= nowMs;
}

/** Earliest epoch-ms at which memberQualifies(joinedAt, duration, …) becomes true. */
export function nextQualifyAtMs(joinedAt, duration) {
  const joinedMs = toMs(joinedAt);
  if (!Number.isFinite(joinedMs)) return null;
  const amount = Number(duration?.amount ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) return joinedMs;
  const requiredMs = durationMs(duration);
  const byMs = Number.isFinite(requiredMs) ? joinedMs + requiredMs : Number.POSITIVE_INFINITY;
  const byCalendar = shiftDate(new Date(joinedMs), duration.unit, amount).getTime();
  return Math.min(byMs, byCalendar);
}

/** Highest tier (largest required time) the member qualifies for, or null. */
export function resolveServerAgeRole(joinedAt, tiers, now = new Date()) {
  if (!Array.isArray(tiers) || tiers.length === 0) return null;
  let target = null;
  let targetRequiredMs = -Infinity;
  for (const tier of tiers) {
    if (!memberQualifies(joinedAt, tier.duration, now)) continue;
    const requiredMs = Number(tier.requiredMs ?? durationMs(tier.duration)) || 0;
    if (requiredMs >= targetRequiredMs) {
      target = tier;
      targetRequiredMs = requiredMs;
    }
  }
  return target;
}

// ---------------------------------------------------------------------------
// Member inspection
// ---------------------------------------------------------------------------

export function getJoinedTimestampMs(member) {
  if (Number.isFinite(member?.joinedTimestamp)) return member.joinedTimestamp;
  const joinedAt = member?.joinedAt ?? member?.joined_at; // GuildMember or APIInteractionGuildMember
  if (joinedAt) {
    const t = new Date(joinedAt).getTime();
    if (Number.isFinite(t)) return t;
  }
  return null;
}

export function getHeldRoleIds(member) {
  const ids = new Set();
  const cache = member?.roles?.cache;
  if (!cache) return ids;

  if (typeof cache.keys === 'function' && typeof cache.has === 'function') {
    for (const key of cache.keys()) ids.add(String(key));
    return ids;
  }
  if (Array.isArray(cache)) {
    for (const role of cache) ids.add(typeof role === 'string' ? role : String(role?.id));
    return ids;
  }
  if (typeof cache === 'object') {
    for (const [key, role] of Object.entries(cache)) ids.add(String(role?.id ?? key));
  }
  return ids;
}

export function describeMember(member) {
  return member?.user?.tag ?? member?.user?.username ?? member?.id ?? 'unknown';
}

// ---------------------------------------------------------------------------
// Syncing
// ---------------------------------------------------------------------------

/**
 * Reconcile one member's server-age roles.
 * - Adds the highest appropriate managed role (skipping bots / unknown join dates).
 * - With removeStale, removes OTHER roles managed by server-age-roles.md,
 *   but only after the appropriate role is in place. Never touches unmanaged roles.
 */
export async function syncMemberServerAgeRoles(member, tiers, {
  now = new Date(),
  reason = REASON,
  removeStale = true,
  dryRun = false,
  logger = console,
} = {}) {
  const result = {
    memberId: member?.id ?? null,
    member: describeMember(member),
    targetRoleId: null,
    targetRoleName: null,
    added: [],
    removed: [],
    alreadyCorrect: false,
    skipped: null,
    errors: [],
  };

  if (!member?.id) { result.skipped = 'no-member'; return result; }
  if (member.user?.bot || member.bot) { result.skipped = 'bot'; return result; }
  if (!Array.isArray(tiers) || tiers.length === 0) { result.skipped = 'no-tiers'; return result; }

  const joinedMs = getJoinedTimestampMs(member);
  if (joinedMs == null) { result.skipped = 'unknown-join-date'; return result; }

  const target = resolveServerAgeRole(joinedMs, tiers, now);
  const targetRoleId = target?.roleId ?? null;
  result.targetRoleId = targetRoleId;
  result.targetRoleName = target?.name ?? null;

  const managedRoleIds = new Set(tiers.map(t => t.roleId));
  const heldRoleIds = getHeldRoleIds(member);
  let promotion = null;

  let targetSatisfied = !targetRoleId || heldRoleIds.has(targetRoleId);

  if (targetRoleId && !heldRoleIds.has(targetRoleId)) {
    try {
      if (!dryRun) {
        await member.roles.add(targetRoleId, reason);
        promotion = getRolePromotion(tiers, heldRoleIds, target);
      }
      result.added.push(targetRoleId);
      heldRoleIds.add(targetRoleId);
      targetSatisfied = true;
      logger?.log?.(`[ServerAgeRoles] ${result.member}: + ${target.name} (${targetRoleId})`);
    } catch (err) {
      targetSatisfied = false;
      result.errors.push({ action: 'add', roleId: targetRoleId, message: err?.message ?? String(err) });
      logger?.warn?.(`[ServerAgeRoles] ${result.member}: failed to add ${targetRoleId}: ${err?.message}`);
    }
  }

  if (removeStale && targetSatisfied) {
    for (const roleId of [...heldRoleIds]) {
      if (!managedRoleIds.has(roleId)) continue;
      if (roleId === targetRoleId) continue;
      try {
        if (!dryRun) await member.roles.remove(roleId, reason);
        result.removed.push(roleId);
        heldRoleIds.delete(roleId);
        logger?.log?.(`[ServerAgeRoles] ${result.member}: - stale role (${roleId})`);
      } catch (err) {
        result.errors.push({ action: 'remove', roleId, message: err?.message ?? String(err) });
        logger?.warn?.(`[ServerAgeRoles] ${result.member}: failed to remove ${roleId}: ${err?.message}`);
      }
    }
  }

  result.alreadyCorrect =
    result.added.length === 0 && result.removed.length === 0 && result.errors.length === 0;
  await reportRolePromotion(member, promotion, { track: 'Community Seniority', logger });
  return result;
}

/** Sweep every member of one guild. */
export async function syncGuildServerAgeRoles(guild, tiers, {
  now = new Date(),
  logger = console,
  ...memberOptions
} = {}) {
  const stats = {
    guildId: guild?.id ?? null,
    guildName: guild?.name ?? null,
    membersScanned: 0,
    membersUpdated: 0,
    rolesAdded: 0,
    rolesRemoved: 0,
    skipped: 0,
    errors: 0,
    members: [],
  };

  if (!guild) { stats.errors += 1; return stats; }

  const me = guild.members?.me;
  if (me && !me.permissions?.has?.(PermissionFlagsBits.ManageRoles)) {
    logger?.warn?.(`[ServerAgeRoles] Bot lacks Manage Roles in guild ${guild.id}; role changes may fail`);
  }

  let members;
  try {
    members = await guild.members.fetch();
  } catch (err) {
    logger?.warn?.(`[ServerAgeRoles] members.fetch() failed in guild ${guild.id}: ${err.message}; using cache`);
    members = guild.members?.cache;
  }

  const list = members && typeof members.values === 'function'
    ? [...members.values()]
    : [...(members ?? [])];

  for (const member of list) {
    const result = await syncMemberServerAgeRoles(member, tiers, { now, logger, ...memberOptions });
    stats.membersScanned += 1;
    stats.rolesAdded += result.added.length;
    stats.rolesRemoved += result.removed.length;
    stats.errors += result.errors.length;
    if (result.skipped) stats.skipped += 1;
    if (result.added.length > 0 || result.removed.length > 0) stats.membersUpdated += 1;
    stats.members.push(result);
  }

  return stats;
}

async function resolveGuilds(client, guildId, logger) {
  if (!client?.guilds) return [];
  if (guildId) {
    let guild = client.guilds.cache?.get?.(guildId) ?? null;
    if (!guild && typeof client.guilds.fetch === 'function') {
      try { guild = await client.guilds.fetch(guildId); } catch { guild = null; }
    }
    if (!guild) {
      logger?.warn?.(`[ServerAgeRoles] Guild ${guildId} not found`);
      return [];
    }
    return [guild];
  }
  // On ready, client.guilds.cache already holds full Guild objects from the gateway.
  return client.guilds.cache ? [...client.guilds.cache.values()] : [];
}

/**
 * Full reconciliation sweep across guilds. Used on rebuild/restart, on a
 * periodic timer, and by the standalone `sync-server-age-roles` script.
 */
export async function reconcileServerAgeRoles(client, {
  tiers,
  configPath = DEFAULT_SERVER_AGE_ROLES_PATH,
  guildId = process.env.GUILD_ID?.trim() || null,
  now = new Date(),
  logger = console,
  ...memberOptions
} = {}) {
  const resolvedTiers = tiers ?? loadServerAgeRoles(configPath);
  const stats = {
    tiers: resolvedTiers.length,
    guildsScanned: 0,
    membersScanned: 0,
    membersUpdated: 0,
    rolesAdded: 0,
    rolesRemoved: 0,
    skipped: 0,
    errors: 0,
    guilds: [],
  };

  if (resolvedTiers.length === 0) {
    logger?.warn?.(`[ServerAgeRoles] No tiers configured; nothing to do`);
    return stats;
  }

  const guilds = await resolveGuilds(client, guildId, logger);
  for (const guild of guilds) {
    const g = await syncGuildServerAgeRoles(guild, resolvedTiers, { now, logger, ...memberOptions });
    stats.guildsScanned += 1;
    stats.membersScanned += g.membersScanned;
    stats.membersUpdated += g.membersUpdated;
    stats.rolesAdded += g.rolesAdded;
    stats.rolesRemoved += g.rolesRemoved;
    stats.skipped += g.skipped;
    stats.errors += g.errors;
    stats.guilds.push(g);
  }

  logger?.log?.(
    `[ServerAgeRoles] Reconciliation complete: scanned ${stats.membersScanned} member(s) ` +
    `across ${stats.guildsScanned} guild(s); +${stats.rolesAdded}/-${stats.rolesRemoved} role change(s), ` +
    `${stats.membersUpdated} member(s) updated, ${stats.errors} error(s)`,
  );
  return stats;
}

// ---------------------------------------------------------------------------
// Ongoing automatic manager
// ---------------------------------------------------------------------------

function parseSweepInterval(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_SWEEP_INTERVAL_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_SWEEP_INTERVAL_MS;
}

/**
 * Wire up the automatic server age role manager:
 * - one full reconciliation sweep immediately (covers rebuild/restart),
 * - new members get reconciled on guildMemberAdd,
 * - periodic re-sweep so members are promoted as they age (interval 0 disables).
 * Re-reads server-age-roles.md on every sweep, so edits apply without code changes.
 */
export function startServerAgeRoleManager(client, {
  configPath = DEFAULT_SERVER_AGE_ROLES_PATH,
  guildId = process.env.GUILD_ID?.trim() || null,
  sweepIntervalMs = parseSweepInterval(process.env.SERVER_AGE_ROLES_SWEEP_INTERVAL_MS),
  removeStale = true,
  logger = console,
} = {}) {
  let sweeping = false;

  async function sweep() {
    if (sweeping) return null;
    sweeping = true;
    try {
      return await reconcileServerAgeRoles(client, { configPath, guildId, removeStale, logger });
    } catch (err) {
      logger?.error?.(`[ServerAgeRoles] Sweep failed: ${err?.message ?? err}`);
      return null;
    } finally {
      sweeping = false;
    }
  }

  async function applyToMember(member) {
    try {
      if (guildId && member?.guild?.id !== guildId) return;
      const tiers = loadServerAgeRoles(configPath);
      if (tiers.length === 0) return;
      await syncMemberServerAgeRoles(member, tiers, { removeStale, logger });
    } catch (err) {
      logger?.error?.(`[ServerAgeRoles] guildMemberAdd handling failed: ${err?.message ?? err}`);
    }
  }

  const onGuildMemberAdd = (member) => { void applyToMember(member); };
  client.on(Events.GuildMemberAdd, onGuildMemberAdd);

  let timer = null;
  if (sweepIntervalMs > 0) {
    timer = setInterval(() => { void sweep(); }, sweepIntervalMs);
    timer.unref?.();
  }

  // Rebuild/restart reconciliation across every member.
  const ready = sweep();

  return {
    ready,
    sweep,
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      client.off?.(Events.GuildMemberAdd, onGuildMemberAdd);
    },
  };
}
