import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { filterJarPaths, resolveProjectReleaseMetadata, resolveSingleReleaseJars, selectPlatformReleases } from '../src/modrinth-release.js';
import { releaseToModrinth } from '../src/modrinth.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
function multipartMetadata(options) {
  const text = Buffer.from(options.body).toString('utf8');
  return JSON.parse(text.match(/name="data"\r\nContent-Type: application\/json\r\n\r\n(.*?)\r\n/s)[1]);
}

for (const [label, repoName, project] of [
  ['Stall plugin', 'Stall', config.Stall.modrinth[0]],
  ['Stall Fabric', 'Stall', config.Stall.modrinth[1]],
  ['GP3D universal', 'GriefPrevention3D', config.GriefPrevention3D.modrinth_releases[0]],
  ['Allium Paper', 'Allium', config.Allium.modrinth_releases[0]],
  ['Allium Fabric', 'Allium', config.Allium.modrinth_releases[1]],
  ['Allium NeoForge', 'Allium', config.Allium.modrinth_releases[2]],
  ['SugarTab companion', 'SugarTab companion', config['SugarTab companion'].modrinth[0]],
  ...config.SugarTab.modrinth.map(project => [project.label, 'SugarTab', project]),
]) {
  test(`${label} sends the configured loaders and environment`, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'modrinth-payload-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const jar = join(dir, 'plugin.jar');
    writeFileSync(jar, 'fixture jar');
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    let submitted;
    globalThis.fetch = async (url, options) => {
      if (options.method !== 'POST') return new Response('not found', { status: 404 });
      assert.equal(url, 'https://api.modrinth.com/v3/version');
      submitted = multipartMetadata(options);
      return new Response(JSON.stringify({ id: 'uploaded', version_number: submitted.version_number }), { status: 200 });
    };
    const metadata = resolveProjectReleaseMetadata({ repoName, version: '1.0.2', project, repoConfig: config[repoName] });
    await releaseToModrinth({ token: 'test-token', ...metadata, jarPath: jar });
    assert.deepEqual(submitted.loaders, metadata.loaders);
    if (repoName === 'SugarTab') {
      assert.equal(submitted.environment, project.environment);
      if (project.loaders[0] === 'fabric') {
        const required = submitted.dependencies.filter(dep => dep.dependency_type === 'required');
        assert.deepEqual(required.map(dep => dep.project_id).sort(), ['P7dR8mSH', 'rIC2XJV4']);
      }
    } else if (label === 'Stall plugin' || label === 'Allium Paper' || label === 'SugarTab companion') {
      assert.equal(Object.hasOwn(submitted, 'environment'), false);
    } else {
      assert.equal(submitted.environment, 'dedicated_server_only');
    }
  });
}

const { createHash } = await import('node:crypto');

function retryFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'modrinth-retry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const jar = join(dir, 'Stall-Fabric-1.0.1.jar');
  writeFileSync(jar, 'same published bytes');
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const request = { token: 'secret', projectId: 'W95YYJyW', version: '1.0.1+fabric',
    gameVersions: ['26.3'], loaders: ['fabric'], environment: 'dedicated_server_only', jarPath: jar };
  const existing = { id: 'x9jk42h2', project_id: 'W95YYJyW', version_number: '1.0.1+fabric',
    game_versions: ['26.3'], loaders: ['fabric'], environment: 'dedicated_server_only',
    version_type: 'release', status: 'listed', files: [{ filename: 'Stall-Fabric-1.0.1.jar', primary: true,
      hashes: { sha512: createHash('sha512').update(readFileSync(jar)).digest('hex') } }] };
  return { request, existing };
}

test('retrying a completed Fabric upload reuses the exact version without another POST', async t => {
  const { request, existing } = retryFixture(t);
  let lookups = 0;
  globalThis.fetch = async (url, options) => {
    assert.notEqual(options.method, 'POST', 'retry attempted to upload an existing version again');
    assert.equal(url, 'https://api.modrinth.com/v3/project/W95YYJyW/version/1.0.1%2Bfabric');
    assert.equal(options.headers.Authorization, 'secret', 'private projects need authenticated lookups');
    lookups++;
    return new Response(JSON.stringify(existing));
  };
  assert.deepEqual(await releaseToModrinth(request), existing);
  assert.equal(lookups, 1);
});

test('an existing version with different bytes is refused without uploading a duplicate', async t => {
  const { request, existing } = retryFixture(t);
  existing.files[0].hashes.sha512 = 'different';
  globalThis.fetch = async (_url, options) => {
    assert.notEqual(options.method, 'POST');
    return new Response(JSON.stringify(existing));
  };
  await assert.rejects(releaseToModrinth(request), /already exists.*different|different.*already exists/);
});

test('a failed version lookup aborts instead of guessing that an upload is needed', async t => {
  const { request } = retryFixture(t);
  globalThis.fetch = async (_url, options) => {
    assert.notEqual(options.method, 'POST');
    return new Response('unavailable', { status: 503 });
  };
  await assert.rejects(releaseToModrinth(request), /503.*lookup|lookup.*503/);
});

test('Allium publishes separate Paper (with addons), Fabric (alpha, no addons), and NeoForge (alpha, no addons) Modrinth releases', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'modrinth-allium-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const names = [
    'Addon-Crops-1.0.2.jar',
    'Addon-Curios-1.0.2.jar',
    'Addon-Menus-1.0.2.jar',
    'Addon-Ores-1.0.2.jar',
    'Addon-PartyLocator-1.0.2.jar',
    'Addon-SpawnerCraft-1.0.2.jar',
    'Allium-Fabric-1.0.2.jar',
    'Allium-NeoForge-1.0.2.jar',
    'Allium-Paper-1.0.2.jar',
  ];
  const paths = names.map(name => {
    const file = join(dir, name);
    writeFileSync(file, `bytes:${name}`);
    return file;
  });

  const [paperCfg, fabricCfg, neoforgeCfg] = config.Allium.modrinth_releases;
  const paperMeta = resolveProjectReleaseMetadata({ repoName: 'Allium', version: '1.0.2', project: paperCfg, repoConfig: config.Allium });
  const fabricMeta = resolveProjectReleaseMetadata({ repoName: 'Allium', version: '1.0.2', project: fabricCfg, repoConfig: config.Allium });
  const neoforgeMeta = resolveProjectReleaseMetadata({ repoName: 'Allium', version: '1.0.2', project: neoforgeCfg, repoConfig: config.Allium });

  assert.equal(paperMeta.version, '1.0.2+mc1.12.2-26.4-paper');
  assert.equal(paperMeta.versionType, 'release');
  assert.deepEqual(paperMeta.loaders, ['paper', 'bukkit', 'purpur', 'spigot', 'folia']);
  assert.equal(paperMeta.gameVersions[0], '1.12.2');
  assert.equal(paperMeta.gameVersions.at(-1), '26.4');

  assert.equal(fabricMeta.version, '1.0.2+mc1.14-26.4.1-fabric');
  assert.equal(fabricMeta.versionType, 'alpha');
  assert.deepEqual(fabricMeta.loaders, ['fabric']);
  assert.equal(fabricMeta.gameVersions[0], '1.14');
  assert.deepEqual(fabricMeta.gameVersions.slice(-2), ['26.4', '26.4.1']);
  assert.equal(fabricCfg.supplementary_asset_pattern, undefined);

  assert.equal(neoforgeMeta.version, '1.0.2+mc1.20.2-26.4-neoforge');
  assert.equal(neoforgeMeta.versionType, 'alpha');
  assert.deepEqual(neoforgeMeta.loaders, ['neoforge']);
  assert.equal(neoforgeMeta.gameVersions[0], '1.20.2');
  assert.equal(neoforgeMeta.gameVersions.at(-1), '26.4');
  assert.equal(neoforgeCfg.supplementary_asset_pattern, undefined);

  const paperPrimary = filterJarPaths(paths, paperCfg.asset_pattern, '1.0.2');
  const paperJars = resolveSingleReleaseJars({
    primaryJarPath: paperPrimary[0],
    envJarPaths: paths,
    supplementaryPattern: paperCfg.supplementary_asset_pattern,
    version: '1.0.2',
  });
  assert.deepEqual(paperJars.map(p => p.split('/').pop()), [
    'Allium-Paper-1.0.2.jar',
    'Addon-Crops-1.0.2.jar',
    'Addon-Curios-1.0.2.jar',
    'Addon-Menus-1.0.2.jar',
    'Addon-Ores-1.0.2.jar',
    'Addon-PartyLocator-1.0.2.jar',
    'Addon-SpawnerCraft-1.0.2.jar',
  ]);

  const fabricJars = filterJarPaths(paths, fabricCfg.asset_pattern, '1.0.2');
  assert.deepEqual(fabricJars.map(p => p.split('/').pop()), ['Allium-Fabric-1.0.2.jar']);

  const neoforgeJars = filterJarPaths(paths, neoforgeCfg.asset_pattern, '1.0.2');
  assert.deepEqual(neoforgeJars.map(p => p.split('/').pop()), ['Allium-NeoForge-1.0.2.jar']);

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let submittedMeta;
  let submittedParts;
  globalThis.fetch = async (url, options) => {
    if (options.method !== 'POST') return new Response('not found', { status: 404 });
    assert.equal(url, 'https://api.modrinth.com/v3/version');
    submittedMeta = multipartMetadata(options);
    const bodyText = Buffer.from(options.body).toString('utf8');
    submittedParts = [...bodyText.matchAll(/name="(file\d+)"; filename="([^"]+)"/g)]
      .map(m => ({ part: m[1], filename: m[2] }));
    return new Response(JSON.stringify({ id: 'allium-v102', version_number: submittedMeta.version_number }), { status: 200 });
  };

  await releaseToModrinth({
    token: 'test-token',
    ...paperMeta,
    changelogMd: 'Release 1.0.2',
    jarPaths: paperJars,
  });

  assert.equal(submittedMeta.primary_file, 'file0');
  assert.deepEqual(submittedMeta.loaders, ['paper', 'bukkit', 'purpur', 'spigot', 'folia']);
  assert.deepEqual(submittedMeta.file_parts, ['file0', 'file1', 'file2', 'file3', 'file4', 'file5', 'file6']);
  assert.deepEqual(submittedParts, [
    { part: 'file0', filename: 'Allium-Paper-1.0.2.jar' },
    { part: 'file1', filename: 'Addon-Crops-1.0.2.jar' },
    { part: 'file2', filename: 'Addon-Curios-1.0.2.jar' },
    { part: 'file3', filename: 'Addon-Menus-1.0.2.jar' },
    { part: 'file4', filename: 'Addon-Ores-1.0.2.jar' },
    { part: 'file5', filename: 'Addon-PartyLocator-1.0.2.jar' },
    { part: 'file6', filename: 'Addon-SpawnerCraft-1.0.2.jar' },
  ]);

  assert.throws(
    () => resolveSingleReleaseJars({
      primaryJarPath: paperPrimary[0],
      envJarPaths: [paperPrimary[0]],
      supplementaryPattern: paperCfg.supplementary_asset_pattern,
      version: '1.0.2',
    }),
    /No supplementary JARs matched "Addon-\*-1\.0\.2\.jar"/,
  );
});

test('split Allium artifacts advertise disjoint Bukkit ranges and leave old releases intact', () => {
  const version = '1.1.0';
  const repo = config.Allium;
  assert.equal(selectPlatformReleases('Allium', version, repo, ['Allium-Paper-1.1.0.jar']),
    repo.modrinth_releases);
  const jars = ['Allium-Paper-1.1.0.jar', 'Allium-Legacy-1.1.0.jar', 'Addon-Importer-1.1.0.jar'];
  const [paper, fabric, neoForge, legacy] = selectPlatformReleases('Allium', version, repo, jars);
  assert.equal(fabric, repo.modrinth_releases[1]);
  assert.equal(neoForge, repo.modrinth_releases[2]);
  assert.equal(paper.game_versions[0], '1.20');
  assert.equal(paper.game_versions.at(-1), '26.4');
  assert.equal(legacy.game_versions[0], '1.12.2');
  assert.equal(legacy.game_versions.at(-1), '1.19.4');
  assert.equal(legacy.loaders.includes('folia'), false);
  assert.equal(legacy.supplementary_asset_pattern, undefined);
  assert.deepEqual(filterJarPaths(jars, legacy.asset_pattern, version), ['Allium-Legacy-1.1.0.jar']);
});

test('Voting is staged and selected only for the Paper Modrinth upload', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/plugin-release.yml', import.meta.url), 'utf8');
  assert.match(workflow, /for addon in creativemanager importer voting/);
  assert.match(workflow, /addon_pairs\+=\("voting:Addon-Voting"\)/);

  const version = '1.0.6';
  const paths = ['Allium-Paper-1.0.6.jar', 'Allium-Legacy-1.0.6.jar', 'Allium-Fabric-1.0.6.jar',
    'Allium-NeoForge-1.0.6.jar', 'Addon-Voting-1.0.6.jar'];
  const platforms = selectPlatformReleases('Allium', version, config.Allium, paths);
  for (const platform of platforms) {
    const [primaryJarPath] = filterJarPaths(paths, platform.asset_pattern, version);
    const jars = resolveSingleReleaseJars({
      primaryJarPath, envJarPaths: paths, supplementaryPattern: platform.supplementary_asset_pattern, version,
    });
    assert.equal(jars.includes('Addon-Voting-1.0.6.jar'), primaryJarPath === 'Allium-Paper-1.0.6.jar', platform.label);
  }
});
