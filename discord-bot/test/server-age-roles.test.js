import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.DATABASE_PATH = ':memory:';

const {
  parseDuration,
  parseServerAgeRoles,
  loadServerAgeRoles,
  memberQualifies,
  resolveServerAgeRole,
  syncMemberServerAgeRoles,
  syncGuildServerAgeRoles,
  reconcileServerAgeRoles,
  startServerAgeRoleManager,
  getJoinedTimestampMs,
  durationMs,
  DEFAULT_SERVER_AGE_ROLES_PATH,
} = await import('../src/server-age-roles.js');

const silentLogger = { log() {}, warn() {}, error() {} };
const __dirname = dirname(fileURLToPath(import.meta.url));
const NOW = new Date('2025-06-15T00:00:00Z').getTime();
const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Parsing server-age-roles.md
// ---------------------------------------------------------------------------

test('the shipped server-age-roles.md parses into 13 ascending tiers', () => {
  const raw = readFileSync(join(__dirname, '..', 'server-age-roles.md'), 'utf-8');
  const tiers = parseServerAgeRoles(raw);
  assert.equal(tiers.length, 13);

  assert.deepEqual(tiers.map(t => [t.roleId, t.name]), [
    ['1399831733146489103', 'Seed'],
    ['1577204778423947436', 'Sprout'],
    ['1577204932006641734', 'Sapling'],
    ['1577205042463776878', 'Clover'],
    ['1577205137330675803', 'Blossom'],
    ['1577205225675296859', 'Sunflower'],
    ['1577205306050617344', 'Evergreen'],
    ['1577205369829335215', 'Lotus'],
    ['1577205431892320318', 'Maple'],
    ['1577205737166213131', 'Sakura'],
    ['1577205590990659624', 'Mycelium'],
    ['1577205841600450691', 'Ancient'],
    ['1577205922831400960', 'Ethereal'],
  ]);

  assert.deepEqual(tiers[0].duration, { amount: 0, unit: 'day' });
  assert.deepEqual(tiers[1].duration, { amount: 1, unit: 'week' });
  assert.deepEqual(tiers[2].duration, { amount: 1, unit: 'month' });
  assert.deepEqual(tiers[3].duration, { amount: 3, unit: 'month' });
  assert.deepEqual(tiers[4].duration, { amount: 6, unit: 'month' });
  assert.deepEqual(tiers[5].duration, { amount: 1, unit: 'year' });
  assert.deepEqual(tiers[12].duration, { amount: 8, unit: 'year' });

  for (let i = 1; i < tiers.length; i++) {
    assert.ok(tiers[i - 1].requiredMs <= tiers[i].requiredMs, 'tiers sorted ascending');
  }
});

test('loadServerAgeRoles reads the default file location', () => {
  const tiers = loadServerAgeRoles();
  assert.equal(tiers.length, 13);
  assert.ok(DEFAULT_SERVER_AGE_ROLES_PATH.endsWith('server-age-roles.md'));
});

test('loadServerAgeRoles returns [] for a missing file', () => {
  assert.deepEqual(loadServerAgeRoles(join(__dirname, 'does-not-exist.md')), []);
});

test('parseServerAgeRoles ignores headings, blanks, comments and junk', () => {
  const md = [
    '# Server age roles',
    '',
    '<!-- comment -->',
    '// also a comment',
    'some random prose',
    '12345 - Name without duration',
    '123456 - , only duration',
    '   ',
    '- 999999 - Bulleted, 1 day',
    '987654321 - Weird Separator: 1 week',
  ].join('\n');
  const tiers = parseServerAgeRoles(md);
  assert.equal(tiers.length, 4);
  const bulleted = tiers.find(t => t.roleId === '999999');
  assert.equal(bulleted.name, 'Bulleted');
  assert.deepEqual(bulleted.duration, { amount: 1, unit: 'day' });
  const noDuration = tiers.find(t => t.roleId === '12345');
  assert.deepEqual(noDuration.duration, { amount: 0, unit: 'day' });
  const weirdSep = tiers.find(t => t.roleId === '987654321');
  assert.deepEqual(weirdSep.duration, { amount: 1, unit: 'week' });
});

test('parseDuration handles new-member, weeks, months, years and unit aliases', () => {
  assert.deepEqual(parseDuration('new member'), { amount: 0, unit: 'day' });
  assert.deepEqual(parseDuration('New Member'), { amount: 0, unit: 'day' });
  assert.deepEqual(parseDuration('1 week'), { amount: 1, unit: 'week' });
  assert.deepEqual(parseDuration('1 month'), { amount: 1, unit: 'month' });
  assert.deepEqual(parseDuration('3 months'), { amount: 3, unit: 'month' });
  assert.deepEqual(parseDuration('6 months'), { amount: 6, unit: 'month' });
  assert.deepEqual(parseDuration('1 year'), { amount: 1, unit: 'year' });
  assert.deepEqual(parseDuration('2 years'), { amount: 2, unit: 'year' });
  assert.deepEqual(parseDuration('8 years'), { amount: 8, unit: 'year' });
  assert.deepEqual(parseDuration('14 days'), { amount: 14, unit: 'day' });
  assert.deepEqual(parseDuration('1w'), { amount: 1, unit: 'week' });
  assert.deepEqual(parseDuration('2mo'), { amount: 2, unit: 'month' });
  assert.deepEqual(parseDuration('1y'), { amount: 1, unit: 'year' });
  assert.deepEqual(parseDuration('0 days'), { amount: 0, unit: 'day' });
  assert.equal(parseDuration('nope'), null);
  assert.equal(parseDuration(''), null);
  assert.equal(parseDuration(null), null);
});

test('durationMs converts units', () => {
  assert.equal(durationMs({ amount: 1, unit: 'week' }), 7 * DAY);
  assert.equal(durationMs({ amount: 1, unit: 'month' }), 30 * DAY);
  assert.equal(durationMs({ amount: 1, unit: 'year' }), 365 * DAY);
  assert.equal(durationMs({ amount: 0, unit: 'day' }), 0);
  assert.ok(Number.isNaN(durationMs({ amount: 1, unit: 'fortnight' })));
});

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

test('memberQualifies boundary semantics are inclusive', () => {
  const week = { amount: 1, unit: 'week' };
  assert.equal(memberQualifies(NOW - 7 * DAY, week, NOW), true);
  assert.equal(memberQualifies(NOW - 7 * DAY + 1, week, NOW), false);
  assert.equal(memberQualifies(NOW - 6 * DAY, week, NOW), false);
  assert.equal(memberQualifies(NOW + DAY, week, NOW), false); // joined in the future
  assert.equal(memberQualifies(NaN, week, NOW), false);
  assert.equal(memberQualifies(null, week, NOW), false);
  assert.equal(memberQualifies(NOW - DAY, { amount: 1, unit: 'fortnight' }, NOW), false); // unknown unit
});

test('memberQualifies handles no-time-required tiers', () => {
  assert.equal(memberQualifies(NOW, { amount: 0, unit: 'day' }, NOW), true);
  assert.equal(memberQualifies(NOW - 1, { amount: 0, unit: 'day' }, NOW), true);
});

test('memberQualifies is calendar-aware for months and leap years', () => {
  const Z = s => new Date(s).getTime();
  // 1 month
  assert.equal(memberQualifies(Z('2025-05-15T00:00:00Z'), { amount: 1, unit: 'month' }, Z('2025-06-15T00:00:00Z')), true);
  assert.equal(memberQualifies(Z('2025-05-17T00:00:00Z'), { amount: 1, unit: 'month' }, Z('2025-06-15T00:00:00Z')), false);
  // short February: Jan 31 + 1 month = Feb 28
  assert.equal(memberQualifies(Z('2025-01-31T00:00:00Z'), { amount: 1, unit: 'month' }, Z('2025-02-28T00:00:00Z')), true);
  assert.equal(memberQualifies(Z('2025-01-31T00:00:00Z'), { amount: 1, unit: 'month' }, Z('2025-02-27T00:00:00Z')), false);
  // leap-year February 29
  assert.equal(memberQualifies(Z('2024-02-29T00:00:00Z'), { amount: 1, unit: 'year' }, Z('2025-02-28T00:00:00Z')), true);
  assert.equal(memberQualifies(Z('2024-02-29T00:00:00Z'), { amount: 1, unit: 'year' }, Z('2025-02-27T00:00:00Z')), false);
  // 1 year
  assert.equal(memberQualifies(Z('2024-06-15T00:00:00Z'), { amount: 1, unit: 'year' }, Z('2025-06-15T00:00:00Z')), true);
  assert.equal(memberQualifies(Z('2024-06-16T00:00:00Z'), { amount: 1, unit: 'year' }, Z('2025-06-15T00:00:00Z')), false);
});

const SHIPPED_TIERS = parseServerAgeRoles(readFileSync(join(__dirname, '..', 'server-age-roles.md'), 'utf-8'));

test('resolveServerAgeRole picks the highest appropriate tier', () => {
  const name = (joinedMs, now = NOW) => resolveServerAgeRole(joinedMs, SHIPPED_TIERS, now)?.name ?? null;

  assert.equal(name(NOW), 'Seed');                                 // just joined
  assert.equal(name(NOW - 1 * DAY), 'Seed');                       // 1 day
  assert.equal(name(NOW - 6 * DAY), 'Seed');                       // 6 days
  assert.equal(name(NOW - 7 * DAY), 'Sprout');                     // exactly 1 week
  assert.equal(name(NOW - 29 * DAY), 'Sprout');                    // 29 days
  assert.equal(name(NOW - 30 * DAY), 'Sapling');                   // 30 days
  assert.equal(name(new Date('2025-05-15T00:00:00Z').getTime()), 'Sapling');   // exactly 1 month
  assert.equal(name(new Date('2025-03-15T00:00:00Z').getTime()), 'Clover');    // exactly 3 months
  assert.equal(name(new Date('2024-12-15T00:00:00Z').getTime()), 'Blossom');   // exactly 6 months
  assert.equal(name(new Date('2024-06-15T00:00:00Z').getTime()), 'Sunflower'); // exactly 1 year
  assert.equal(name(new Date('2023-06-15T00:00:00Z').getTime()), 'Evergreen'); // exactly 2 years
  assert.equal(name(new Date('2022-06-15T00:00:00Z').getTime()), 'Lotus');     // exactly 3 years
  assert.equal(name(new Date('2021-06-15T00:00:00Z').getTime()), 'Maple');     // exactly 4 years
  assert.equal(name(new Date('2020-06-15T00:00:00Z').getTime()), 'Sakura');    // exactly 5 years
  assert.equal(name(new Date('2019-06-15T00:00:00Z').getTime()), 'Mycelium');  // exactly 6 years
  assert.equal(name(new Date('2018-06-15T00:00:00Z').getTime()), 'Ancient');   // exactly 7 years
  assert.equal(name(new Date('2017-06-15T00:00:00Z').getTime()), 'Ethereal');  // exactly 8 years
  assert.equal(name(new Date('2010-06-15T00:00:00Z').getTime()), 'Ethereal');  // way past top tier
});

test('resolveServerAgeRole maps shipped role IDs', () => {
  const tier = resolveServerAgeRole(NOW - 400 * DAY, SHIPPED_TIERS, NOW);
  assert.equal(tier.roleId, '1577205225675296859'); // Sunflower, 1 year
  assert.equal(tier.name, 'Sunflower');
});

test('getJoinedTimestampMs supports joinedTimestamp and joinedAt', () => {
  assert.equal(getJoinedTimestampMs({ joinedTimestamp: 123 }), 123);
  assert.equal(getJoinedTimestampMs({ joinedAt: new Date(123).toISOString() }), 123);
  assert.equal(getJoinedTimestampMs({ joinedAt: new Date(123) }), 123);
  assert.equal(getJoinedTimestampMs({}), null);
  assert.equal(getJoinedTimestampMs({ joinedTimestamp: null, joinedAt: null }), null);
});

// ---------------------------------------------------------------------------
// Member syncing
// ---------------------------------------------------------------------------

const TIERS = [
  { roleId: 'role-seed', name: 'Seed', duration: { amount: 0, unit: 'day' }, requiredMs: 0 },
  { roleId: 'role-week', name: 'Sprout', duration: { amount: 1, unit: 'week' }, requiredMs: 7 * DAY },
  { roleId: 'role-month', name: 'Sapling', duration: { amount: 1, unit: 'month' }, requiredMs: 30 * DAY },
];

function mockMember({ id = 'u1', bot = false, joinedTimestamp = NOW, heldRoles = [], failOn = null } = {}) {
  const cache = new Map(heldRoles.map(r => [r, { id: r }]));
  const calls = { add: [], remove: [] };
  return {
    id,
    user: { bot, tag: `${id}#0001`, username: id },
    joinedTimestamp,
    roles: {
      cache,
      async add(roleId, reason) {
        calls.add.push({ roleId, reason });
        if (failOn?.add === roleId) throw new Error('50013 Missing Permissions');
        cache.set(roleId, { id: roleId });
      },
      async remove(roleId, reason) {
        calls.remove.push({ roleId, reason });
        if (failOn?.remove === roleId) throw new Error('50013 Missing Permissions');
        cache.delete(roleId);
      },
    },
    calls,
  };
}

test('syncMemberServerAgeRoles adds the appropriate role', async () => {
  const member = mockMember({ joinedTimestamp: NOW - 10 * DAY });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger });
  assert.equal(result.targetRoleId, 'role-week');
  assert.deepEqual(result.added, ['role-week']);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(member.calls.add.map(c => c.roleId), ['role-week']);
  assert.equal(member.calls.add[0].reason, 'Server age role sync');
  assert.ok(member.roles.cache.has('role-week'));
  assert.equal(result.errors.length, 0);
});

test('syncMemberServerAgeRoles is a no-op when already correct', async () => {
  const member = mockMember({ joinedTimestamp: NOW - 10 * DAY, heldRoles: ['role-week', 'unmanaged'] });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger });
  assert.equal(result.alreadyCorrect, true);
  assert.equal(member.calls.add.length, 0);
  assert.equal(member.calls.remove.length, 0);
  assert.ok(member.roles.cache.has('unmanaged')); // never touch unmanaged roles
});

test('syncMemberServerAgeRoles removes stale managed tiers only after target is satisfied', async () => {
  const member = mockMember({
    joinedTimestamp: NOW - 40 * DAY,
    heldRoles: ['role-seed', 'role-week', 'unmanaged'],
  });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger });
  assert.equal(result.targetRoleId, 'role-month');
  assert.deepEqual(result.added, ['role-month']);
  assert.deepEqual([...result.removed].sort(), ['role-seed', 'role-week']);
  assert.ok(member.roles.cache.has('role-month'));
  assert.ok(member.roles.cache.has('unmanaged'));
  assert.ok(!member.roles.cache.has('role-seed'));
  assert.ok(!member.roles.cache.has('role-week'));
});

test('syncMemberServerAgeRoles does not remove stale roles if adding the target fails', async () => {
  const member = mockMember({
    joinedTimestamp: NOW - 40 * DAY,
    heldRoles: ['role-seed'],
    failOn: { add: 'role-month' },
  });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger });
  assert.equal(result.added.length, 0);
  assert.equal(result.removed.length, 0); // kept stale role rather than leaving member with nothing
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].action, 'add');
  assert.ok(member.roles.cache.has('role-seed'));
});

test('syncMemberServerAgeRoles collects remove errors without failing', async () => {
  const member = mockMember({
    joinedTimestamp: NOW - 10 * DAY,
    heldRoles: ['role-seed'],
    failOn: { remove: 'role-seed' },
  });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger });
  assert.deepEqual(result.added, ['role-week']);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].action, 'remove');
});

test('syncMemberServerAgeRoles honors removeStale=false', async () => {
  const member = mockMember({ joinedTimestamp: NOW - 10 * DAY, heldRoles: ['role-seed'] });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger, removeStale: false });
  assert.deepEqual(result.added, ['role-week']);
  assert.deepEqual(result.removed, []);
  assert.ok(member.roles.cache.has('role-seed'));
});

test('syncMemberServerAgeRoles skips bots, unknown join dates, empty tiers', async () => {
  const bot = mockMember({ bot: true, joinedTimestamp: NOW - 400 * DAY });
  assert.equal((await syncMemberServerAgeRoles(bot, TIERS, { now: NOW, logger: silentLogger })).skipped, 'bot');
  assert.equal(bot.calls.add.length, 0);

  const noJoin = mockMember({ joinedTimestamp: null });
  assert.equal((await syncMemberServerAgeRoles(noJoin, TIERS, { now: NOW, logger: silentLogger })).skipped, 'unknown-join-date');

  const member = mockMember({ joinedTimestamp: NOW - DAY });
  assert.equal((await syncMemberServerAgeRoles(member, [], { now: NOW, logger: silentLogger })).skipped, 'no-tiers');
  assert.equal(member.calls.add.length, 0);
});

test('syncMemberServerAgeRoles gives brand-new members the Seed role', async () => {
  const member = mockMember({ joinedTimestamp: NOW });
  const result = await syncMemberServerAgeRoles(member, SHIPPED_TIERS, { now: NOW, logger: silentLogger });
  assert.equal(result.targetRoleId, '1399831733146489103');
  assert.deepEqual(result.added, ['1399831733146489103']);
});

test('syncMemberServerAgeRoles dryRun changes nothing', async () => {
  const member = mockMember({ joinedTimestamp: NOW - 10 * DAY, heldRoles: ['role-seed'] });
  const result = await syncMemberServerAgeRoles(member, TIERS, { now: NOW, logger: silentLogger, dryRun: true });
  assert.deepEqual(result.added, ['role-week']);
  assert.equal(member.calls.add.length, 0);
  assert.equal(member.calls.remove.length, 0);
});

// ---------------------------------------------------------------------------
// Guild sweep
// ---------------------------------------------------------------------------

function mockGuild(members, { id = 'g1', fetchThrows = false } = {}) {
  const cache = new Map(members.map(m => [m.id, m]));
  return {
    id,
    name: 'Test Guild',
    members: {
      cache,
      me: { permissions: { has: () => true } },
      async fetch() {
        if (fetchThrows) throw new Error('Missing Access');
        return cache;
      },
    },
  };
}

test('syncGuildServerAgeRoles goes through ~100 members and assigns appropriate roles', async () => {
  // 100 members spread across every tier + bots + unknown joins.
  const members = [];
  const joinedOffsetsDays = [0, 3, 8, 45, 100, 200, 400, 800, 1100, 1500, 1900, 2400, 3000];
  for (let i = 0; i < 100; i++) {
    const days = joinedOffsetsDays[i % joinedOffsetsDays.length];
    members.push(mockMember({ id: `m${i}`, joinedTimestamp: NOW - days * DAY }));
  }
  members.push(mockMember({ id: 'bot', bot: true, joinedTimestamp: NOW - 900 * DAY }));
  members.push(mockMember({ id: 'nodate', joinedTimestamp: null }));

  const guild = mockGuild(members);
  const stats = await syncGuildServerAgeRoles(guild, SHIPPED_TIERS, { now: NOW, logger: silentLogger });

  assert.equal(stats.membersScanned, 102);
  assert.equal(stats.skipped, 2); // bot + unknown join date
  // Every human member ends up with exactly the appropriate shipped role.
  for (const member of members) {
    if (member.user.bot || member.joinedTimestamp == null) continue;
    const expected = resolveServerAgeRole(member.joinedTimestamp, SHIPPED_TIERS, NOW);
    assert.ok(member.roles.cache.has(expected.roleId), `${member.id} should have ${expected.name}`);
    const managedHeld = [...member.roles.cache.keys()].filter(k => SHIPPED_TIERS.some(t => t.roleId === k));
    assert.deepEqual(managedHeld, [expected.roleId], `${member.id} should hold exactly one managed age role`);
  }
  assert.equal(stats.errors, 0);
  // Sanity: members spread across tiers produced adds.
  assert.ok(stats.rolesAdded > 0);
  assert.equal(stats.membersUpdated, 100);
});

test('syncGuildServerAgeRoles keeps sweeping when one member errors', async () => {
  const good = mockMember({ id: 'good', joinedTimestamp: NOW - 10 * DAY });
  const bad = mockMember({ id: 'bad', joinedTimestamp: NOW - 10 * DAY, failOn: { add: 'role-week' } });
  const good2 = mockMember({ id: 'good2', joinedTimestamp: NOW });
  const guild = mockGuild([good, bad, good2]);
  const stats = await syncGuildServerAgeRoles(guild, TIERS, { now: NOW, logger: silentLogger });
  assert.equal(stats.membersScanned, 3);
  assert.equal(stats.errors, 1);
  assert.ok(good.roles.cache.has('role-week'));
  assert.ok(good2.roles.cache.has('role-seed'));
});

test('syncGuildServerAgeRoles falls back to cache when members.fetch fails', async () => {
  const member = mockMember({ id: 'm1', joinedTimestamp: NOW - 10 * DAY });
  const guild = mockGuild([member], { fetchThrows: true });
  const stats = await syncGuildServerAgeRoles(guild, TIERS, { now: NOW, logger: silentLogger });
  assert.equal(stats.membersScanned, 1);
  assert.ok(member.roles.cache.has('role-week'));
});

// ---------------------------------------------------------------------------
// Reconciliation + manager
// ---------------------------------------------------------------------------

function mockClient(guilds, { guildId = null } = {}) {
  const cache = new Map(guilds.map(g => [g.id, g]));
  const listeners = new Map();
  return {
    guilds: {
      cache,
      async fetch(id) {
        if (id) return cache.get(id) ?? null;
        return cache;
      },
    },
    on(event, fn) { const l = listeners.get(event) ?? []; l.push(fn); listeners.set(event, l); return this; },
    off(event, fn) { const l = listeners.get(event) ?? []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); return this; },
    emit(event, ...args) { for (const fn of listeners.get(event) ?? []) fn(...args); },
    listeners,
  };
}

test('reconcileServerAgeRoles sweeps every guild member and reports stats', async () => {
  const member = mockMember({ id: 'm1', joinedTimestamp: NOW - 10 * DAY });
  const guild = mockGuild([member]);
  const client = mockClient([guild]);
  const stats = await reconcileServerAgeRoles(client, { tiers: TIERS, now: NOW, logger: silentLogger });
  assert.equal(stats.tiers, TIERS.length);
  assert.equal(stats.guildsScanned, 1);
  assert.equal(stats.membersScanned, 1);
  assert.equal(stats.rolesAdded, 1);
  assert.ok(member.roles.cache.has('role-week'));
});

test('reconcileServerAgeRoles honors GUILD_ID / guildId', async () => {
  const g1 = mockGuild([mockMember({ id: 'a', joinedTimestamp: NOW - 10 * DAY })], { id: 'g1' });
  const g2 = mockGuild([mockMember({ id: 'b', joinedTimestamp: NOW - 10 * DAY })], { id: 'g2' });
  const client = mockClient([g1, g2]);
  const stats = await reconcileServerAgeRoles(client, { tiers: TIERS, guildId: 'g2', now: NOW, logger: silentLogger });
  assert.equal(stats.guildsScanned, 1);
  assert.equal(stats.guilds[0].guildId, 'g2');
});

test('reconcileServerAgeRoles reads server-age-roles.md by default', async () => {
  const member = mockMember({ id: 'm1', joinedTimestamp: NOW - 400 * DAY });
  const client = mockClient([mockGuild([member])]);
  const stats = await reconcileServerAgeRoles(client, { now: NOW, logger: silentLogger });
  assert.equal(stats.tiers, 13);
  assert.ok(member.roles.cache.has('1577205225675296859')); // Sunflower
});

test('reconcileServerAgeRoles no-ops when no tiers are configured', async () => {
  const client = mockClient([mockGuild([mockMember()])]);
  const stats = await reconcileServerAgeRoles(client, { tiers: [], logger: silentLogger });
  assert.equal(stats.tiers, 0);
  assert.equal(stats.membersScanned, 0);
});

test('startServerAgeRoleManager runs an initial sweep, reconciles new members, and can stop', async () => {
  const member = mockMember({ id: 'm1', joinedTimestamp: Date.now() - 10 * DAY });
  const guild = mockGuild([member]);
  const client = mockClient([guild]);
  const manager = startServerAgeRoleManager(client, {
    configPath: join(__dirname, '..', 'server-age-roles.md'),
    sweepIntervalMs: 0, // disable periodic timer in test
    logger: silentLogger,
  });

  // Initial rebuild sweep across every member.
  await manager.ready;
  assert.ok(member.roles.cache.has('1577204778423947436')); // Sprout, 1 week

  // New member joins.
  const newbie = mockMember({ id: 'm2', joinedTimestamp: Date.now() });
  guild.members.cache.set(newbie.id, newbie);
  client.emit('guildMemberAdd', newbie);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(newbie.roles.cache.has('1399831733146489103')); // Seed

  manager.stop();
});
