import assert from 'node:assert/strict';
import test from 'node:test';
import { MessageFlags } from 'discord.js';
import { projectDownload } from '../src/downloads.js';
import { projects } from '../src/config.js';

process.env.DATABASE_PATH = ':memory:';
const { stmts, db } = await import('../src/db.js');
const { handleInteraction } = await import('../src/interactions.js');
const { buildGlobalMessage } = await import('../src/release-message.js');

const fixture = {
  name: 'Example', notes_url: 'https://example.com/docs',
  download_links: [
    { label: 'SpigotMC', url: 'https://www.spigotmc.org/resources/example.123/' },
    { label: 'GitHub', url: 'https://github.com/example/project/releases' },
    { label: 'Modrinth', url: 'https://modrinth.com/plugin/example' },
  ],
};

test('downloads prefer the Modrinth versions tab and never use the documentation link', () => {
  assert.deepEqual(projectDownload(fixture), { label: 'Modrinth', url: 'https://modrinth.com/plugin/example/versions' });
  assert.deepEqual(projectDownload({ ...fixture, download_links: fixture.download_links.slice(0, 2) }), {
    label: 'GitHub', url: 'https://github.com/example/project/releases',
  });
  assert.equal(projectDownload({ ...fixture, download_links: fixture.download_links.slice(0, 1) }), null);
  assert.equal(projectDownload({ download_links: [] }, { release_url: 'https://spigotmc.org/resources/example.123/' }), null);
  assert.equal(projectDownload({ download_links: [{ url: 'javascript:alert(1)' }] }), null);
  assert.deepEqual(projectDownload(projects.axion), { label: 'Downloads', url: 'https://castled.codes/axion/downloads' });
});

function selection(values) {
  let payload;
  const interaction = {
    customId: 'release:download', values, user: { id: 'picker-user' },
    isButton: () => false, isStringSelectMenu: () => true,
    reply: async data => { payload = data; },
    update: () => { throw Error('download selection edited the shared message'); },
  };
  return { interaction, reply: () => payload };
}

test('download selections use the current release and do not change subscription or delivery state', async () => {
  stmts.subscribe.run('picker-user');
  stmts.subscribeProject.run('picker-user', 'chess');
  stmts.insertRelease.run('test-allium', 'allium', '0.2.19a', 'Allium', '',
    'https://example.com/old-notes', 'https://example.com/old-download', '2026-10-26T00:00:00Z');
  const picker = buildGlobalMessage(stmts.latestPerProject.all());
  const option = picker.components[0].toJSON().components[0].options.find(o => o.value === 'allium');
  assert.equal(option.label, 'Allium · v0.2.19a');
  assert.equal(picker.components[1].toJSON().components[0].custom_id, 'release:subscribe');

  db.prepare('UPDATE releases SET version = ? WHERE project_id = ?').run('0.2.20', 'allium');
  const click = selection(['allium']);
  assert.equal(await handleInteraction(click.interaction), true);
  const reply = click.reply();
  assert.equal(reply.flags, MessageFlags.Ephemeral);
  assert.match(reply.content, /Allium · v0.2.20/);
  const button = reply.components[0].toJSON().components[0];
  assert.equal(button.style, 5);
  assert.equal(button.url, 'https://modrinth.com/plugin/allium-essentials/versions');
  assert.deepEqual(stmts.getUserSubscriptions.all('picker-user').map(row => row.project_id), ['chess']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM delivery_jobs').get().n, 0);
});

test('stale or forged project selections cannot provide their own URL or trigger subscriptions', async () => {
  for (const values of [['https://attacker.example'], ['__proto__'], [], ['allium', 'chess']]) {
    const click = selection(values);
    assert.equal(await handleInteraction(click.interaction), true);
    assert.equal(click.reply().flags, MessageFlags.Ephemeral);
    assert.match(click.reply().content, /no longer available/);
    assert.equal(click.reply().components, undefined);
  }
});

test('a project without an announced release has an honest label and a project download link', async () => {
  const click = selection(['stall']);
  assert.equal(await handleInteraction(click.interaction), true);
  assert.match(click.reply().content, /Stall · No release yet/);
  assert.equal(click.reply().components[0].toJSON().components[0].url, 'https://modrinth.com/mod/Stall/versions');
});
