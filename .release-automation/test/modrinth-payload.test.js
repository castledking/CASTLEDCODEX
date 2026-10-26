import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveProjectReleaseMetadata } from '../src/modrinth-release.js';
import { releaseToModrinth } from '../src/modrinth.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
// Verified against /v3/tag/loader: plugin loaders expose game_versions; Fabric also exposes environment.
const pluginLoaders = new Set(['spigot', 'paper', 'purpur', 'folia', 'bukkit']);

function multipartMetadata(options) {
  const text = Buffer.from(options.body).toString('utf8');
  return JSON.parse(text.match(/name="data"\r\nContent-Type: application\/json\r\n\r\n(.*?)\r\n/s)[1]);
}

for (const [label, repoName, project] of [
  ['Stall plugin', 'Stall', config.Stall.modrinth[0]],
  ['Stall Fabric', 'Stall', config.Stall.modrinth[1]],
  ['GP3D universal', 'GriefPrevention3D', config.GriefPrevention3D.modrinth_releases[0]],
]) {
  test(`${label} sends only loader-supported environment metadata`, async t => {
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
      if (Object.hasOwn(submitted, 'environment') && submitted.loaders.every(loader => pluginLoaders.has(loader))) {
        return new Response(JSON.stringify({ description: "Error with multipart data: Loader field 'environment' does not exist for any loaders supplied" }), { status: 400 });
      }
      return new Response(JSON.stringify({ id: 'uploaded', version_number: submitted.version_number }), { status: 200 });
    };
    const metadata = resolveProjectReleaseMetadata({ repoName, version: '1.0.1', project, repoConfig: config[repoName] });
    await releaseToModrinth({ token: 'test-token', ...metadata, jarPath: jar });
    if (label === 'Stall plugin') assert.equal(Object.hasOwn(submitted, 'environment'), false);
    else assert.equal(submitted.environment, 'dedicated_server_only');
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
  const request = { token: 'secret', projectId: 'bxDVZ6UT', version: '1.0.1+fabric',
    gameVersions: ['26.3'], loaders: ['fabric'], environment: 'dedicated_server_only', jarPath: jar };
  const existing = { id: 'x9jk42h2', project_id: 'bxDVZ6UT', version_number: '1.0.1+fabric',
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
    assert.equal(url, 'https://api.modrinth.com/v3/project/bxDVZ6UT/version/1.0.1%2Bfabric');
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
