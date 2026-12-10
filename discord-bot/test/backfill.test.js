import assert from 'node:assert/strict';
import test from 'node:test';
process.env.DATABASE_PATH = ':memory:';
const { backfillActivityFromHistory, getXp } = await import('../src/activity-roles.js');
const { db } = await import('../src/db.js');

const silent = { log() {}, warn() {}, error() {} };
const DAY = 86400000;

function msg(id, userId, content, ts, channelId, bot = false) {
  return { id: String(id), content, author: { id: userId, bot }, guild: { id: 'g' }, guildId: 'g', channelId, webhookId: null, createdTimestamp: ts };
}
function batch(arr) { return { size: arr.length, values: () => arr[Symbol.iterator](), first: () => arr[0], last: () => arr[arr.length - 1] }; }
function mockChannel(id, pages) {
  return { id, name: id, isTextBased: () => true, isDMBased: () => false, permissionsFor: () => null,
    messages: { async fetch({ before } = {}) { 
      // pages: array of arrays; page 0 first call, then next
      if (!before) return batch(pages[0] ?? []);
      // find page index by which page contains id `before`
      for (let i = 0; i < pages.length; i++) if (pages[i].some(m => m.id === before)) return batch(pages[i + 1] ?? []);
      return batch([]);
    } } };
}

function mockMember(id) { const cache = new Map(); return { id, user: { bot: false }, roles: { cache, async add(r){cache.set(r,{id:r});}, async remove(r){cache.delete(r);} } }; }

test('backfill counts eligible historical messages, applies cooldown + duplicate, seeds XP + roles', async () => {
  db.exec('DELETE FROM xp_users');
  const T = 1_000_000_000_000;
  // user A: 3 eligible spaced >60s + 1 consecutive duplicate + 1 too short + 1 command
  const chMsgs = [
    msg(100, 'A', 'hello world', T, 'c1'),
    msg(101, 'A', 'hello world', T + 1000, 'c1'),      // consecutive duplicate -> no
    msg(102, 'A', 'hi', T + 2000, 'c1'),               // too short -> no
    msg(103, 'A', '!axion', T + 3000, 'c1'),           // command -> no
    msg(104, 'A', 'second message here', T + 61000, 'c1'), // >60s -> count
    msg(105, 'A', 'third message here', T + 62000, 'c1'),  // within 60s of prev -> NO (cooldown)
    msg(106, 'B', 'b message here friend', T + 100, 'c1'),
    msg(107, 'bot', 'bot message hello', T + 100, 'c1', true),
  ];
  const ch1 = mockChannel('c1', [chMsgs]);
  const memberA = mockMember('A'); const memberB = mockMember('B');
  const members = new Map([['A', memberA], ['B', memberB]]);
  const guild = { id: 'g', members: { me: null, async fetch() { return members; }, cache: members }, channels: { cache: new Map([['c1', ch1]]), async fetch() { return new Map([['c1', ch1]]); } } };
  const client = { guilds: { cache: new Map([['g', guild]]), async fetch() { return guild; } } };

  const stats = await backfillActivityFromHistory(client, { guildId: 'g', logger: silent, configPath: new URL('../activity-roles.md', import.meta.url).pathname });

  // A: msg@T counts, dup@T+1s no, short no, command no, @T+61s counts, @T+62s cooldown no => 2
  // B: 1; bot: no
  assert.equal(getXp('g', 'A'), 40);  // 2 * 20
  assert.equal(getXp('g', 'B'), 20);  // 1 * 20
  assert.equal(getXp('g', 'bot'), 0); // bots don't count
  assert.ok(stats.membersUpdated >= 2);
  assert.ok(stats.rolesAdded >= 1);
  // A got at least the New-member activity role (and possibly more)
  assert.ok(memberA.roles.cache.size >= 1);
});

test('backfill skips non-text + unreadable + excluded channels', async () => {
  db.exec('DELETE FROM xp_users');
  const T = 1_000_000_000_000;
  const ch = mockChannel('c1', [[msg(1, 'A', 'hello world', T, 'c1')]]);
  const noRead = { ...ch, id: 'c2', permissionsFor: () => ({ has: () => false }) };
  const notText = { id: 'c3', isTextBased: () => false, isDMBased: () => true };
  const guild = { id: 'g', members: { me: null, async fetch() { return new Map([['A', mockMember('A')]]); } }, channels: { async fetch() { return new Map([['c1', ch], ['c2', noRead], ['c3', notText]]); } } };
  const client = { guilds: { cache: new Map([['g', guild]]), async fetch() { return guild; } } };
  const stats = await backfillActivityFromHistory(client, { guildId: 'g', logger: silent, excludedChannels: new Set(['c1']) });
  // c1 excluded, c2 unreadable, c3 not text => nothing counted
  assert.equal(stats.eligibleMessages, 0);
  assert.equal(getXp('g', 'A'), 0);
});
