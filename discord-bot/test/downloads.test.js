import assert from 'node:assert/strict';
import test from 'node:test';
import { MessageFlags } from 'discord.js';
import { projectDownload } from '../src/downloads.js';
import { projects } from '../src/config.js';
import { handleHintCommand } from '../src/hint-command.js';

process.env.DATABASE_PATH = ':memory:';
const { stmts, db } = await import('../src/db.js');
const { handleInteraction } = await import('../src/interactions.js');
const { buildGlobalMessage } = await import('../src/release-message.js');
const { buildReleaseDmMessage } = await import('../src/dm-worker.js');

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
  assert.deepEqual(projectDownload(projects.axion), { label: 'Codeberg', url: 'https://codeberg.org/castledking/Axion/releases' });
  assert.deepEqual(projectDownload(projects.cinchs_missing_blocks_paperized), {
    label: 'MC Foundry', url: 'https://mc-foundry.com/p/cinchs-missing-blocks-paperized',
  });
});

test('Axion and CMB hint buttons link to the current release destinations', async () => {
  for (const [command, urls] of [
    ['!axion', ['https://codeberg.org/castledking/Axion/releases', 'https://mc-foundry.com/p/axion', 'https://mc-foundry.com/p/axion-paper']],
    ['!cmb', ['https://mc-foundry.com/p/cinchs-missing-blocks-paperized', 'https://hangar.papermc.io/Towkio/CinchsMissingBlocksPaperized']],
  ]) {
    let result;
    assert.equal(await handleHintCommand({ content: command, reply: data => { result = data; } }), true);
    assert.deepEqual(result.components[0].toJSON().components.map(button => button.url), urls);
  }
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
  assert.equal(click.reply().components[0].toJSON().components[0].url, 'https://modrinth.com/plugin/stall/versions');
});

test('Pandora Enhanced uses its custom icon in the latest release line, subscribe picker, and blue DM embed', async () => {
  stmts.insertRelease.run(
    'PandoraLauncher-Enhanced-v4.1.0',
    'pandora',
    '4.1.0',
    'Pandora Enhanced v4.1.0',
    '',
    'https://github.com/castledking/PandoraLauncher-Enhanced/releases/tag/v4.1.0',
    'https://github.com/castledking/PandoraLauncher-Enhanced/releases/latest',
    '2026-11-20T08:00:00Z',
  );

  const globalMsg = buildGlobalMessage(stmts.latestPerProject.all());
  const embedDesc = globalMsg.embeds[0].toJSON().description;
  assert.match(embedDesc, /\*\*Latest release:\*\* <:pandora:1571137391966560419> Pandora Enhanced v4\.1\.0/);

  const downloadOption = globalMsg.components[0].toJSON().components[0].options.find(o => o.value === 'pandora');
  assert.equal(downloadOption.label, 'Pandora Enhanced · v4.1.0');
  assert.deepEqual(downloadOption.emoji, { id: '1571137391966560419', name: 'pandora' });

  const downloadClick = selection(['pandora']);
  assert.equal(await handleInteraction(downloadClick.interaction), true);
  assert.equal(
    downloadClick.reply().components[0].toJSON().components[0].url,
    'https://github.com/castledking/PandoraLauncher-Enhanced/releases/latest',
  );

  let subReply;
  const subInteraction = {
    customId: 'release:subscribe',
    user: { id: 'picker-user' },
    isButton: () => true,
    isStringSelectMenu: () => false,
    reply: async data => { subReply = data; },
  };
  assert.equal(await handleInteraction(subInteraction), true);
  const subOption = subReply.components[0].toJSON().components[0].options.find(o => o.value === 'pandora');
  assert.equal(subOption.label, 'Pandora Enhanced');
  assert.deepEqual(subOption.emoji, { id: '1571137391966560419', name: 'pandora' });

  const dm = buildReleaseDmMessage({
    project_id: 'pandora',
    version: '4.1.0',
    release_url: 'https://github.com/castledking/PandoraLauncher-Enhanced/releases/tag/v4.1.0',
    published_at: '2026-11-20T08:00:00Z',
  });
  const dmEmbed = dm.embeds[0].toJSON();
  assert.equal(dmEmbed.color, 0x3B82F6);
  assert.equal(
    dmEmbed.description,
    'New project: **Pandora Enhanced** has released! [v4.1.0](https://github.com/castledking/PandoraLauncher-Enhanced/releases/tag/v4.1.0)',
  );
  assert.equal(dmEmbed.thumbnail.url, 'https://castled.codes/assets/pandora.png');
});

test('Allium DMs link the Modrinth versions tab, which lists the Paper, Fabric and NeoForge files', () => {
  const dm = buildReleaseDmMessage({
    project_id: 'allium',
    version: '1.0.3',
    release_url: 'https://github.com/castledking/Allium/releases/tag/v1.0.3',
    published_at: '2026-11-29T20:40:00Z',
  });
  assert.equal(
    dm.embeds[0].toJSON().description,
    '**Allium** has updated to [v1.0.3](https://modrinth.com/plugin/allium-essentials/versions)',
  );
});

test('Sugarcane appears in the download picker with its icon and is labelled by build number', async () => {
  const before = buildGlobalMessage(stmts.latestPerProject.all());
  const unreleased = before.components[0].toJSON().components[0].options.find(o => o.value === 'sugarcane');
  assert.equal(unreleased.label, 'Sugarcane · No release yet');
  assert.deepEqual(unreleased.emoji, { id: '1571137624821731409', name: 'sugarcane' });

  stmts.insertRelease.run(
    'Sugarcane-build-12',
    'sugarcane',
    '12',
    'Sugarcane Build #12',
    '',
    'https://github.com/castledking/Sugarcane/releases/tag/build-12',
    'https://castled.codes/sugarcane/downloads',
    '2026-11-27T12:00:00Z',
  );

  const globalMsg = buildGlobalMessage(stmts.latestPerProject.all());
  const option = globalMsg.components[0].toJSON().components[0].options.find(o => o.value === 'sugarcane');
  assert.equal(option.label, 'Sugarcane · Build 12');
  assert.match(globalMsg.embeds[0].toJSON().description, /\*\*Latest release:\*\* <:sugarcane:1571137624821731409> Sugarcane Build 12/);

  const click = selection(['sugarcane']);
  assert.equal(await handleInteraction(click.interaction), true);
  assert.match(click.reply().content, /Sugarcane · Build 12/);
  assert.equal(click.reply().components[0].toJSON().components[0].url, 'https://castled.codes/sugarcane/downloads');

  const dm = version => buildReleaseDmMessage({
    project_id: 'sugarcane',
    version,
    release_url: `https://github.com/castledking/Sugarcane/releases/tag/build-${version}`,
    published_at: '2026-11-27T12:00:00Z',
  }).embeds[0].toJSON().description;
  assert.equal(
    dm('12'),
    'New project: **Sugarcane** has released! [Build 12](https://github.com/castledking/Sugarcane/releases/tag/build-12)',
  );
  assert.equal(
    dm('13'),
    '**Sugarcane** has updated to [Build 13](https://github.com/castledking/Sugarcane/releases/tag/build-13)',
  );
});

test('the first release of a project is announced as a new project, later ones as updates', () => {
  const tag = version => `https://github.com/castledking/SugarTab/releases/tag/v${version}`;
  const record = version => stmts.insertRelease.run(
    `SugarTab-v${version}`, 'sugartab', version, `SugarTab ${version}`, '', tag(version), tag(version), '2026-12-26T00:00:00Z');
  const dm = version => buildReleaseDmMessage({
    project_id: 'sugartab', version, release_url: tag(version), published_at: '2026-12-26T00:00:00Z',
  }).embeds[0].toJSON().description;

  record('1.0.0');
  assert.equal(dm('1.0.0'), `New project: **SugarTab** has released! [v1.0.0](${tag('1.0.0')})`);
  record('1.0.1');
  assert.equal(dm('1.0.1'), `**SugarTab** has updated to [v1.0.1](${tag('1.0.1')})`);
  // A message about the first release that is still waiting keeps its text.
  assert.equal(dm('1.0.0'), `New project: **SugarTab** has released! [v1.0.0](${tag('1.0.0')})`);
});
