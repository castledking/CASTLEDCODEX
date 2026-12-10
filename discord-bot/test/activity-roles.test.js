import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.DATABASE_PATH = ':memory:';

const {
  parseActivityRoles,
  loadActivityRoles,
  xpForLevel,
  levelFromXp,
  randomXp,
  isBotCommand,
  isXpEligibleMessage,
  normalizeMessageContent,
  resolveActivityRole,
  nextActivityRole,
  syncActivityRoles,
  handleMessageXp,
  renderProgressBar,
  buildCommunityProgression,
  buildCommunityActivity,
  buildXpMessage,
  handleXpCommand,
  SERVER_AGE_EMOJIS,
  ACTIVITY_EMOJI_FALLBACK,
  XP_MIN_PER_MESSAGE,
  XP_MAX_PER_MESSAGE,
  XP_COOLDOWN_MS,
  XP_MIN_MESSAGE_LENGTH,
} = await import('../src/activity-roles.js');
const { loadServerAgeRoles } = await import('../src/server-age-roles.js');
const { db } = await import('../src/db.js');

const silent = { log() {}, warn() {}, error() {} };
const __dirname = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;
const NOW = new Date('2025-06-15T00:00:00Z').getTime();

// ---------------------------------------------------------------------------
// Parsing activity-roles.md
// ---------------------------------------------------------------------------

test('shipped activity-roles.md parses into 15 ascending XP tiers with emojis', () => {
  const raw = readFileSync(join(__dirname, '..', 'activity-roles.md'), 'utf-8');
  const tiers = parseActivityRoles(raw);
  assert.equal(tiers.length, 15);

  assert.deepEqual(tiers.map(t => t.roleId), [
    '1577209429517013062', '1577211468057944115', '1577211701227429979', '1577211874179547227',
    '1577211990856704151', '1577212332294144202', '1577212613421699203', '1577212709496430622',
    '1577212907568103595', '1577213032700837888', '1577213226310180965', '1577213321118097510',
    '1577213431793192980', '1577213569206845510', '1577213535677583370',
  ]);
  assert.deepEqual(tiers.map(t => t.requiredXp), [
    0, 160, 300, 600, 1000, 2000, 6000, 12750, 22000, 48000, 84000, 130000, 186000, 328000, 510000,
  ]);
  assert.deepEqual(tiers.map(t => t.emoji), [
    '🌑', '🌒', '🌓', '🌔', '🌕', '☄️', '🌙', '⭐', '🪐', '☀️', '💫', '🌠', '🌌', '✨', '🔮',
  ]);
  assert.equal(tiers[0].name, 'New member');
  assert.equal(tiers[1].name, '8 messages');
  assert.equal(tiers[1].approxMessages, 8);

  for (let i = 1; i < tiers.length; i++) assert.ok(tiers[i - 1].requiredXp <= tiers[i].requiredXp);
});

test('loadActivityRoles reads default file; missing file => []', () => {
  assert.equal(loadActivityRoles().length, 15);
  assert.deepEqual(loadActivityRoles(join(__dirname, 'nope.md')), []);
});

test('parseActivityRoles falls back to quadratic curve + built-in emojis without a table', () => {
  const md = '11111 - a\n22222 - b\n33333 - c';
  const tiers = parseActivityRoles(md);
  assert.equal(tiers.length, 3);
  assert.deepEqual(tiers.map(t => t.requiredXp), [0, 150, 400]); // XP(0)=0, XP(1)=150, XP(2)=400
  assert.deepEqual(tiers.map(t => t.emoji), ['🌑', '🌒', '🌓']);
});

test('ACTIVITY_EMOJI_FALLBACK has 15 emojis; SERVER_AGE_EMOJIS has 13', () => {
  assert.equal(ACTIVITY_EMOJI_FALLBACK.length, 15);
  assert.equal(SERVER_AGE_EMOJIS.length, 13);
});

// ---------------------------------------------------------------------------
// Quadratic XP curve
// ---------------------------------------------------------------------------

test('xpForLevel / levelFromXp implement XP(L)=50L^2+100L', () => {
  assert.equal(xpForLevel(0), 0);
  assert.equal(xpForLevel(1), 150);   // 50*1 + 100*1
  assert.equal(xpForLevel(2), 400);   // 50*4 + 100*2
  assert.equal(xpForLevel(3), 750);   // 50*9 + 100*3
  assert.equal(xpForLevel(4), 1200);  // 50*16 + 100*4
  assert.equal(xpForLevel(10), 6000); // 50*100 + 100*10

  assert.equal(levelFromXp(0), 0);
  assert.equal(levelFromXp(149), 0);
  assert.equal(levelFromXp(150), 1);
  assert.equal(levelFromXp(399), 1);
  assert.equal(levelFromXp(400), 2);
  assert.equal(levelFromXp(749), 2);
  assert.equal(levelFromXp(750), 3);
  assert.equal(levelFromXp(6000), 10);
  assert.equal(levelFromXp(5999), 9);
  assert.equal(levelFromXp(-5), 0);
});

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

function mockMessage({ content = 'hello world', author = { id: 'u1', bot: false }, guild = { id: 'g1' }, channelId = 'c1', member = null, webhookId = null } = {}) {
  return { content, author, guild, guildId: guild?.id ?? null, channelId, member, webhookId };
}

test('XP constants match activity-roles.md recommendations', () => {
  assert.equal(XP_MIN_PER_MESSAGE, 15);
  assert.equal(XP_MAX_PER_MESSAGE, 25);
  assert.equal(XP_COOLDOWN_MS, 60_000);
  assert.equal(XP_MIN_MESSAGE_LENGTH, 5);
});

test('randomXp returns integers in [15,25]', () => {
  assert.equal(randomXp(15, 25, () => 0), 15);
  assert.equal(randomXp(15, 25, () => 0.999999), 25);
  assert.equal(randomXp(15, 25, () => 0.5), 20);
  for (let i = 0; i < 100; i++) { const v = randomXp(); assert.ok(v >= 15 && v <= 25 && Number.isInteger(v)); }
});

test('isBotCommand detects / and ! commands', () => {
  assert.equal(isBotCommand('/xp'), true);
  assert.equal(isBotCommand('  !axion'), true);
  assert.equal(isBotCommand('!sugarcane'), true);
  assert.equal(isBotCommand('hello /xp'), false);
  assert.equal(isBotCommand('hello world'), false);
});

test('isXpEligibleMessage enforces guild, non-bot, length>=5, no commands, no excluded channels', () => {
  assert.equal(isXpEligibleMessage(mockMessage({ content: 'hello world' })), true);
  assert.equal(isXpEligibleMessage(mockMessage({ content: 'hi' })), false);        // too short
  assert.equal(isXpEligibleMessage(mockMessage({ content: '    ' })), false);      // blank
  assert.equal(isXpEligibleMessage(mockMessage({ content: '1234' })), false);      // <5 chars
  assert.equal(isXpEligibleMessage(mockMessage({ content: '12345' })), true);      // exactly 5
  assert.equal(isXpEligibleMessage(mockMessage({ content: '/xp please' })), false);// bot command
  assert.equal(isXpEligibleMessage(mockMessage({ content: '!axion' })), false);    // bot command
  assert.equal(isXpEligibleMessage(mockMessage({ author: { id: 'b', bot: true } })), false); // bot
  assert.equal(isXpEligibleMessage(mockMessage({ webhookId: 'w' })), false);       // webhook
  assert.equal(isXpEligibleMessage(mockMessage({ guild: null })), false);          // DM
  assert.equal(isXpEligibleMessage(mockMessage({ channelId: 'spam', })), true);
  assert.equal(isXpEligibleMessage(mockMessage({ channelId: 'spam' }), { excludedChannels: new Set(['spam']) }), false);
  assert.equal(isXpEligibleMessage(null), false);
});

test('normalizeMessageContent trims', () => {
  assert.equal(normalizeMessageContent('  hi  '), 'hi');
  assert.equal(normalizeMessageContent(null), '');
});

// ---------------------------------------------------------------------------
// Activity role resolution + syncing
// ---------------------------------------------------------------------------

const ACTIVITY_TIERS = parseActivityRoles(readFileSync(join(__dirname, '..', 'activity-roles.md'), 'utf-8'));

test('resolveActivityRole picks highest tier whose requiredXp <= xp', () => {
  assert.equal(resolveActivityRole(0, ACTIVITY_TIERS).roleId, '1577209429517013062');       // New member
  assert.equal(resolveActivityRole(159, ACTIVITY_TIERS).requiredXp, 0);
  assert.equal(resolveActivityRole(160, ACTIVITY_TIERS).requiredXp, 160);                    // boundary inclusive
  assert.equal(resolveActivityRole(299, ACTIVITY_TIERS).requiredXp, 160);
  assert.equal(resolveActivityRole(300, ACTIVITY_TIERS).requiredXp, 300);
  assert.equal(resolveActivityRole(12750, ACTIVITY_TIERS).requiredXp, 12750);
  assert.equal(resolveActivityRole(509999, ACTIVITY_TIERS).requiredXp, 328000);
  assert.equal(resolveActivityRole(510000, ACTIVITY_TIERS).requiredXp, 510000);              // top
  assert.equal(resolveActivityRole(9999999, ACTIVITY_TIERS).requiredXp, 510000);
  assert.equal(resolveActivityRole(100, []), null);
});

test('nextActivityRole returns next tier or null', () => {
  assert.equal(nextActivityRole(ACTIVITY_TIERS[0], ACTIVITY_TIERS).requiredXp, 160);
  assert.equal(nextActivityRole(ACTIVITY_TIERS[ACTIVITY_TIERS.length - 1], ACTIVITY_TIERS), null);
});

function mockActivityMember({ id = 'u1', held = [] } = {}) {
  const cache = new Map(held.map(r => [r, { id: r }]));
  const calls = { add: [], remove: [] };
  return {
    id, user: { bot: false }, joinedTimestamp: NOW - 400 * DAY,
    roles: { cache, async add(r) { calls.add.push(r); cache.set(r, { id: r }); }, async remove(r) { calls.remove.push(r); cache.delete(r); } },
    calls,
  };
}

test('syncActivityRoles keeps highest earned tier only', async () => {
  const member = mockActivityMember({ held: ['1577209429517013062', '1577211468057944115', 'unmanaged'] });
  const res = await syncActivityRoles(member, 300, ACTIVITY_TIERS, { logger: silent });
  assert.equal(res.targetRoleId, '1577211701227429979'); // 300 XP -> 15 messages
  assert.deepEqual(res.added, ['1577211701227429979']);
  assert.deepEqual([...res.removed].sort(), ['1577209429517013062', '1577211468057944115']);
  assert.ok(member.roles.cache.has('unmanaged'));
  assert.ok(member.roles.cache.has('1577211701227429979'));
});

test('syncActivityRoles no-op when already correct; bots/no-role-manager skipped', async () => {
  const m = mockActivityMember({ held: ['1577209429517013062'] });
  const r = await syncActivityRoles(m, 0, ACTIVITY_TIERS, { logger: silent });
  assert.deepEqual(r.added, []); assert.deepEqual(r.removed, []);

  const bot = { id: 'b', user: { bot: true }, roles: { cache: new Map(), async add() {}, async remove() {} } };
  assert.equal((await syncActivityRoles(bot, 99999, ACTIVITY_TIERS, { logger: silent })).skipped, 'bot');

  const noRm = { id: 'x', user: {}, roles: ['1577209429517013062'] }; // APIInteractionGuildMember shape
  assert.equal((await syncActivityRoles(noRm, 99999, ACTIVITY_TIERS, { logger: silent })).skipped, 'no-role-manager');
});

// ---------------------------------------------------------------------------
// XP awarding + persistence (SQLite :memory:)
// ---------------------------------------------------------------------------

let seq = 0;
function freshMemberMessage(content, { userId = 'xpuser', guildId = 'xpguild', now } = {}) {
  const member = { id: userId, user: { bot: false, id: userId }, roles: { cache: new Map(), async add() {}, async remove() {} }, guild: { id: guildId, members: { async fetch() { return null; } } } };
  return { content, author: { id: userId, bot: false }, guild: { id: guildId }, guildId, channelId: 'c1', member, webhookId: null };
}

test('handleMessageXp awards 15-25 XP, persists, enforces 60s cooldown, min length, duplicates, commands', async () => {
  db.exec('DELETE FROM xp_users');
  const userId = `u${++seq}`;
  const guildId = 'gx';
  const tiers = ACTIVITY_TIERS;
  const member = () => ({ id: userId, user: { bot: false, id: userId }, roles: { cache: new Map(), async add() {}, async remove() {} } });

  const mk = (content) => ({ content, author: { id: userId, bot: false }, guild: { id: guildId }, guildId, channelId: 'c1', member: member() });

  // too short -> no XP
  let r = await handleMessageXp(mk('hi'), { now: NOW, rng: () => 0.5, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, false);

  // bot command -> no XP
  r = await handleMessageXp(mk('!axion please'), { now: NOW, rng: () => 0.5, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, false);
  r = await handleMessageXp(mk('/xp'), { now: NOW, rng: () => 0.5, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, false);

  // eligible -> awarded, random 15-25 (rng 0.5 => 20)
  r = await handleMessageXp(mk('hello world'), { now: NOW, rng: () => 0.5, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, true);
  assert.equal(r.amount, 20);
  assert.equal(r.xp, 20);

  let row = db.prepare('SELECT * FROM xp_users WHERE guild_id=? AND user_id=?').get(guildId, userId);
  assert.equal(row.xp, 20); assert.equal(row.messages, 1); assert.equal(row.last_message, 'hello world'); assert.equal(row.last_xp_at, NOW);

  // consecutive duplicate (even after cooldown) -> no XP
  r = await handleMessageXp(mk('hello world'), { now: NOW + XP_COOLDOWN_MS + 1, rng: () => 0.5, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, false); assert.equal(r.reason, 'duplicate');

  // within 60s cooldown -> no XP
  r = await handleMessageXp(mk('something else entirely'), { now: NOW + 1000, rng: () => 0.5, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, false); assert.equal(r.reason, 'cooldown');

  // after cooldown + a message distinct from the last one -> awarded again
  r = await handleMessageXp(mk('a totally different message'), { now: NOW + XP_COOLDOWN_MS + 1, rng: () => 0.999, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, true);
  assert.equal(r.amount, 25); // rng->.999 => max 25
  assert.equal(r.xp, 45);

  // bots never earn
  r = await handleMessageXp({ content: 'hello world friend', author: { id: 'bot', bot: true }, guild: { id: guildId }, guildId, channelId: 'c1' }, { now: NOW + 999999, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, false);

  // per-guild isolation
  r = await handleMessageXp({ content: 'hello world friend', author: { id: userId, bot: false }, guild: { id: 'other' }, guildId: 'other', channelId: 'c1' }, { now: NOW + 999999, activityTiers: tiers, logger: silent });
  assert.equal(r.awarded, true);
  assert.equal(db.prepare('SELECT xp FROM xp_users WHERE guild_id=? AND user_id=?').get(guildId, userId).xp, 45);
});

// ---------------------------------------------------------------------------
// /xp output formatting
// ---------------------------------------------------------------------------

const SERVER_AGE_TIERS = loadServerAgeRoles(join(__dirname, '..', 'server-age-roles.md'));

test('renderProgressBar produces a green filling-up 🟩/⬜ bar', () => {
  assert.equal(renderProgressBar(0), '⬜'.repeat(10));
  assert.equal(renderProgressBar(1), '🟩'.repeat(10));
  assert.equal(renderProgressBar(0.5), '🟩'.repeat(5) + '⬜'.repeat(5));
  assert.equal(renderProgressBar(0.5, 8), '🟩'.repeat(4) + '⬜'.repeat(4));
  assert.equal(renderProgressBar(-5), '⬜'.repeat(10));
  assert.equal(renderProgressBar(5), '🟩'.repeat(10));
  assert.equal(renderProgressBar(0.25), '🟩'.repeat(3) + '⬜'.repeat(7)); // rounds
});

test('age emojis pair with server-age tiers', () => {
  assert.equal(SERVER_AGE_EMOJIS[0], '🌰');   // Seed
  assert.equal(SERVER_AGE_EMOJIS[1], '🌱');   // Sprout
  assert.equal(SERVER_AGE_EMOJIS[12], '🌟');  // Ethereal
});

test('buildCommunityProgression renders exact format for a new member', () => {
  const member = { id: 'u', joinedTimestamp: NOW }; // just joined -> Seed -> Sprout next
  const p = buildCommunityProgression(member, SERVER_AGE_TIERS, NOW);
  assert.equal(p.currentName, 'Seed');
  assert.equal(p.currentEmoji, '🌰');
  assert.equal(p.nextName, 'Sprout');
  assert.equal(p.nextEmoji, '🌱');
  assert.equal(p.daysUntilNext, 7); // 1 week
  assert.ok(p.text.startsWith('Community Seniority\n🌰 Seed '));
  assert.ok(p.text.includes(' 🌱 Sprout'));
  assert.ok(p.text.includes(`\n7 more days to reach the next level`), p.text);
});

test('buildCommunityProgression computes days + progress toward next tier', () => {
  // 4 days into the first week -> Sprout in 3 days
  const member = { id: 'u', joinedTimestamp: NOW - 4 * DAY };
  const p = buildCommunityProgression(member, SERVER_AGE_TIERS, NOW);
  assert.equal(p.currentName, 'Seed');
  assert.equal(p.daysUntilNext, 3);
  assert.ok(p.text.includes('3 more days to reach the next level'));
  // halfway through the week
  assert.ok(Math.abs(p.progress - 4 / 7) < 1e-9);
});

test('buildCommunityProgression uses "more days"', () => {
  const member = { id: 'u', joinedTimestamp: NOW - 6 * DAY };
  const p = buildCommunityProgression(member, SERVER_AGE_TIERS, NOW);
  assert.ok(p.text.includes('1 more days to reach the next level'), p.text);
});

test('buildCommunityProgression at higher tiers + top tier', () => {
  // exactly 1 year -> Sunflower -> Evergreen
  let p = buildCommunityProgression({ id: 'u', joinedTimestamp: NOW - 365 * DAY }, SERVER_AGE_TIERS, NOW);
  assert.equal(p.currentName, 'Sunflower'); assert.equal(p.currentEmoji, '🌻'); assert.equal(p.nextName, 'Evergreen'); assert.equal(p.nextEmoji, '🌳');
  // 8 years -> Ethereal top
  p = buildCommunityProgression({ id: 'u', joinedTimestamp: NOW - 8 * 365 * DAY }, SERVER_AGE_TIERS, NOW);
  assert.equal(p.currentName, 'Ethereal'); assert.equal(p.currentEmoji, '🌟'); assert.equal(p.next, null);
  assert.ok(p.text.includes(renderProgressBar(1)));
});

test('buildCommunityActivity renders exact format', () => {
  const a = buildCommunityActivity(0, ACTIVITY_TIERS);
  assert.equal(a.currentEmoji, '🌑'); assert.equal(a.nextEmoji, '🌒'); assert.equal(a.xpUntilNext, 160);
  assert.ok(a.text.startsWith('Community Activity\n🌑 '), a.text);
  assert.ok(a.text.includes(' 🌒'), a.text);
  assert.ok(a.text.includes('\n160 more xp to reach the next level'), a.text);

  // mid progression: 230 XP -> currently 🌒(160)..🌓(300), 70 more xp
  const b = buildCommunityActivity(230, ACTIVITY_TIERS);
  assert.equal(b.currentEmoji, '🌒'); assert.equal(b.nextEmoji, '🌓'); assert.equal(b.xpUntilNext, 70);
  assert.ok(b.text.includes('70 more xp to reach the next level'), b.text);

  // top tier
  const top = buildCommunityActivity(510000, ACTIVITY_TIERS);
  assert.equal(top.currentEmoji, '🔮'); assert.equal(top.next, null); assert.ok(top.text.includes('highest rank'));
});

test('buildXpMessage joins Community Seniority + Community Activity', () => {
  const member = { id: 'u', joinedTimestamp: NOW - 4 * DAY };
  const msg = buildXpMessage(member, { serverAgeTiers: SERVER_AGE_TIERS, activityTiers: ACTIVITY_TIERS, xp: 230, now: NOW });
  assert.ok(msg.includes('Community Seniority'));
  assert.ok(msg.includes('Community Activity'));
  assert.ok(msg.indexOf('Community Seniority') < msg.indexOf('Community Activity'));
  assert.ok(msg.includes('70 more xp to reach the next level'));
  assert.ok(msg.includes('3 more days to reach the next level'));
  // blank line between sections
  assert.ok(msg.includes('\n\nCommunity Activity'), msg); // blank line between sections
});

// ---------------------------------------------------------------------------
// /xp slash command
// ---------------------------------------------------------------------------

function mockInteraction({ commandName = 'xp', userId = 'u1', guildId = 'g1', member = null, guild = null, requestedUser = null } = {}) {
  const calls = { deferred: [], edited: [], replied: [] };
  return {
    commandName, user: { id: userId }, guildId,
    guild: guild ?? { id: guildId, members: { async fetch() { return member; } } },
    member,
    options: { getUser: (name) => (name === 'user' ? requestedUser : null) },
    isChatInputCommand: () => true,
    async deferReply(opts) { calls.deferred.push(opts); },
    async editReply(opts) { calls.edited.push(opts); },
    async reply(opts) { calls.replied.push(opts); },
    deferred: true, replied: false,
    calls,
  };
}

test('handleXpCommand ignores non-xp interactions', async () => {
  assert.equal(await handleXpCommand(mockInteraction({ commandName: 'release' })), false);
  assert.equal(await handleXpCommand({ isChatInputCommand: () => false }), false);
});

function embedFields(edited) {
  const embed = edited.embeds[0];
  const data = typeof embed.toJSON === 'function' ? embed.toJSON() : embed.data;
  return data;
}

test('handleXpCommand replies ephemerally with a green Community Seniority + Activity embed', async () => {
  db.exec('DELETE FROM xp_users');
  const member = { id: 'u1', joinedTimestamp: Date.now() - 4 * DAY, roles: { cache: new Map() } };
  db.prepare('INSERT INTO xp_users (guild_id,user_id,xp,messages) VALUES (?,?,?,?)').run('g1', 'u1', 230, 12);
  const interaction = mockInteraction({ member, guild: { id: 'g1', members: { async fetch() { return member; } } } });
  const handled = await handleXpCommand(interaction, { logger: silent });
  assert.equal(handled, true);
  assert.equal(interaction.calls.deferred[0].flags, 64); // ephemeral
  const edited = interaction.calls.edited[0];
  assert.ok(Array.isArray(edited.embeds) && edited.embeds.length === 1, 'embed output');
  const data = embedFields(edited);
  assert.equal(data.color, 0x57F287); // green
  const names = data.fields.map(f => f.name);
  assert.deepEqual(names, ['Community Seniority', 'Community Activity']);
  const text = JSON.stringify(data);
  assert.ok(text.includes('70 more xp to reach the next level'), text); // 230 XP
  assert.ok(text.includes('more days to reach the next level'), text);     // 4 days in
  assert.ok(text.includes('🟩'), text);                                    // green progress bar
});

test('handleXpCommand works with no guild member and no XP', async () => {
  db.exec('DELETE FROM xp_users');
  const interaction = mockInteraction({ userId: 'fresh-user', guildId: 'fresh-guild', guild: { id: 'fresh-guild', members: { async fetch() { return null; } } }, member: null });
  const handled = await handleXpCommand(interaction, { logger: silent });
  assert.equal(handled, true);
  const data = embedFields(interaction.calls.edited[0]);
  const text = JSON.stringify(data);
  assert.ok(text.includes('Community Seniority'));
  assert.ok(text.includes('🌑')); // 0 XP
});

test('/xp user shows the selected member to any caller', async () => {
  db.exec('DELETE FROM xp_users');
  const other = { id: 'u2', username: 'target', user: { id: 'u2', username: 'target' }, roles: { cache: new Map() }, joinedTimestamp: Date.now() - 10 * DAY };
  db.prepare('INSERT INTO xp_users (guild_id,user_id,xp,messages) VALUES (?,?,?,?)').run('g1', 'u2', 1000, 50);

  const interaction = mockInteraction({ requestedUser: other.user, guild: { id: 'g1', members: { async fetch() { return other; } } } });
  await handleXpCommand(interaction, { logger: silent });
  const data = embedFields(interaction.calls.edited[0]);
  const text = JSON.stringify(data);
  assert.ok(text.includes('target'), text);              // target member name in author
  assert.ok(text.includes('1000 XP'), text);            // footer shows target's XP
  assert.ok(text.includes('Community Activity'), text);
  // target's XP (1000) used, not requester's; not repeating emoji on 2nd line
  assert.ok(text.includes('more xp to reach the next level'), text);
});

test('/xp without a user shows the caller', async () => {
  db.exec('DELETE FROM xp_users');
  const member = { id: 'u1', joinedTimestamp: Date.now() - DAY, roles: { cache: new Map() } };
  const fetchedIds = [];
  const interaction = mockInteraction({
    userId: 'u1', member,
    guild: { id: 'g1', members: { async fetch(id) { fetchedIds.push(id); return member; } } },
  });
  await handleXpCommand(interaction, { logger: silent });
  assert.deepEqual(fetchedIds, ['u1']);
  const edited = interaction.calls.edited[0];
  assert.ok(edited.embeds, 'embed for self-target'); // not denied
});

test('startActivityRoleManager: new members get the baseline New member role (1577209429517013062) on GuildMemberAdd', async () => {
  const { startActivityRoleManager, NEW_MEMBER_ROLE_ID } = await import('../src/activity-roles.js');
  assert.equal(NEW_MEMBER_ROLE_ID, '1577209429517013062');

  const listeners = {};
  const client = {
    on: (ev, fn) => { listeners[ev] = fn; },
    off: () => {},
  };

  const added = [];
  const removed = [];
  const member = {
    id: 'newbie', user: { bot: false }, bot: false,
    guild: { id: 'g1' },
    roles: {
      cache: new Map(),
      add: async (id) => { added.push(id); },
      remove: async (id) => { removed.push(id); },
    },
  };

  const mgr = startActivityRoleManager(client, { configPath: 'activity-roles.md', logger: { warn() {}, error() {}, log() {} } });
  assert.ok(listeners.guildMemberAdd, 'GuildMemberAdd listener registered');

  await mgr.onGuildMemberAdd(member);

  // baseline new-member role added; nothing stale removed
  assert.ok(added.includes(NEW_MEMBER_ROLE_ID), `added=${added.join(',')}`);
  assert.equal(removed.length, 0);
});

test('startActivityRoleManager: bots and members without a role manager are ignored on join', async () => {
  const { startActivityRoleManager } = await import('../src/activity-roles.js');
  const mgr = startActivityRoleManager({ on() {}, off() {} }, { configPath: 'activity-roles.md', logger: { warn() {}, error() {}, log() {} } });

  let added = 0;
  await mgr.onGuildMemberAdd({ id: 'bot1', user: { bot: true }, roles: { cache: new Map(), add: async () => { added++; }, remove: async () => {} } });
  await mgr.onGuildMemberAdd({ id: 'noroles', user: { bot: false }, roles: { cache: new Map() } }); // no add fn
  assert.equal(added, 0);
});
