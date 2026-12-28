import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { planFileUploads } from '../src/curseforge-release.js';
import { filterJarPaths, planGameVersions, readChangelogBody, resolveProjectReleaseMetadata } from '../src/modrinth-release.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const config = JSON.parse(read('../src/spigot-resource-ids.json')).SugarTab;
const workflow = read('../../.github/workflows/plugin-release.yml');

const loaders = ['neoforge', 'fabric', 'babric', 'forge', 'legacy-fabric', 'quilt', 'ornithe'];
// What the workflow stages in release-assets.
const jars = loaders.map(loader => `/runner/release-assets/sugartab-1.0.0+${loader}.jar`);
// CurseForge has tags for these Betas only.
const curseforgeBetas = ['Beta 1.6.6', 'Beta 1.7', 'Beta 1.7.3', 'Beta 1.8.1'];
const catalog = [...new Set(config.curseforge.files.flatMap(file => [...file.game_versions, ...file.loaders])), 'Client']
  .flatMap((name, id) => [{ id: 1000 + id, name, gameVersionTypeID: 1 }, { id, name, gameVersionTypeID: 77784 }]);

test('SugarTab publishes one Modrinth version per loader, each with its own jar', () => {
  assert.deepEqual(config.modrinth.map(entry => entry.loaders), loaders.map(loader => [loader]));
  config.modrinth.forEach((project, index) => {
    const metadata = resolveProjectReleaseMetadata({ repoName: 'SugarTab', version: '1.0.0', project, repoConfig: config, docsDependencies: null });
    assert.equal(metadata.projectId, 'PNXpecx6');
    assert.equal(metadata.version, `1.0.0+${loaders[index]}`);
    assert.equal(metadata.name, `SugarTab 1.0.0+${loaders[index]}`);
    const optionalServer = ['ornithe', 'quilt', 'babric'].includes(loaders[index]);
    assert.equal(metadata.environment, optionalServer ? 'client_only_server_optional' : 'client_only');
    // The new clients only have something to complete on servers that these mods let them join.
    assert.deepEqual(metadata.dependencies.filter(dependency => dependency.dependency_type === 'required').map(dependency => dependency.project_id),
      { neoforge: ['PMtL44Ny'], fabric: ['rIC2XJV4', 'P7dR8mSH'] }[loaders[index]] ?? []);
    assert.deepEqual(filterJarPaths(jars, project.asset_pattern, '1.0.0'), [jars[index]]);
    // Modrinth takes the full range at upload for these loaders, nothing has to be added later.
    assert.equal(planGameVersions(metadata).patchGameVersions, null);
  });
});

test('SugarTab lists each Minecraft version once and in order', () => {
  const [neoforge, fabric, babric, forge, legacyFabric, quilt, ornithe] = config.modrinth.map(entry => entry.game_versions);
  assert.deepEqual([neoforge, fabric, babric, forge, legacyFabric, quilt, ornithe].map(list => list.length), [4, 28, 1, 29, 34, 45, 78]);
  assert.equal(new Set(fabric).size, 28);
  assert.deepEqual([fabric[0], fabric.at(-1)], ['1.19.3', '26.4.1']);
  assert.deepEqual(neoforge, fabric.filter(version => neoforge.includes(version)));
  // ViaNeoForgePlus has no release for it.
  assert.ok(!neoforge.includes('26.4'));
  assert.deepEqual(babric, ['b1.7.3']);
  assert.equal(ornithe[0], 'b1.0');
  for (const list of [babric, forge, legacyFabric, quilt]) {
    assert.deepEqual(list, ornithe.filter(version => list.includes(version)));
  }
  for (const list of [forge, legacyFabric, quilt, ornithe]) assert.equal(list.at(-1), '1.12.2');
  // Its loader does not start there, see SugarTab's docs/compatibility.md.
  assert.ok(!legacyFabric.includes('1.7.9'));
});

test('SugarTab goes to a CurseForge Mods project with the versions and loaders it has', () => {
  assert.equal(config.curseforge.project_id, 1907543);
  const uploads = planFileUploads(config.curseforge, catalog, jars, '1.0.0');
  assert.deepEqual(uploads.map(upload => upload.jarPath), jars);
  assert.deepEqual(config.curseforge.files.map(file => file.loaders[0]), ['NeoForge', 'Fabric', 'Fabric', 'Forge', 'Fabric', 'Quilt', 'Fabric']);
  config.curseforge.files.forEach((file, index) => {
    assert.deepEqual(file.game_versions, config.modrinth[index].game_versions
      .map(version => version.replace(/^b/, 'Beta '))
      .filter(version => !version.startsWith('Beta ') || curseforgeBetas.includes(version)));
    assert.ok(uploads[index].resolved.ids.every(id => id < 1000), 'uses an ID of the Bukkit namespace');
    assert.equal(uploads[index].resolved.ids.length, file.game_versions.length + 2);
  });
});

test('SugarTab CurseForge files are told apart by loader', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'sugartab-release-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = jars.map(jar => join(directory, jar.split('/').pop()));
  for (const file of files) writeFileSync(file, 'fixture');

  // Run the actual CLI. Only the version list may be asked for in a dry run.
  const mockFetch = `globalThis.fetch = async (url) => {
    if (!url.endsWith('/game/versions')) throw new Error('UNEXPECTED_NETWORK_REQUEST');
    return new Response(${JSON.stringify(JSON.stringify(catalog))});
  };`;
  const result = spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(mockFetch)}`,
    new URL('../src/curseforge-release.js', import.meta.url).pathname,
  ], {
    encoding: 'utf8',
    env: { ...process.env, CURSEFORGE_API_TOKEN: 'test-token', REPO_NAME: 'SugarTab', VERSION: '1.0.0', JAR_PATHS: files.join(','), DRY_RUN: 'true' },
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual([...result.stdout.matchAll(/"displayName": "([^"]+)"/g)].map(match => match[1]),
    loaders.map(loader => `SugarTab 1.0.0+${loader}`));
});

test('the workflow builds SugarTab and skips the pages it does not have', () => {
  assert.match(workflow, /^          - SugarTab$/m);
  assert.match(workflow, /docs_name=SugarTab/);
  assert.match(workflow, /SugarTab\.java declares v/);
  assert.doesNotMatch(workflow, /-PposeidonApi=/);
  assert.match(workflow, /--no-daemon :core:test :beta-server:build/);
  assert.match(workflow, /differ from its build\/release\.json/);
  assert.equal(config.spigot, null);
  assert.equal(config.hangar, undefined);
  for (const step of ['Build SpigotMC automation image', 'Publish to SpigotMC', 'Upload SpigotMC debug artifacts', 'Publish to Hangar']) {
    assert.match(workflow, new RegExp(`- name: ${step}\\n[^\\n]*matrix\\.repository != 'SugarTab'`));
  }
  assert.match(workflow, /- name: Publish to CurseForge\n[^\n]*matrix\.repository == 'SugarTab'/);
});

test('SugarTab is known to the Discord release bot', () => {
  // The workflow sends the lowercased repository name as the project ID.
  const project = JSON.parse(read('../../discord-bot/projects.json')).projects.sugartab;
  assert.equal(project.github_repo, 'SugarTab');
  assert.equal(project.download_links[0].url, 'https://modrinth.com/mod/sugartab');
});

test('SugarTab release notes start with a title that Modrinth leaves out', () => {
  assert.equal(read('../../docs/SugarTab/v1.0.1.md').split('\n')[0], 'SugarTab 1.0.1');
  assert.equal(read('../../docs/SugarTab/v1.0.0.md').split('\n')[0], 'SugarTab 1.0.0');
  assert.match(readChangelogBody(new URL('../../docs/SugarTab', import.meta.url).pathname, '1.0.0'), /^The first release\./);
});

test('the companion plugin is released on its own, to the same Modrinth page', () => {
  const companion = JSON.parse(read('../src/spigot-resource-ids.json'))['SugarTab companion'];
  const metadata = resolveProjectReleaseMetadata({ repoName: 'SugarTab companion', version: '1.2.0', project: companion.modrinth[0], repoConfig: companion, docsDependencies: null });
  assert.equal(companion.modrinth.length, 1);
  assert.equal(metadata.projectId, 'PNXpecx6');
  assert.equal(metadata.version, '1.2.0+bukkit');
  assert.match(metadata.name, /server plugin for Beta 1\.7\.3 to 26\.4\.1/);
  assert.deepEqual(metadata.loaders, ['bukkit', 'spigot', 'paper']);
  assert.equal(metadata.environment, undefined);
  assert.deepEqual(metadata.gameVersions, [
    'b1.7.3', 'b1.8.1', '1.0', '1.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.3.2',
    '1.4.2', '1.4.5', '1.4.6', '1.4.7', '1.5.1', '1.5.2', '1.6.2', '1.6.4',
    '1.7.2', '1.7.5', '1.7.9', '1.7.10', '1.8.8', '1.9.4', '1.10.2', '1.11.2', '1.12.2',
    '1.13', '1.13.1', '1.13.2', '1.14', '1.14.1', '1.14.2', '1.14.3', '1.14.4', '1.15', '1.15.1', '1.15.2',
    '1.16', '1.16.1', '1.16.2', '1.16.3', '1.16.4', '1.16.5', '1.17', '1.17.1', '1.18', '1.18.1', '1.18.2',
    '1.19', '1.19.1', '1.19.2', ...config.modrinth.find(entry => entry.loaders.includes('fabric')).game_versions,
  ]);
  assert.equal(metadata.gameVersions.length, 79);
  assert.equal(planGameVersions(metadata).patchGameVersions, null);
  assert.deepEqual(filterJarPaths(['/a/sugartab-1.2.0+bukkit.jar'], companion.modrinth[0].asset_pattern, '1.2.0'), ['/a/sugartab-1.2.0+bukkit.jar']);

  assert.match(workflow, /^          - SugarTab companion$/m);
  assert.match(workflow, /repository: "SugarTab", version: \$version, companion: true/);
  const publish = workflow.split('- name: Publish to CurseForge')[1].split('- name:')[0];
  assert.doesNotMatch(publish, /!matrix\.companion/);
  assert.match(publish, /REPO_NAME: .*matrix\.companion && ' companion'/);
  assert.match(workflow, /if \[ "\$COMPANION" = "true" \]; then\n +latest=\(--latest=false\)/);
  assert.equal(read('../../docs/SugarTab/companion-v1.2.0.md').split('\n')[0], 'SugarTab companion 1.2.0');
});

test('the companion is one CurseForge Additional File under SugarTab 1.0.1 Ornithe', t => {
  const { curseforge } = JSON.parse(read('../src/spigot-resource-ids.json'))['SugarTab companion'];
  assert.equal(curseforge.project_id, config.curseforge.project_id);
  const directory = mkdtempSync(join(tmpdir(), 'sugartab-companion-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const jar = join(directory, 'sugartab-1.2.0+bukkit.jar');
  writeFileSync(jar, 'test-bukkit-jar');
  const [plan] = planFileUploads(curseforge, [], [jar, ...jars], '1.2.0');
  assert.equal(plan.jarPath, jar);
  assert.equal(plan.parentFileID, 10646841);
  assert.throws(() => planFileUploads(curseforge, [], jars, '1.2.0'), /expected one JAR/);
  assert.throws(() => planFileUploads({ ...curseforge, environments: ['Client'] }, [], [jar], '1.2.0'), /no version/);
  assert.deepEqual(planFileUploads(curseforge, [], [jar], '1.2.0', ['sugartab-1.2.0+bukkit.jar']), []);

  // Inspect the actual upload bytes. Additional Files have no game versions or loader/environment selectors.
  const capture = `globalThis.fetch = async (url, options) => {
    if (url !== 'https://minecraft.curseforge.com/api/projects/1907543/upload-file' || options.method !== 'POST') throw Error(url);
    const data = Buffer.from(options.body).toString();
    console.log('BODY ' + JSON.stringify(data));
    return Response.json({ id: 7 });
  };`;
  const result = spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(capture)}`,
    new URL('../src/curseforge-release.js', import.meta.url).pathname,
  ], {
    encoding: 'utf8',
    env: { CURSEFORGE_API_TOKEN: 'test', REPO_NAME: 'SugarTab companion', VERSION: '1.2.0', JAR_PATHS: jar },
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const calls = result.stdout.split('\n').filter(line => line.startsWith('BODY '));
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0].substring(5));
  assert.match(body, /filename="sugartab-1\.2\.0\+bukkit\.jar"/);
  assert.match(body, /test-bukkit-jar/);
  const metadata = JSON.parse(body.split('\r\n\r\n')[1].split('\r\n')[0]);
  assert.equal(metadata.parentFileID, 10646841);
  assert.equal(metadata.releaseType, 'release');
  assert.match(metadata.displayName, /1\.2\.0\+bukkit/);
  assert.equal(metadata.gameVersions, undefined);
  assert.equal(metadata.gameVersionSelections, undefined);
});
