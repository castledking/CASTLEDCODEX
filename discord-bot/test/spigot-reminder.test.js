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
  let pings = 0;
  let deletes = 0;
  let fail = false;
  const edits = [];
  const channel = {
    send: async payload => {
      if (payload.content) {
        assert.match(payload.content, /<@200786246816104448>/);
        assert.deepEqual(payload.allowedMentions, { parse: [], users: ['200786246816104448'] });
        pings++;
        return { id: 'ping' };
      }
      sends++;
      assert.equal(payload.components.length, 0);
      return { id: '123' };
    },
    messages: { delete: async id => {
      assert.equal(id, 'ping');
      if (++deletes === 1) throw new Error('delete failed');
    }, edit: async (id, payload) => {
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
  await assert.rejects(syncSpigotReminder(client, due + 1), /delete failed/);
  await syncSpigotReminder(client, due + 2);
  assert.equal(pings, 1);
  assert.equal(deletes, 2);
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
  await syncSpigotReminder(client, due + 3 + period);
  await syncSpigotReminder(client, due + 4 + period, true);
  assert.equal(pings, 2);
  assert.equal(deletes, 3);
  assert.equal(sends, 1);
});
