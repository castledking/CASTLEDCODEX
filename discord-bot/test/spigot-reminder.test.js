import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_PATH = ':memory:';
const { syncSpigotReminder, handleSpigotReminder } = await import('../src/spigot-reminder.js');

test('one persistent panel expires, retries, and restarts only once per admin click', async () => {
  const channelId = '1583151460999237773';
  const period = 29 * 86400;
  const start = 1800000000;
  const due = start + period;
  let sends = 0;
  let fail = false;
  const edits = [];
  const channel = {
    send: async payload => {
      sends++;
      assert.equal(payload.components.length, 0);
      return { id: '123' };
    },
    messages: { edit: async (id, payload) => {
      assert.equal(id, '123');
      if (fail) throw new Error('offline');
      edits.push(payload);
    } },
  };
  const client = { channels: { fetch: async id => {
    assert.equal(id, channelId);
    return channel;
  } } };
  await assert.rejects(syncSpigotReminder({ channels: { fetch: async () => { throw new Error("no access"); } } }, start), /no access/);
  await syncSpigotReminder(client, start + 60);
  await syncSpigotReminder(client, due - 1, true);
  await syncSpigotReminder(client, due - 1);
  assert.equal(edits.length, 1);
  assert.match(edits[0].embeds[0].data.description, new RegExp(String(due)));
  fail = true;
  await assert.rejects(syncSpigotReminder(client, due), /offline/);
  fail = false;
  await syncSpigotReminder(client, due + 1);
  const customId = edits.at(-1).components[0].components[0].data.custom_id;
  let admin = false;
  const interaction = {
    isButton: () => true, customId, channelId, message: { id: '123' }, guildId: '1',
    memberPermissions: { has: () => admin }, deferUpdate: async () => {},
    update: async payload => edits.push(payload),
  };
  await handleSpigotReminder(interaction, due + 2);
  assert.equal(edits.length, 2);
  admin = true;
  await Promise.all([handleSpigotReminder(interaction, due + 3), handleSpigotReminder(interaction, due + 4)]);
  assert.equal(edits.length, 3);
  assert.equal(edits.at(-1).components.length, 0);
  await syncSpigotReminder(client, due + 100, true);
  assert.match(edits.at(-1).embeds[0].data.description, new RegExp(String(due + 3 + period)));
  assert.equal(sends, 1);
});
