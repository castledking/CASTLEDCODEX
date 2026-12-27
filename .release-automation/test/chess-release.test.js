import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readChangelogBody } from '../src/modrinth-release.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
const dependencies = JSON.parse(readFileSync(new URL('../../docs/dependencies.json', import.meta.url)));
const discordProjects = JSON.parse(
  readFileSync(new URL('../../discord-bot/projects.json', import.meta.url)),
);
const workflow = readFileSync(
  new URL('../../.github/workflows/plugin-release.yml', import.meta.url),
  'utf8',
);
const discordServer = readFileSync(
  new URL('../../discord-bot/src/server.js', import.meta.url),
  'utf8',
);
const discordReleaseMessage = readFileSync(
  new URL('../../discord-bot/src/release-message.js', import.meta.url),
  'utf8',
);
const discordDmWorker = readFileSync(
  new URL('../../discord-bot/src/dm-worker.js', import.meta.url),
  'utf8',
);
const discordSubsCommand = readFileSync(
  new URL('../../discord-bot/src/subs-command.js', import.meta.url),
  'utf8',
);

test('Chess has the requested marketplace metadata', () => {
  const chess = config.Chess;

  // The listing was re-created after SpigotMC removed the Paper-only original.
  assert.equal(chess.spigot, 138051);
  assert.equal(chess.modrinth, 'sAaLzYDy');
  assert.equal(chess.modrinth_project_id, 'sAaLzYDy');
  assert.deepEqual(chess.hangar, { project_id: 'Chess', channel: 'Release' });
  // spigot joined the list in v1.0.4, when the inventory board removed the Paper requirement.
  assert.deepEqual(chess.loaders, ['spigot', 'folia', 'paper', 'purpur']);
  assert.deepEqual(chess.game_versions, [
    '1.21.6', '1.21.7', '1.21.8', '1.21.9', '1.21.10', '1.21.11',
    '26.1', '26.1.1', '26.1.2', '26.2', '26.3',
  ]);
  assert.equal(chess.curseforge, undefined);
});

test('Chess records ResourcePackManager as an optional Modrinth dependency', () => {
  const expected = [{ project_id: 'jmQaa0X3', dependency_type: 'optional' }];

  assert.deepEqual(config.Chess.dependencies, expected);
  assert.deepEqual(dependencies.Chess, expected);
});

test('Chess release notes strip the summary line from the published body', () => {
  const notesDir = new URL('../../docs/Chess/', import.meta.url).pathname;
  const fullNotes = readFileSync(new URL('../../docs/Chess/v1.0.1.md', import.meta.url), 'utf8');
  const [summary, ...bodyLines] = fullNotes.replace(/\r\n/g, '\n').split('\n');

  assert.match(summary, /^v1\.0\.1:/);
  assert.equal(readChangelogBody(notesDir, '1.0.1'), bodyLines.join('\n').trim());
  assert.doesNotMatch(readChangelogBody(notesDir, '1.0.1'), /^v1\.0\.1:/);
});

test('manual release workflow builds and validates Chess from its in-tree engine', () => {
  assert.match(workflow, /^          - Chess$/m);
  assert.match(workflow, /^            Chess\)$/m);
  assert.match(workflow, /docs_name=Chess/);
  // The engine was vendored into the Chess repo, so the release must not check out or
  // install PocketChess any more; a reintroduced step would silently pin a stale engine.
  assert.doesNotMatch(workflow, /PocketChess/);
  assert.doesNotMatch(workflow, /pocket-chess/);
  assert.match(workflow, /gradle-version: "9\.5\.1"/);
  assert.match(workflow, /^            Chess\)\n[\s\S]*gradle clean build --no-daemon/m);
  assert.match(workflow, /build\/libs\/Chess\.jar/);
  assert.match(workflow, /is missing its bundled resourcepack\.zip/);
  assert.match(workflow, /Missing \$\{REPO_NAME\} release notes/);
});

test('Chess reaches GitHub, Modrinth, SpigotMC, and Hangar but not CurseForge', () => {
  assert.match(
    workflow,
    /Publish to Modrinth[\s\S]*matrix\.repository != 'Axion'/,
  );
  assert.match(
    workflow,
    /Publish to SpigotMC[\s\S]*matrix\.repository != 'CrowBar'/,
  );
  assert.match(
    workflow,
    /Publish to Hangar[\s\S]*matrix\.repository != 'CrowBar'/,
  );
  assert.match(
    workflow,
    /Publish to CurseForge[\s\S]*matrix\.repository == 'GriefPrevention3D'/,
  );
  assert.doesNotMatch(workflow, /Publish to CurseForge[^\n]*Chess/);
  assert.match(workflow, /Create or update public GitHub release/);
});

test('Chess Discord notifications use canonical Modrinth links', () => {
  const chess = discordProjects.projects.chess;

  assert.equal(chess.notes_url, 'https://modrinth.com/plugin/chess-plugin/version/{version}');
  assert.equal(
    chess.download_links.find(link => link.label === 'Modrinth')?.url,
    'https://modrinth.com/plugin/chess-plugin',
  );
  assert.match(workflow, /release_url="https:\/\/modrinth\.com\/plugin\/chess-plugin\/version\/\$\{VERSION\}"/);
  assert.match(workflow, /download_url="https:\/\/modrinth\.com\/plugin\/chess-plugin"/);
  assert.match(workflow, /downloadUrl:\$download/);
  assert.match(
    discordServer,
    /await syncRoleSubscribers\(client, p\.projectId\);/,
  );
  // An inaugural release is broadcast to everyone who follows a project: the first one recorded,
  // or the one the project pins with global_send_version. Everything else still goes to the
  // project's own subscribers. Both branches must exist or the broadcast is either missing or permanent.
  const queue = readFileSync(new URL('../../discord-bot/src/release-queue.js', import.meta.url), 'utf8');
  assert.match(discordServer, /enqueueRelease\(p, projectCfg\?\.global_send_version\)/);
  assert.match(queue, /globalSendVersion === version/);
  assert.match(queue, /if \(broadcast\) \{[\s\S]*enqueueAllSubscribers\.run\(release\.eventId\)/);
  assert.match(queue, /\} else \{[\s\S]*enqueueProjectSubscribers\.run\(release\.eventId, release\.projectId\)/);
  assert.match(discordReleaseMessage, /if \(!message\.pinned\) \{[\s\S]*await message\.pin\(\)/);
  assert.match(discordDmWorker, /release\.project_id === 'chess'[\s\S]*CHESS_DM_COLOR/);
  assert.match(discordDmWorker, /const CHESS_DM_COLOR = 0x241F31/);
  assert.match(discordSubsCommand, /if \(!canUseAdminCommands\(interaction\)\)/);
});
