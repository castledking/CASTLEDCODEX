import assert from 'node:assert/strict';
import test from 'node:test';
import { Colors } from 'discord.js';
import { RESTRICTED_VIOLATIONS_CHANNEL_ID } from '../src/constants.js';
import {
  buildRestrictedViolationEmbed,
  snapshotRestrictedViolation,
  reportRestrictedViolation,
} from '../src/restricted-channels.js';

const SENT_AT = new Date('2026-12-12T10:00:00.000Z');
const REMOVED_AT = new Date('2026-12-12T10:00:05.000Z');

function sampleViolation(overrides = {}) {
  return {
    userId: 'u1',
    username: 'playerone',
    channelId: 'c1',
    channelName: 'vip-lounge',
    messageId: 'm1',
    content: 'hello can I get a download link?',
    attachments: [],
    embedCount: 0,
    stickerNames: [],
    createdAt: SENT_AT,
    removedAt: REMOVED_AT,
    reason: 'Missing VIP role in a restricted channel',
    removedBy: { id: 'bot1', username: 'Castled Bot' },
    ...overrides,
  };
}

test('violations channel ID defaults to the requested channel', () => {
  assert.equal(RESTRICTED_VIOLATIONS_CHANNEL_ID, '1399833680297595022');
});

test('violation embed documents who, what, where, when and why, transcript-style', () => {
  const embed = buildRestrictedViolationEmbed(sampleViolation()).toJSON();
  const fields = Object.fromEntries(embed.fields.map(f => [f.name, f.value]));

  assert.match(embed.title, /^🚫 Restricted Channel Violation · #vip-lounge$/);
  assert.equal(embed.color, Colors.Blue);

  // Same emoji field labels as the ticket transcripts.
  assert.equal(fields['#️⃣ Channel'], '<#c1> (#vip-lounge)');
  assert.equal(fields['👤 Member'], 'playerone (u1)');
  assert.equal(fields['🆔 Message ID'], 'm1');
  assert.equal(fields['📝 Message'], 'hello can I get a download link?');
  assert.equal(fields['🕐 Sent'], SENT_AT.toISOString());
  assert.equal(fields['🕑 Removed'], REMOVED_AT.toISOString());
  assert.equal(fields['📋 Reason'], 'Missing VIP role in a restricted channel');
  assert.match(fields['🛠️ Removed by'], /Castled Bot/);
  assert.match(fields['🛠️ Removed by'], /bot1/);
});

test('long messages are split across fields without losing text', () => {
  const content = 'x'.repeat(2500);
  const embed = buildRestrictedViolationEmbed(sampleViolation({ content })).toJSON();
  const messageFields = embed.fields.filter(f => f.name.startsWith('📝 Message'));

  assert.ok(messageFields.length > 1);
  for (const field of messageFields) assert.ok(field.value.length <= 1024);
  assert.equal(messageFields.map(f => f.value).join(''), content);
});

test('attachment-only messages still document what was sent', () => {
  const embed = buildRestrictedViolationEmbed(sampleViolation({
    content: '',
    attachments: [{ name: 'sneaky.png', url: 'https://cdn.example/sneaky.png' }],
    stickerNames: ['wave'],
    embedCount: 1,
  })).toJSON();
  const fields = Object.fromEntries(embed.fields.map(f => [f.name, f.value]));

  assert.equal(fields['📝 Message'], '(no text content)');
  assert.match(fields['📎 Attachments'], /sneaky\.png/);
  assert.match(fields['📎 Attachments'], /https:\/\/cdn\.example\/sneaky\.png/);
  assert.equal(fields['🏷️ Stickers'], 'wave');
  assert.equal(fields['🖼️ Embeds'], '1');
});

test('snapshot captures a discord message before deletion', () => {
  const message = {
    id: 'm9',
    content: 'hi there',
    author: { id: 'u9', username: 'someone' },
    channelId: 'c9',
    channel: { id: 'c9', name: 'vip-lounge' },
    attachments: new Map([['a1', { name: 'clip.mp4', url: 'https://cdn.example/clip.mp4' }]]),
    embeds: [],
    stickers: new Map([['s1', { name: 'wave' }]]),
    createdAt: SENT_AT,
  };

  const snap = snapshotRestrictedViolation(message, {
    removedBy: { id: 'bot1', username: 'Castled Bot' },
  });

  assert.equal(snap.userId, 'u9');
  assert.equal(snap.username, 'someone');
  assert.equal(snap.channelId, 'c9');
  assert.equal(snap.channelName, 'vip-lounge');
  assert.equal(snap.messageId, 'm9');
  assert.equal(snap.content, 'hi there');
  assert.deepEqual(snap.attachments, [{ name: 'clip.mp4', url: 'https://cdn.example/clip.mp4' }]);
  assert.deepEqual(snap.stickerNames, ['wave']);
  assert.equal(snap.createdAt, SENT_AT);
  assert.ok(snap.removedAt instanceof Date);
  assert.match(snap.reason, /VIP/);
});

test('report posts the violation embed to the log channel with no mentions', async () => {
  const sent = [];
  const fetched = [];
  const client = {
    channels: {
      fetch: async id => {
        fetched.push(id);
        return { isTextBased: () => true, send: async p => { sent.push(p); } };
      },
    },
  };

  const ok = await reportRestrictedViolation(client, sampleViolation());

  assert.equal(ok, true);
  assert.deepEqual(fetched, ['1399833680297595022']);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].allowedMentions, { parse: [] });
  const embed = sent[0].embeds[0].toJSON();
  assert.match(embed.title, /Restricted Channel Violation/);
  assert.equal(Object.fromEntries(embed.fields.map(f => [f.name, f.value]))['📝 Message'], 'hello can I get a download link?');
});

test('report never throws when the log channel is missing or sending fails', async () => {
  const missing = { channels: { fetch: async () => null } };
  assert.equal(await reportRestrictedViolation(missing, sampleViolation()), false);

  const notText = { channels: { fetch: async () => ({ isTextBased: () => false, send: async () => {} }) } };
  assert.equal(await reportRestrictedViolation(notText, sampleViolation()), false);

  const failing = {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        send: async () => { throw new Error('Missing Access'); },
      }),
    },
  };
  assert.equal(await reportRestrictedViolation(failing, sampleViolation()), false);
});
