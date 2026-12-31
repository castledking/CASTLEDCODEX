import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { verifyGP3D } from '../src/gp3d-release.js';
import { filterJarPaths, planGameVersions, resolveProjectReleaseMetadata, selectPlatformReleases } from '../src/modrinth-release.js';
import { releaseToModrinth } from '../src/modrinth.js';

const repoName = 'GriefPrevention3D';
const version = '20.0.0';
const repoConfig = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)))[repoName];
const projects = selectPlatformReleases(repoName, version, repoConfig, []);
const numbers = ['bukkit', 'fabric', 'neoforge', 'babric', 'quilt', 'legacy-fabric', 'forge', 'ornithe']
  .map(loader => version + '+' + loader);
const download = 'GriefPrevention3D.jar';
const files = ['Bukkit', 'Fabric', 'NeoForge', 'Babric', 'Quilt', 'LegacyFabric', 'Forge-1.7.10',
  'Ornithe', 'OrnitheGen1-b1.7.3', 'OrnitheGen2-b1.7.3', 'OrnitheGen1-1.7.10', 'OrnitheGen2-1.7.10']
  .map(label => `GriefPrevention3D-${label}-${version}.jar`);

function fixtures(t) {
  const dir = mkdtempSync(join(tmpdir(), 'GP3D release '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'GriefPrevention3D-20.0.0.json');
  const jars = files.map(file => join(dir, file));
  const artifacts = files.map((file, i) => {
    const data = Buffer.from(file);
    writeFileSync(jars[i], data);
    const modrinth = projects[i] ? {
      name: numbers[i], version_number: numbers[i], game_versions: projects[i].game_versions, loaders: projects[i].loaders,
      environment: 'dedicated_server_only', version_type: 'release', filename: download,
    } : null;
    return { name: file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), modrinth };
  });
  const manifest = { version, publish: false, artifacts };
  writeFileSync(path, JSON.stringify(manifest));
  return { path, manifest, jars };
}

function metadata(project) {
  return resolveProjectReleaseMetadata({ repoName, version, repoConfig, project,
    docsDependencies: [{ project_id: 'unrelated', dependency_type: 'required' }] });
}

test('GP3D 20 selects eight distinct dedicated server releases and leaves 19.x intact', t => {
  assert.equal(selectPlatformReleases(repoName, '19.3.9', repoConfig, []), repoConfig.modrinth_releases);
  const { jars } = fixtures(t);
  assert.deepEqual(projects.map(p => p.name), numbers);
  assert.deepEqual(projects.map(p => p.version_number), numbers);
  assert.deepEqual(projects.map(p => p.game_versions.length), [98, 50, 20, 1, 14, 5, 1, 8]);
  for (const [i, project] of projects.entries()) {
    assert.deepEqual(filterJarPaths(jars, project.asset_pattern, version), [jars[i]]);
    const meta = metadata(project);
    assert.equal(meta.name, numbers[i]);
    assert.equal(meta.version, numbers[i]);
    assert.equal(meta.projectId, 'pqVXF7b5');
    assert.equal(meta.environment, 'dedicated_server_only');
    assert.equal(meta.downloadFilename, download);
    assert.equal(meta.versionType, 'release');
    assert.equal(planGameVersions(meta).patchGameVersions, null);
  }
  const [bukkit, fabric, neo, babric, quilt, legacy, forge, ornithe] = projects;
  assert.deepEqual(bukkit.loaders, ['bukkit', 'folia', 'paper', 'purpur', 'spigot']);
  assert.deepEqual(bukkit.game_versions.slice(0, 21), [
    'b1.7.3', 'b1.8.1', '1.0', '1.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.3.2',
    '1.4.2', '1.4.5', '1.4.6', '1.4.7', '1.5.1', '1.5.2', '1.6.2', '1.6.4', '1.7.2', '1.7.5', '1.7.9', '1.7.10',
  ]);
  assert.equal(projects.filter(p => p.loaders.includes('bukkit')).length, 1);
  assert.equal(bukkit.game_versions.at(-1), '26.4.1');
  assert.equal(fabric.game_versions[0], '1.14');
  assert.equal(fabric.game_versions.at(-1), '26.4.1');
  assert.deepEqual(neo.game_versions.slice(-3), ['26.1.2', '26.2', '26.3']);
  assert.equal(quilt.game_versions[0], '1.14.4');
  assert.equal(quilt.game_versions.at(-1), '26.4.1');
  assert.deepEqual(babric.game_versions, ['b1.7.3']);
  assert.deepEqual(legacy.game_versions, ['1.7.6', '1.7.7', '1.7.8', '1.7.9', '1.7.10']);
  assert.deepEqual(forge.game_versions, ['1.7.10']);
  assert.deepEqual(ornithe.game_versions, ['b1.7', 'b1.7.2', 'b1.7.3', ...legacy.game_versions]);
  assert.deepEqual(projects.slice(1).map(p => p.loaders),
    [['fabric'], ['neoforge'], ['babric'], ['quilt'], ['legacy-fabric'], ['forge'], ['ornithe']]);
  assert.deepEqual(bukkit.dependencies.map(d => d.project_id), ['ayRaM8J7', 'lKEzGugV', 'ijC5dDkD']);
  assert.deepEqual(fabric.dependencies, [
    { project_id: 'P7dR8mSH', dependency_type: 'required' },
    { project_id: 'H4o5bO7g', dependency_type: 'optional' },
  ]);
  for (const project of projects.slice(2)) assert.deepEqual(metadata(project).dependencies, []);
});

test('GP3D verifies both stores before a partial publish or retry', t => {
  const { manifest, path, jars } = fixtures(t);
  verifyGP3D(path, version, projects, [...jars].reverse());
  for (const change of [
    m => m.artifacts.pop(),
    m => m.artifacts[1] = m.artifacts[0],
    m => m.publish = true,
    m => m.version = '19.3.9',
    m => m.artifacts[2].modrinth.game_versions.push('26.4'),
    m => m.artifacts[5].modrinth.loaders = ['fabric'],
    m => m.artifacts[3].modrinth.name = '20.0.0+fabric',
    m => m.artifacts[6].modrinth.environment = 'client_only',
    m => m.artifacts[7].modrinth.version_type = 'beta',
    m => m.artifacts[7].modrinth.loaders = ['ornithe', 'fabric'],
    m => m.artifacts[8].modrinth = m.artifacts[7].modrinth,
    m => m.artifacts[0].modrinth.filename = files[0],
  ]) {
    const bad = structuredClone(manifest);
    change(bad);
    writeFileSync(path, JSON.stringify(bad));
    assert.throws(() => verifyGP3D(path, version, projects, jars), /manifest|metadata/);
  }
  writeFileSync(path, JSON.stringify(manifest));
  assert.throws(() => verifyGP3D(path, version, projects, jars.slice(1)), /JAR_PATHS/);
  assert.throws(() => verifyGP3D(path, version, projects, [...jars, jars[0]]), /JAR_PATHS/);
  writeFileSync(jars.at(-1), Buffer.alloc(manifest.artifacts.at(-1).bytes));
  assert.throws(() => verifyGP3D(path, version, projects, jars), /digest/);
  const oversized = Buffer.alloc(5_000_001);
  writeFileSync(jars[5], oversized);
  manifest.artifacts[5].bytes = oversized.length;
  manifest.artifacts[5].sha256 = createHash('sha256').update(oversized).digest('hex');
  writeFileSync(path, JSON.stringify(manifest));
  assert.throws(() => verifyGP3D(path, version, projects, jars), /size/);
});

test('GP3D rejects each missing Minecraft tag in every listing, including gaps inside a range', t => {
  const { manifest, path, jars } = fixtures(t);
  for (const [i, project] of projects.entries()) {
    for (const [j, game] of project.game_versions.entries()) {
      const bad = structuredClone(manifest);
      bad.artifacts[i].modrinth.game_versions.splice(j, 1);
      writeFileSync(path, JSON.stringify(bad));
      assert.throws(() => verifyGP3D(path, version, projects, jars), /incorrect GP3D metadata/,
        project.name + ' accepted a manifest missing ' + game);
    }
  }
});

test('GP3D dry run resolves exact JARs offline with no token', t => {
  const { path, jars } = fixtures(t);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/modrinth-release.js', import.meta.url))], {
    encoding: 'utf8',
    env: { REPO_NAME: repoName, VERSION: version, JAR_PATHS: [...jars].reverse().join(','), GP3D_RELEASE_MANIFEST: path, DRY_RUN: 'true' },
  });
  assert.equal(result.status, 0, result.stderr);
  const output = result.stdout.split('\n').filter(line => line.includes('DRY RUN ')).map(line => JSON.parse(line.split('DRY RUN ')[1]));
  assert.deepEqual(output.map(p => p.version), numbers);
  assert.deepEqual(output.map(p => p.jarPaths), jars.slice(0, numbers.length).map(jar => [jar]));
  assert.ok(output.every(p => p.downloadFilename === download));
});

test('each GP3D multipart upload sends just its own bytes as GriefPrevention3D.jar', async t => {
  const { jars } = fixtures(t);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const uploads = [];
  globalThis.fetch = async (url, options) => {
    if (options.method !== 'POST') return new Response(null, { status: 404 });
    assert.equal(url, 'https://api.modrinth.com/v3/version');
    const form = await new Response(options.body, { headers: options.headers }).formData();
    const data = JSON.parse(form.get('data'));
    const project = projects[uploads.length];
    assert.deepEqual([...form.keys()], ['data', 'file0']);
    assert.deepEqual(data.file_parts, ['file0']);
    assert.equal(data.primary_file, 'file0');
    assert.equal(form.get('file0').name, download);
    assert.equal(await form.get('file0').text(), files[uploads.length]);
    assert.equal(data.name, project.name);
    assert.equal(data.version_number, project.version_number);
    assert.equal(data.environment, 'dedicated_server_only');
    assert.equal(data.version_type, 'release');
    assert.deepEqual(data.loaders, project.loaders);
    assert.deepEqual(data.game_versions, project.game_versions);
    assert.deepEqual(data.dependencies, project.dependencies);
    uploads.push(data.name);
    return Response.json({ id: 'test', version_number: data.version_number });
  };
  for (const [index, project] of projects.entries()) {
    await releaseToModrinth({ ...metadata(project), exactListing: true, jarPaths: [jars[index]] });
  }
  assert.deepEqual(uploads, numbers);
});

test('GP3D retries check the public name, digest, side, dependencies and exact tags', async t => {
  const { jars } = fixtures(t);
  const meta = metadata(projects[1]);
  const file = { primary: true, filename: download,
    hashes: { sha512: createHash('sha512').update(readFileSync(jars[1])).digest('hex') } };
  const existing = { id: 'existing', name: meta.name, version_number: meta.version, environment: meta.environment,
    version_type: 'release', status: 'listed', loaders: meta.loaders, game_versions: meta.gameVersions,
    dependencies: [...meta.dependencies].reverse().map(d => ({ ...d, version_id: null, file_name: null })), files: [file] };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const retry = () => releaseToModrinth({ ...meta, exactListing: true, jarPath: jars[1] });
  for (const extra of [{}, { name: 'wrong' }, { environment: 'client_only' }, { dependencies: [] },
    { game_versions: [...meta.gameVersions, '1.7.10'] }, { files: [{ ...file, filename: files[1] }] },
    { files: [{ ...file, hashes: { sha512: 'other' } }] }, { files: [{ ...file, primary: false }] }]) {
    globalThis.fetch = async (url, options) => {
      assert.equal(options.method, undefined);
      assert.ok(url.endsWith('/' + encodeURIComponent(meta.version)));
      return Response.json({ ...existing, ...extra });
    };
    if (Object.keys(extra).length) await assert.rejects(retry(), /different files or release metadata/);
    else assert.equal((await retry()).id, 'existing');
  }
  await assert.rejects(releaseToModrinth({ ...meta, jarPaths: jars }), /exactly one JAR/);
});

test('CurseForge uses the eight verified GP3D downloads, with only exact Bukkit tags on the parent', t => {
  const { path, jars } = fixtures(t);
  const catalog = ['Beta 1.7.3', 'Beta 1.8.1', '1.0.0', '1.5', '1.5.0', '1.5.1', '1.21.5-Snapshot', '26.4.1']
    .map((name, i) => ({ name, id: i + 1, gameVersionTypeID: 1 }));
  catalog.push({ id: 99, name: '1.14', gameVersionTypeID: 628 });
  const mock = `
    let n = 0;
    globalThis.fetch = async (url, opts) => {
      if (url.endsWith('/game/versions')) return Response.json(${JSON.stringify(catalog)});
      if (!url.endsWith('/projects/1552252/upload-file')) throw new Error('unexpected destination');
      const data = Buffer.from(opts.body).toString();
      const metadata = JSON.parse(data.split('\\r\\n\\r\\n')[1].split('\\r\\n')[0]);
      console.log('UPLOAD ' + JSON.stringify({ metadata, name: /filename="([^"]+)"/.exec(data)[1] }));
      return Response.json({id: 40 + ++n});
    };`;
  function execute(extra) {
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
      fileURLToPath(new URL('../src/curseforge-release.js', import.meta.url))], {
      encoding: 'utf8', env: { REPO_NAME: repoName, VERSION: version, GP3D_RELEASE_MANIFEST: path,
        CURSEFORGE_API_TOKEN: 'fixture', JAR_PATHS: [...jars].reverse().join(','), ...extra },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.split('\n').filter(line => line.startsWith('UPLOAD ')).map(line => JSON.parse(line.slice(7)));
  }
  const sent = execute();
  assert.deepEqual(execute({ GP3D_CURSEFORGE_BUKKIT_ONLY: 'true' }), [sent[0]]);
  assert.deepEqual(sent.map(p => p.metadata.displayName), numbers);
  assert.deepEqual(sent.map(p => p.name), files.slice(0, 8));
  assert.deepEqual(sent[0].metadata.gameVersions, [1, 2, 3, 6, 8]);
  assert.equal(sent[0].metadata.parentFileID, undefined);
  for (const { metadata } of sent.slice(1)) {
    assert.equal(metadata.parentFileID, 41);
    assert.equal(metadata.gameVersions, undefined);
    assert.equal(metadata.releaseType, 'release');
  }
  assert.deepEqual(execute({ DRY_RUN: 'true' }), []);
  const retry = execute({ GP3D_CURSEFORGE_PARENT_ID: '154', CURSEFORGE_SKIP_ASSETS: files[1] });
  assert.deepEqual(retry.map(p => p.name), files.slice(2, 8));
  assert.ok(retry.every(p => p.metadata.parentFileID === 154));
});

test('Hangar links the verified GP3D Bukkit file and keeps normal JAR uploads for other projects', t => {
  const { jars } = fixtures(t);
  const jar = readFileSync(jars[0]);
  const url = 'https://cdn.modrinth.com/data/pqVXF7b5/versions/test/GriefPrevention3D.jar';
  const listing = {
    project_id: 'pqVXF7b5', version_number: numbers[0], status: 'listed', version_type: 'release',
    loaders: ['paper', 'bukkit'], files: [{
      primary: true, filename: download, url, hashes: { sha512: createHash('sha512').update(jar).digest('hex') },
    }],
  };
  const mock = `
    globalThis.fetch = async (url, opts) => {
      const u = new URL(url);
      if (u.hostname === 'api.modrinth.com') {
        if (u.pathname !== '/v3/project/pqVXF7b5/version/20.0.0%2Bbukkit' || opts.headers.Authorization) {
          throw new Error('Expected public lookup of the exact Bukkit version');
        }
        return Response.json(JSON.parse(process.env.LISTING));
      }
      if (u.pathname.endsWith('/authenticate')) return Response.json({token: 'session'});
      if (u.pathname.endsWith('/platforms/PAPER/versions')) return Response.json([{version: '1.21.1'}]);
      if (u.pathname.endsWith('/upload')) {
        const form = await new Response(opts.body, {headers: opts.headers}).formData();
        const data = JSON.parse(form.get('versionUpload'));
        const bytes = form.has('files') ? await form.get('files').text() : null;
        console.log('UPLOAD ' + JSON.stringify({data, parts: [...form.keys()], bytes}));
        return Response.json({version: data.version});
      }
      if (u.pathname.includes('/internal/projects/')) return Response.json({settings: {tags:['SUPPORTS_FOLIA']}});
      throw new Error('Unexpected request');
    };`;
  const run = (remote, repo = repoName) => spawnSync(process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
      fileURLToPath(new URL('../src/hangar-release.js', import.meta.url))], {
      encoding: 'utf8', timeout: 5000, env: { REPO_NAME: repo, VERSION: version, HANGAR_API_KEY: 'fixture',
        JAR_PATH: jars[0], LISTING: JSON.stringify(remote) },
    });
  function submission(repo) {
    const res = run(listing, repo);
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout.split('\n').find(line => line.startsWith('UPLOAD ')).slice(7));
  }
  const posted = submission(repoName);
  assert.deepEqual(posted.parts, ['versionUpload']);
  assert.deepEqual(posted.data.files, [{ platforms: ['PAPER'], externalUrl: url }]);
  assert.deepEqual(posted.data.platformDependencies, { PAPER: ['1.21.1'] });
  assert.equal(posted.data.version, version);
  const regular = submission('Stall');
  assert.equal(regular.data.files[0].externalUrl, null);
  assert.equal(regular.bytes, jar.toString());
  for (const change of [{ version_number: numbers[1] }, { status: 'draft' }, { files: [] },
    { files: [{ ...listing.files[0], hashes: { sha512: 'wrong' } }] }]) {
    const rejected = run({ ...listing, ...change });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /Modrinth/);
    assert.doesNotMatch(rejected.stdout, /UPLOAD /);
  }
});
