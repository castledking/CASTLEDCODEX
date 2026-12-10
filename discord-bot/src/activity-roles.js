import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Events, PermissionFlagsBits, EmbedBuilder } from 'discord.js';
import { stmts } from './db.js';
import { DM_MEMBERSHIP_REQUIRED, getBotDmMember } from './dm-member.js';
import { getRolePromotion, reportRolePromotion } from './role-promotions.js';
import {
  DEFAULT_SERVER_AGE_ROLES_PATH,
  loadServerAgeRoles,
  resolveServerAgeRole,
  getJoinedTimestampMs,
  nextQualifyAtMs,
  getHeldRoleIds,
  describeMember,
} from './server-age-roles.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// activity-roles.md lists one role per line "<roleId> - <name>" plus an XP
// thresholds table (emoji, required XP, ~messages); see that file for the rules.
export const DEFAULT_ACTIVITY_ROLES_PATH =
  process.env.ACTIVITY_ROLES_PATH?.trim() || join(__dirname, '..', 'activity-roles.md');

// --- XP rules (defaults match activity-roles.md "Recommended XP system") ---
export const XP_MIN_PER_MESSAGE = numberEnv('XP_MIN_PER_MESSAGE', 15);
export const XP_MAX_PER_MESSAGE = numberEnv('XP_MAX_PER_MESSAGE', 25);
export const XP_COOLDOWN_MS = numberEnv('XP_COOLDOWN_MS', 60_000); // 60 seconds per member
export const XP_MIN_MESSAGE_LENGTH = numberEnv('XP_MIN_MESSAGE_LENGTH', 5); // minimum message length
export const XP_REASON = 'Activity role sync';

const DAY_MS = 86_400_000;
const PROGRESS_BAR_WIDTH = 10;
export const PROGRESS_BAR_FILLED = '🟩';
export const PROGRESS_BAR_EMPTY = '⬜';
export const XP_EMBED_COLOR = 0x57F287; // Discord green
export const SENIORITY_TITLE = 'Community Seniority';
export const ACTIVITY_TITLE = 'Community Activity';

// Community-progression emojis for the server-age tiers (server-age-roles.md has
// no emoji field); paired by order with the ascending tiers. Used by /xp.
export const SERVER_AGE_EMOJIS = [
  '🌰', // Seed / new member
  '🌱', // Sprout, 1 week
  '🌿', // Sapling, 1 month
  '☘️', // Clover, 3 months
  '🌷', // Blossom, 6 months
  '🌻', // Sunflower, 1 year
  '🌳', // Evergreen, 2 years
  '🪷', // Lotus, 3 years
  '🍁', // Maple, 4 years
  '🌸', // Sakura, 5 years
  '🍄', // Mycelium, 6 years
  '🌲', // Ancient, 7 years
  '🌟', // Ethereal, 8 years
];

// Fallback activity emojis when activity-roles.md has no threshold table.
export const ACTIVITY_EMOJI_FALLBACK = [
  '🌑', '🌒', '🌓', '🌔', '🌕', '☄️', '🌙', '⭐', '🪐', '☀️', '💫', '🌠', '🌌', '✨', '🔮',
];

const ROLE_LINE_RE = /^(?:[-*+]\s+)?(\d{5,})\s*(?:[-–—:])?\s*(.*)$/;
const THRESHOLD_RE = /^(\S+)\s+([\d,]+)\s+([\d,]+)\s*$/;

function numberEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Quadratic XP curve: total XP required to reach level L is XP(L) = 50L^2 + 100L
// ---------------------------------------------------------------------------

export function xpForLevel(level) {
  const l = Math.max(0, Math.floor(level));
  return 50 * l * l + 100 * l;
}

export function levelFromXp(xp) {
  let level = 0;
  const total = Math.max(0, Number(xp) || 0);
  while (xpForLevel(level + 1) <= total) level += 1;
  return level;
}

// ---------------------------------------------------------------------------
// Parsing activity-roles.md
// ---------------------------------------------------------------------------

function toInt(s) {
  const n = Number.parseInt(String(s).replace(/,/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parse activity-roles.md into ascending tiers:
 *   [{ roleId, name, emoji, requiredXp, approxMessages }, ...]
 * Roles come from `<roleId> - <name>` lines; XP + emoji are paired in order
 * with rows of the `emoji XP messages` threshold table (duplicate copies ok).
 * Falls back to the quadratic curve + built-in emojis if no table is present.
 */
export function parseActivityRoles(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const roleLines = [];
  const thresholds = [];
  const seenThresholds = new Set();

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) continue;
    if (line.startsWith('//') || line.startsWith('<!--')) continue;

    const rm = line.match(ROLE_LINE_RE);
    if (rm && rm[1].length >= 5 && rm[2].trim()) {
      roleLines.push({ roleId: rm[1], name: rm[2].trim() });
      continue;
    }

    const tm = line.match(THRESHOLD_RE);
    if (tm) {
      const emoji = tm[1];
      const requiredXp = toInt(tm[2]);
      const approxMessages = toInt(tm[3]);
      const key = `${emoji}|${requiredXp}`;
      if (!seenThresholds.has(key)) {
        seenThresholds.add(key);
        thresholds.push({ emoji, requiredXp, approxMessages });
      }
    }
  }

  thresholds.sort((a, b) => a.requiredXp - b.requiredXp);

  const roles = roleLines.map((role, i) => {
    const th = thresholds[i];
    return {
      roleId: role.roleId,
      name: role.name,
      emoji: th?.emoji ?? ACTIVITY_EMOJI_FALLBACK[i] ?? null,
      requiredXp: th ? th.requiredXp : xpForLevel(i),
      approxMessages: th?.approxMessages ?? null,
    };
  });

  roles.sort((a, b) => a.requiredXp - b.requiredXp);
  return roles;
}

/** Read + parse activity-roles.md. Missing file => empty list. */
export function loadActivityRoles(configPath = DEFAULT_ACTIVITY_ROLES_PATH) {
  let markdown;
  try {
    markdown = readFileSync(configPath, 'utf-8');
  } catch (err) {
    console.warn(`[ActivityRoles] Cannot read ${configPath}: ${err.message}`);
    return [];
  }
  const tiers = parseActivityRoles(markdown);
  if (tiers.length === 0) console.warn(`[ActivityRoles] No roles parsed from ${configPath}`);
  return tiers;
}

// ---------------------------------------------------------------------------
// XP persistence (SQLite; keyed per guild + user)
// ---------------------------------------------------------------------------

export function getXpUser(guildId, userId) {
  return stmts.getXpUser.get(guildId, userId) ?? null;
}

export function getXp(guildId, userId) {
  return getXpUser(guildId, userId)?.xp ?? 0;
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

export function normalizeMessageContent(content) {
  return String(content ?? '').trim();
}

/** Bot commands do not award XP: slash commands and `!` commands. */
export function isBotCommand(content) {
  const t = normalizeMessageContent(content);
  return t.startsWith('/') || t.startsWith('!');
}

export function getExcludedXpChannels() {
  return new Set(
    (process.env.XP_EXCLUDED_CHANNELS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
  );
}

/**
 * Could this message earn XP, ignoring per-member cooldown/duplicate state?
 * Requires a guild, non-bot author, non-excluded channel, non-command, and
 * at least XP_MIN_MESSAGE_LENGTH characters.
 */
export function isXpEligibleMessage(message, { excludedChannels = getExcludedXpChannels() } = {}) {
  if (!message || !message.guild) return false;
  if (message.author?.bot || message.webhookId) return false;
  const guildId = message.guildId ?? message.guild?.id;
  if (!guildId || !message.author?.id) return false;
  if (message.channelId && excludedChannels.has(message.channelId)) return false;
  const content = normalizeMessageContent(message.content);
  if (isBotCommand(content)) return false;
  if (content.length < XP_MIN_MESSAGE_LENGTH) return false;
  return true;
}

export function randomXp(min = XP_MIN_PER_MESSAGE, max = XP_MAX_PER_MESSAGE, rng = Math.random) {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return lo + Math.floor(rng() * (hi - lo + 1));
}

// ---------------------------------------------------------------------------
// Awarding XP
// ---------------------------------------------------------------------------

/**
 * Process a chat message for XP. Awards random 15–25 XP when eligible:
 * not a bot, not a bot command, not an excluded/bot/spam channel, message
 * length >= XP_MIN_MESSAGE_LENGTH, not a consecutive duplicate, and at least
 * XP_COOLDOWN_MS (60s) since this member's last XP. No decay.
 * Returns { awarded, amount, xp, ... } or { awarded:false, reason }.
 */
export async function handleMessageXp(message, {
  now = Date.now(),
  rng = Math.random,
  activityTiers,
  configPath = DEFAULT_ACTIVITY_ROLES_PATH,
  removeStale = true,
  logger = console,
} = {}) {
  if (!isXpEligibleMessage(message)) return { awarded: false, reason: 'not-eligible' };

  const guildId = message.guildId ?? message.guild.id;
  const userId = message.author.id;
  const trimmed = normalizeMessageContent(message.content);

  const existing = getXpUser(guildId, userId);
  const prevMessage = existing?.last_message ?? null;
  const isDuplicate = prevMessage != null && prevMessage === trimmed;
  const lastXpAt = existing?.last_xp_at ?? null;
  const cooldownOk = lastXpAt == null || (now - lastXpAt) >= XP_COOLDOWN_MS;

  if (!isDuplicate && cooldownOk) {
    const amount = randomXp(XP_MIN_PER_MESSAGE, XP_MAX_PER_MESSAGE, rng);
    const newXp = (existing?.xp ?? 0) + amount;
    const newMessages = (existing?.messages ?? 0) + 1;
    stmts.upsertXpUser.run({
      guild_id: guildId,
      user_id: userId,
      xp: newXp,
      messages: newMessages,
      last_xp_at: now,
      last_message: trimmed,
    });

    // Assign/refresh activity role (highest earned tier only).
    let member = message.member;
    if (!member?.roles?.add && message.guild?.members?.fetch) {
      member = await message.guild.members.fetch(userId).catch(() => null);
    }
    if (member) {
      try {
        const tiers = activityTiers ?? loadActivityRoles(configPath);
        await syncActivityRoles(member, newXp, tiers, { removeStale, logger, dmOnPromotion: true });
      } catch (err) {
        logger?.warn?.(`[ActivityRoles] role sync failed for ${userId}: ${err?.message}`);
      }
    }

    return { awarded: true, amount, xp: newXp, messages: newMessages, level: levelFromXp(newXp) };
  }

  // No XP, but remember the latest eligible message for duplicate detection.
  if (!isDuplicate) stmts.setXpLastMessage.run(guildId, userId, trimmed);
  return { awarded: false, reason: isDuplicate ? 'duplicate' : 'cooldown', xp: existing?.xp ?? 0 };
}

// ---------------------------------------------------------------------------
// Activity role syncing (highest earned tier only)
// ---------------------------------------------------------------------------

/** Highest activity tier whose requiredXp <= xp, or null. */
export function resolveActivityRole(xp, tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) return null;
  let target = null;
  const total = Math.max(0, Number(xp) || 0);
  for (const tier of tiers) {
    if ((tier.requiredXp ?? 0) <= total) target = tier;
  }
  return target;
}

/** Next activity tier above `tier`, or null. */
export function nextActivityRole(tier, tiers) {
  if (!tier || !Array.isArray(tiers)) return null;
  const idx = tiers.findIndex(t => t.roleId === tier.roleId);
  return idx >= 0 ? (tiers[idx + 1] ?? null) : null;
}

export async function syncActivityRoles(member, xp, tiers, {
  reason = XP_REASON,
  removeStale = true,
  dryRun = false,
  dmOnPromotion = false,
  logger = console,
} = {}) {
  const result = { memberId: member?.id ?? null, targetRoleId: null, added: [], removed: [], errors: [], skipped: null };
  if (!member?.id) { result.skipped = 'no-member'; return result; }
  if (member.user?.bot || member.bot) { result.skipped = 'bot'; return result; }
  if (!Array.isArray(tiers) || tiers.length === 0) { result.skipped = 'no-tiers'; return result; }
  if (!member.roles?.add) { result.skipped = 'no-role-manager'; return result; }

  const target = resolveActivityRole(xp, tiers);
  const targetRoleId = target?.roleId ?? null;
  result.targetRoleId = targetRoleId;

  const managed = new Set(tiers.map(t => t.roleId));
  const held = getHeldRoleIds(member);
  let promotion = null;
  let satisfied = !targetRoleId || held.has(targetRoleId);

  if (targetRoleId && !held.has(targetRoleId)) {
    try {
      if (!dryRun) {
        await member.roles.add(targetRoleId, reason);
        promotion = getRolePromotion(tiers, held, target);
      }
      result.added.push(targetRoleId);
      held.add(targetRoleId);
      satisfied = true;
    } catch (err) {
      satisfied = false;
      result.errors.push({ action: 'add', roleId: targetRoleId, message: err?.message ?? String(err) });
      logger?.warn?.(`[ActivityRoles] ${describeMember(member)}: failed to add ${targetRoleId}: ${err?.message}`);
    }
  }

  if (removeStale && satisfied) {
    for (const roleId of [...held]) {
      if (!managed.has(roleId) || roleId === targetRoleId) continue;
      try {
        if (!dryRun) await member.roles.remove(roleId, reason);
        result.removed.push(roleId);
        held.delete(roleId);
      } catch (err) {
        result.errors.push({ action: 'remove', roleId, message: err?.message ?? String(err) });
        logger?.warn?.(`[ActivityRoles] ${describeMember(member)}: failed to remove ${roleId}: ${err?.message}`);
      }
    }
  }

  await reportRolePromotion(member, promotion, { track: ACTIVITY_TITLE, xp, dm: dmOnPromotion, logger });
  return result;
}

/** Reconcile activity roles for every member from stored XP. */
export async function reconcileActivityRoles(client, {
  configPath = DEFAULT_ACTIVITY_ROLES_PATH,
  guildId = process.env.GUILD_ID?.trim() || null,
  removeStale = true,
  logger = console,
} = {}) {
  const tiers = loadActivityRoles(configPath);
  const stats = { tiers: tiers.length, guildsScanned: 0, membersScanned: 0, rolesAdded: 0, rolesRemoved: 0, errors: 0 };
  if (tiers.length === 0 || !client?.guilds) return stats;

  let guilds;
  if (guildId) {
    let g = client.guilds.cache?.get?.(guildId) ?? null;
    if (!g && typeof client.guilds.fetch === 'function') {
      g = await client.guilds.fetch(guildId).catch(() => null);
    }
    guilds = g ? [g] : [];
  } else {
    guilds = client.guilds.cache ? [...client.guilds.cache.values()] : [];
  }

  for (const guild of guilds) {
    let members;
    try { members = await guild.members.fetch(); }
    catch { members = guild.members?.cache; }
    const list = members && typeof members.values === 'function' ? [...members.values()] : [...(members ?? [])];
    stats.guildsScanned += 1;
    for (const member of list) {
      const row = getXpUser(guild.id, member.id);
      const r = await syncActivityRoles(member, row?.xp ?? 0, tiers, { removeStale, logger });
      stats.membersScanned += 1;
      stats.rolesAdded += r.added.length;
      stats.rolesRemoved += r.removed.length;
      stats.errors += r.errors.length;
    }
  }

  logger?.log?.(
    `[ActivityRoles] Reconciliation complete: scanned ${stats.membersScanned} member(s) ` +
    `across ${stats.guildsScanned} guild(s); +${stats.rolesAdded}/-${stats.rolesRemoved} role change(s), ` +
    `${stats.errors} error(s)`,
  );
  return stats;
}

/** Wire up XP tracking on chat + reconciliation. */
// Baseline activity tier for brand-new members at 0 XP (activity-roles.md first row).
export const NEW_MEMBER_ROLE_ID = '1577209429517013062';

export function startActivityRoleManager(client, {
  configPath = DEFAULT_ACTIVITY_ROLES_PATH,
  removeStale = true,
  logger = console,
} = {}) {
  async function onMessage(message) {
    try { await handleMessageXp(message, { configPath, removeStale, logger }); }
    catch (err) { logger?.error?.(`[ActivityRoles] XP handling failed: ${err?.message ?? err}`); }
  }

  // Assign activity roles immediately when a member joins. A brand-new member
  // has 0 XP -> baseline "New member" tier (NEW_MEMBER_ROLE_ID); rejoining
  // members are synced to their stored XP tier.
  async function onGuildMemberAdd(member) {
    try {
      if (!member || member.user?.bot || member.bot) return;
      if (!member.roles?.add) return;

      const tiers = loadActivityRoles(configPath);
      const guildId = member.guild?.id ?? null;
      const xp = guildId ? getXp(guildId, member.id) : 0;

      const result = await syncActivityRoles(member, xp, tiers, { removeStale, logger });

      // Belt & braces: make sure a member at 0 XP has the baseline role.
      if (
        xp === 0 &&
        !result.added.includes(NEW_MEMBER_ROLE_ID) &&
        !getHeldRoleIds(member).has(NEW_MEMBER_ROLE_ID)
      ) {
        try { await member.roles.add(NEW_MEMBER_ROLE_ID, XP_REASON); }
        catch (err) { logger?.warn?.(`[ActivityRoles] failed to add baseline role to ${member.id}: ${err?.message}`); }
      }
    } catch (err) {
      logger?.error?.(`[ActivityRoles] guildMemberAdd handling failed: ${err?.message ?? err}`);
    }
  }

  client.on(Events.MessageCreate, onMessage);
  client.on(Events.GuildMemberAdd, onGuildMemberAdd);

  return {
    onMessage,
    onGuildMemberAdd,
    stop() {
      client.off?.(Events.MessageCreate, onMessage);
      client.off?.(Events.GuildMemberAdd, onGuildMemberAdd);
    },
  };
}

// ---------------------------------------------------------------------------
// /xp output
// ---------------------------------------------------------------------------

export function renderProgressBar(fraction, total = PROGRESS_BAR_WIDTH) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const filled = Math.round(clamped * total);
  return `${PROGRESS_BAR_FILLED.repeat(filled)}${PROGRESS_BAR_EMPTY.repeat(total - filled)}`;
}

function emojiForServerAgeTier(tier, sortedTiers) {
  const idx = sortedTiers.findIndex(t => t.roleId === tier?.roleId);
  return SERVER_AGE_EMOJIS[idx >= 0 ? idx : 0] ?? SERVER_AGE_EMOJIS[0];
}

/**
 * Community Seniority (server age): current + next tier, emojis, green
 * progress bar, and days until the next tier. server-age-roles.md + age emojis.
 */
export function buildCommunityProgression(member, serverAgeTiers, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const sorted = [...serverAgeTiers].sort((a, b) => (a.requiredMs ?? 0) - (b.requiredMs ?? 0));
  const joinedMs = getJoinedTimestampMs(member);

  if (sorted.length === 0) return { title: SENIORITY_TITLE, body: '', text: SENIORITY_TITLE, current: null, next: null };

  const current = (joinedMs != null ? resolveServerAgeRole(joinedMs, sorted, nowMs) : null) ?? sorted[0];
  const currentIdx = sorted.findIndex(t => t.roleId === current.roleId);
  const next = sorted[currentIdx + 1] ?? null;

  const currentEmoji = emojiForServerAgeTier(current, sorted);
  const currentName = current.name ?? 'New Member';

  if (!next || joinedMs == null) {
    const line = `${currentEmoji} ${currentName} ${renderProgressBar(1)}`;
    const body = next ? `${line}\nYou've reached the highest rank.` : line;
    return {
      title: SENIORITY_TITLE, body, text: `${SENIORITY_TITLE}\n${body}`,
      current, next, currentEmoji, currentName, daysUntilNext: null, progress: 1,
    };
  }

  const nextEmoji = emojiForServerAgeTier(next, sorted);
  const nextName = next.name ?? '';
  const currentStartMs = nextQualifyAtMs(joinedMs, current.duration) ?? joinedMs;
  const nextAtMs = nextQualifyAtMs(joinedMs, next.duration) ?? (nowMs + DAY_MS);
  const span = Math.max(1, nextAtMs - currentStartMs);
  const progress = (nowMs - currentStartMs) / span;
  const daysUntilNext = Math.max(0, Math.ceil((nextAtMs - nowMs) / DAY_MS));

  const body =
    `${currentEmoji} ${currentName} ${renderProgressBar(progress)} ${nextEmoji} ${nextName}\n` +
    `${daysUntilNext} more days to reach the next level`;

  return {
    title: SENIORITY_TITLE, body, text: `${SENIORITY_TITLE}\n${body}`,
    current, next, currentEmoji, currentName, nextEmoji, nextName, daysUntilNext, progress,
  };
}

/**
 * Community Activity (XP): current + next activity emoji, green progress bar,
 * and XP until the next level. Activity roles have no rank name.
 */
export function buildCommunityActivity(xp, activityTiers) {
  const total = Math.max(0, Number(xp) || 0);
  const sorted = [...activityTiers].sort((a, b) => (a.requiredXp ?? 0) - (b.requiredXp ?? 0));

  if (sorted.length === 0) return { title: ACTIVITY_TITLE, body: '', text: ACTIVITY_TITLE, current: null, next: null, xp: total };

  const current = resolveActivityRole(total, sorted) ?? sorted[0];
  const next = nextActivityRole(current, sorted);
  const currentEmoji = current.emoji ?? '';
  const currentXp = current.requiredXp ?? 0;

  if (!next) {
    const body = `${currentEmoji} ${renderProgressBar(1)} ${currentEmoji}\nYou've reached the highest rank.`;
    return {
      title: ACTIVITY_TITLE, body, text: `${ACTIVITY_TITLE}\n${body}`,
      current, next, currentEmoji, xp: total, progress: 1, xpUntilNext: null,
    };
  }

  const nextEmoji = next.emoji ?? '';
  const nextXp = next.requiredXp ?? 0;
  const span = Math.max(1, nextXp - currentXp);
  const progress = (total - currentXp) / span;
  const xpUntilNext = Math.max(0, nextXp - total);

  const body =
    `${currentEmoji} ${renderProgressBar(progress)} ${nextEmoji}\n` +
    `${xpUntilNext} more xp to reach the next level`;

  return {
    title: ACTIVITY_TITLE, body, text: `${ACTIVITY_TITLE}\n${body}`,
    current, next, currentEmoji, nextEmoji, xp: total, progress, xpUntilNext,
  };
}

/** Full /xp message content for a member (plain text). */
export function buildXpMessage(member, {
  serverAgeTiers,
  activityTiers,
  xp = 0,
  now = new Date(),
} = {}) {
  const progression = buildCommunityProgression(member, serverAgeTiers ?? [], now);
  const activity = buildCommunityActivity(xp, activityTiers ?? []);
  return `${progression.text}\n\n${activity.text}`;
}

/** Better-looking green Discord embed for /xp. */
export function buildXpEmbed(member, {
  serverAgeTiers,
  activityTiers,
  xp = 0,
  now = new Date(),
  title,
} = {}) {
  const progression = buildCommunityProgression(member, serverAgeTiers ?? [], now);
  const activity = buildCommunityActivity(xp, activityTiers ?? []);

  const user = member?.user ?? null;
  const displayName =
    member?.displayName ?? member?.nickname ?? user?.globalName ?? user?.username ?? user?.tag ?? 'Member';
  const avatarURL =
    (typeof member?.displayAvatarURL === 'function' ? member.displayAvatarURL() : null) ??
    (typeof user?.displayAvatarURL === 'function' ? user.displayAvatarURL() : null) ??
    user?.avatarURL ?? null;

  const embed = new EmbedBuilder().setColor(XP_EMBED_COLOR);
  if (title ?? displayName) embed.setAuthor({ name: String(title ?? displayName), ...(avatarURL ? { iconURL: avatarURL } : {}) });
  if (avatarURL) embed.setThumbnail(avatarURL);
  embed.addFields(
    { name: progression.title ?? SENIORITY_TITLE, value: progression.body || '\u200b', inline: false },
    { name: activity.title ?? ACTIVITY_TITLE, value: activity.body || '\u200b', inline: false },
  );
  embed.setFooter({ text: `${xp} XP · level ${levelFromXp(xp)}` });
  return embed;
}

// ---------------------------------------------------------------------------
// /xp slash command
// ---------------------------------------------------------------------------

export async function handleXpCommand(interaction, {
  serverAgeRolesPath = DEFAULT_SERVER_AGE_ROLES_PATH,
  activityRolesPath = DEFAULT_ACTIVITY_ROLES_PATH,
  logger = console,
} = {}) {
  if (!interaction?.isChatInputCommand?.() || interaction.commandName !== 'xp') return false;

  try {
    const inGuild = Boolean(interaction.guildId || interaction.guild);
    await interaction.deferReply(inGuild ? { flags: 64 } : {});

    const requester = inGuild ? interaction.member : await getBotDmMember(interaction);
    if (!inGuild && !requester) {
      await interaction.editReply({ content: DM_MEMBERSHIP_REQUIRED });
      return true;
    }

    const guild = inGuild ? interaction.guild : requester.guild;
    const guildId = interaction.guildId ?? guild?.id ?? null;

    const targetUser = interaction.options.getUser('user') ?? interaction.user;
    const targetId = targetUser.id;

    // Full member for join date + avatar. The DM caller was already fetched.
    let member = targetId === interaction.user.id ? requester : null;
    if (inGuild && guild?.members?.fetch) {
      member = await guild.members.fetch(targetId).catch(() => member);
    } else if (!inGuild && !member) {
      member = await guild.members.fetch({ user: targetId, force: true }).catch(() => null);
      if (!member) {
        await interaction.editReply({ content: 'I couldn’t find that member in CASTLED CODEX.' });
        return true;
      }
    }
    if (!member) member = { id: targetId, user: targetUser };

    const xp = guildId && targetId ? getXp(guildId, targetId) : 0;

    const serverAgeTiers = loadServerAgeRoles(serverAgeRolesPath);
    const activityTiers = loadActivityRoles(activityRolesPath);

    const embed = buildXpEmbed(member, {
      serverAgeTiers,
      activityTiers,
      xp,
      now: new Date(),
    });

    await interaction.editReply({ embeds: [embed] });
    return true;
  } catch (err) {
    logger?.error?.(`[XP] /xp failed: ${err?.message ?? err}`);
    try {
      if (interaction.deferred) await interaction.editReply({ content: 'Something went wrong.' });
      else if (!interaction.replied) await interaction.reply({ content: 'Something went wrong.', flags: 64 });
    } catch { /* ignore */ }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Backfill XP from existing message history -> seed activity roles
// ---------------------------------------------------------------------------

export const XP_PER_MESSAGE_BACKFILL = numberEnv('XP_PER_MESSAGE_BACKFILL', 20); // ~midpoint of 15–25

function isReadableTextChannel(channel, me) {
  if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) return false;
  if (typeof channel.isDMBased === 'function' && channel.isDMBased()) return false;
  if (typeof channel.messages?.fetch !== 'function') return false;
  const perms = me && typeof channel.permissionsFor === 'function' ? channel.permissionsFor(me) : null;
  if (perms) {
    if (!perms.has(PermissionFlagsBits.ViewChannel)) return false;
    if (!perms.has(PermissionFlagsBits.ReadMessageHistory)) return false;
  }
  return true;
}

/**
 * Count up every member's eligible historical messages across all readable
 * guild text channels and seed XP, then assign activity roles.
 *
 * Eligibility matches live XP: guild message, non-bot/webhook, length>=5,
 * not a `/`/`!` command, not an excluded/bot/spam channel, no consecutive
 * duplicates, and the 60s per-member cooldown applied retroactively
 * (messages sorted by time per member). XP = eligibleCount * xpPerMessage.
 *
 * Scans are sequential per channel/page (Discord rate-limit safe; discord.js
 * auto-retries), capped by maxPagesPerChannel. Returns stats.
 */
export async function backfillActivityFromHistory(client, {
  guildId = process.env.GUILD_ID?.trim() || null,
  configPath = DEFAULT_ACTIVITY_ROLES_PATH,
  xpPerMessage = XP_PER_MESSAGE_BACKFILL,
  excludedChannels = getExcludedXpChannels(),
  maxPagesPerChannel = 200,
  cooldownMs = XP_COOLDOWN_MS,
  removeStale = true,
  mode = 'set', // 'set' | 'max' | 'add'
  dryRun = false,
  logger = console,
} = {}) {
  const tiers = loadActivityRoles(configPath);
  const stats = {
    guildId: null, channelsScanned: 0, messagesScanned: 0, eligibleMessages: 0,
    membersUpdated: 0, xpGranted: 0, rolesAdded: 0, rolesRemoved: 0, errors: 0, members: [],
  };

  // Resolve guild.
  let guild = null;
  if (guildId) {
    guild = client.guilds.cache?.get?.(guildId) ?? null;
    if (!guild && typeof client.guilds.fetch === 'function') guild = await client.guilds.fetch(guildId).catch(() => null);
  } else {
    guild = client.guilds.cache ? ([...client.guilds.cache.values()][0] ?? null) : null;
  }
  if (!guild) { logger?.warn?.('[ActivityRoles] backfill: guild not found'); return stats; }
  const resolvedGuildId = guild.id;
  stats.guildId = resolvedGuildId;

  // Members + bot member for permission checks.
  let members;
  try { members = await guild.members.fetch(); } catch { members = guild.members?.cache; }
  const memberList = members && typeof members.values === 'function' ? [...members.values()] : [...(members ?? [])];
  const membersById = new Map(memberList.map(m => [m.id, m]));
  const me = guild.members?.me ?? null;

  // Channels.
  let channelsCollection;
  try { channelsCollection = await guild.channels.fetch(); } catch { channelsCollection = guild.channels?.cache; }
  const channels = (channelsCollection && typeof channelsCollection.values === 'function'
    ? [...channelsCollection.values()]
    : [...(channelsCollection ?? [])])
    .filter(ch => isReadableTextChannel(ch, me));

  // Collect eligible messages per user.
  const perUser = new Map(); // userId -> [{ ts, content }]

  for (const channel of channels) {
    if (excludedChannels.has(channel.id)) continue;
    stats.channelsScanned += 1;
    let before;
    let pages = 0;
    while (pages < maxPagesPerChannel) {
      let batch;
      try {
        batch = await channel.messages.fetch(before ? { limit: 100, before } : { limit: 100 });
      } catch (err) {
        logger?.warn?.(`[ActivityRoles] cannot read history in #${channel.name ?? channel.id}: ${err.message}`);
        stats.errors += 1;
        break;
      }
      if (!batch || batch.size === 0) break;
      const arr = [...batch.values()];
      stats.messagesScanned += arr.length;

      for (const message of arr) {
        if (!isXpEligibleMessage(message, { excludedChannels })) continue;
        const authorId = message.author?.id;
        if (!authorId) continue;
        stats.eligibleMessages += 1;
        const ts = message.createdTimestamp ?? (message.createdAt ? message.createdAt.getTime() : 0);
        const content = normalizeMessageContent(message.content);
        if (!perUser.has(authorId)) perUser.set(authorId, []);
        perUser.get(authorId).push({ ts, content });
      }

      before = arr.reduce((min, m) => (min == null || BigInt(m.id) < BigInt(min) ? m.id : min), null) ?? before;
      pages += 1;
      if (batch.size < 100) break;
    }
  }

  // Per member: sort by time, apply consecutive-duplicate + 60s cooldown, count, seed XP, assign role.
  for (const [userId, msgs] of perUser) {
    msgs.sort((a, b) => a.ts - b.ts);
    let lastAwarded = null;
    let lastContent = null;
    let count = 0;
    for (const m of msgs) {
      if (lastContent != null && lastContent === m.content) { lastContent = m.content; continue; } // consecutive duplicate
      lastContent = m.content;
      if (lastAwarded != null && (m.ts - lastAwarded) < cooldownMs) continue; // 60s cooldown
      lastAwarded = m.ts;
      count += 1;
    }

    const historicalXp = Math.round(count * xpPerMessage);
    const existing = getXpUser(resolvedGuildId, userId);
    let finalXp = historicalXp;
    let finalMessages = count;
    if (mode === 'add') { finalXp = (existing?.xp ?? 0) + historicalXp; finalMessages = (existing?.messages ?? 0) + count; }
    else if (mode === 'max') { finalXp = Math.max(existing?.xp ?? 0, historicalXp); finalMessages = Math.max(existing?.messages ?? 0, count); }

    if (!dryRun) {
      stmts.upsertXpUser.run({
        guild_id: resolvedGuildId,
        user_id: userId,
        xp: finalXp,
        messages: finalMessages,
        last_xp_at: existing?.last_xp_at ?? null,
        last_message: existing?.last_message ?? null,
      });
    }

    stats.membersUpdated += 1;
    stats.xpGranted += finalXp;

    const member = membersById.get(userId);
    if (member && tiers.length > 0) {
      try {
        const r = await syncActivityRoles(member, finalXp, tiers, { removeStale, dryRun, logger });
        stats.rolesAdded += r.added.length;
        stats.rolesRemoved += r.removed.length;
        stats.errors += r.errors.length;
      } catch (err) {
        stats.errors += 1;
        logger?.warn?.(`[ActivityRoles] backfill role sync failed for ${userId}: ${err?.message}`);
      }
    }
    stats.members.push({ userId, eligibleMessages: count, xp: finalXp, targetRoleId: member ? resolveActivityRole(finalXp, tiers)?.roleId ?? null : null });
  }

  logger?.log?.(
    `[ActivityRoles] Backfill complete: scanned ${stats.messagesScanned} message(s) in ${stats.channelsScanned} channel(s); ` +
    `${stats.eligibleMessages} eligible; seeded ${stats.membersUpdated} member(s), +${stats.xpGranted} XP; ` +
    `+${stats.rolesAdded}/-${stats.rolesRemoved} role change(s), ${stats.errors} error(s)`,
  );
  return stats;
}
