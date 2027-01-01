import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { publishRelease } from '../src/foundry-release.js';

const workflow = readFileSync(new URL('../../.github/workflows/plugin-release.yml', import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
const cmb = 'Cinchs_Missing_Blocks_Paperized';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const tagUrl = 'https://codeberg.org/api/v1/repos/castledking/Axion/releases/tags/v0.3.0';
const root = 'https://codeberg.org/castledking/Axion/releases/download/v0.3.0/';

function jar(entries) {
  return execFileSync('python3', ['-c', [
    'import io, json, sys, zipfile',
    'data = io.BytesIO()',
    'with zipfile.ZipFile(data, "w") as z:',
    '  for path, text in json.load(sys.stdin).items(): z.writestr(path, text)',
    'sys.stdout.buffer.write(data.getvalue())',
  ].join('\n')], { input: JSON.stringify(entries) });
}

const fabric = 'Axion-Fabric-0.3.0.jar';
const neo = 'Axion-NeoForge-0.3.0.jar';
const paper = 'AxionPaper-v0.3.0.jar';
const jars = {
  [fabric]: jar({ 'fabric.mod.json': JSON.stringify({ id: 'axion', version: '0.3.0', languageAdapters: { axion: 'adapter' } }) }),
  [neo]: jar({
    'META-INF/neoforge.mods.toml': '[[mods]]\nmodId="axion"\nversion="0.3.0"\n',
    'META-INF/axion-adapters.properties': '26.1.2=mc26_1_x\n',
  }),
  [paper]: jar({ 'paper-plugin.yml': 'name: Axion\nversion: 0.3.0\n' }),
  'cmb-1.0.6.jar': jar({ 'paper-plugin.yml': "name: CMB\nversion: '1.0.6'\n" }),
};

function fixture(t, repo = 'Axion') {
  const dir = mkdtempSync(join(tmpdir(), 'foundry test '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const version = repo === cmb ? '1.0.6' : '0.3.0';
  const env = {
    REPO_NAME: repo, VERSION: version, RELEASE_TAG: 'v' + version, DRY_RUN: 'false',
    NOTES_PATH: join(dir, 'body.md'), FOUNDRY_TOKEN: 'mock-' + repo,
  };
  writeFileSync(env.NOTES_PATH, 'Release body\n');
  if (repo === cmb) {
    env.JAR_PATH = join(dir, 'cmb-1.0.6.jar');
    writeFileSync(env.JAR_PATH, jars['cmb-1.0.6.jar']);
  }

  const release = {
    tag_name: 'v0.3.0', draft: false, prerelease: false,
    body: [paper, neo, fabric].map(name => sha(jars[name]) + '  ' + name).join('\n'),
    assets: [paper, neo, fabric].map(name => ({
      name, size: jars[name].length, browser_download_url: root + name,
    })),
  };
  const { project_id: id, slug } = config[repo].foundry;
  const api = 'https://mc-foundry.com/api/v1/plugins/' + id;
  const plugin = { id, slug, current_version: version, status: 'draft' };
  const calls = { public: [], lookups: 0, uploads: [], result: Response.json({ ok: true }, { status: 201 }) };
  async function request(url, options) {
    if (url.startsWith('https://codeberg.org/')) {
      assert.equal(repo === cmb, false);
      assert.equal(new Headers(options.headers).has('Authorization'), false);
      calls.public.push(url);
      if (url === tagUrl) return Response.json(release);
      assert.ok(url.startsWith(root));
      return new Response(jars[url.slice(root.length)]);
    }
    assert.equal(env.DRY_RUN, 'false');
    assert.equal(options.headers.Authorization, 'Bearer mock-' + repo);
    assert.equal(options.redirect, 'error');
    if (url === api) {
      calls.lookups++;
      return Response.json({ plugin });
    }
    assert.equal(url, api + '/versions');
    assert.equal(options.method, 'POST');
    calls.uploads.push(options.body);
    return calls.result;
  }
  return { env, release, calls, plugin, request };
}

for (const [repo, names, labels, loaders, id] of [
  ['Axion', [fabric, neo], ['Fabric', 'NeoForge'], 'fabric,neoforge', 'pl_VdLW0BRvudStl8m4'],
  ['AxionPaper', [paper], ['Paper'], 'paper', 'pl_bSXLq-G46P1UgWju'],
  [cmb, ['cmb-1.0.6.jar'], ['Paper'], 'paper,purpur,folia', 'pl_Yjw0gkedIGsscLDA'],
]) {
  test(repo + ' sends only its own files, labels, game versions and token', async t => {
    const { env, request, calls, plugin } = fixture(t, repo);
    assert.equal(plugin.id, id);
    assert.equal(await publishRelease(env, request), 'uploaded');
    assert.deepEqual(calls.public, repo === cmb ? [] : [tagUrl, ...names.map(name => root + name)]);
    assert.equal(calls.lookups, 1);
    assert.equal(calls.uploads.length, 1);
    const [form] = calls.uploads;
    assert.equal(form.has('force'), false);
    assert.equal(form.get('changelog'), 'Release body');
    assert.equal(form.get('tag'), env.RELEASE_TAG);
    assert.equal(form.get('version'), env.VERSION);
    assert.equal(form.get('channel'), 'stable');
    assert.equal(form.get('draft'), 'false');
    assert.equal(form.get('prerelease'), 'false');
    assert.equal(form.get('loaders'), loaders);
    assert.equal(form.get('mc_versions').split(',').includes('26.4.1'), repo !== cmb);
    assert.equal(form.get('mc_versions').split(',').includes('26.4'), repo === 'AxionPaper');
    assert.deepEqual(form.getAll('label'), labels);
    assert.deepEqual(form.getAll('artifact').map(f => f.name), names);
    for (const file of form.getAll('artifact')) {
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), jars[file.name]);
    }
    assert.equal(form.get('sha256'), names.length === 1 ? sha(jars[names[0]]) : null);
  });
}

test('dry run checks both clients without any Foundry calls or credentials', async t => {
  const { env, request, calls } = fixture(t);
  delete env.FOUNDRY_TOKEN;
  env.DRY_RUN = 'true';
  assert.equal(await publishRelease(env, request), 'dry-run');
  assert.deepEqual(calls.public, [tagUrl, root + fabric, root + neo]);
  assert.equal(calls.lookups + calls.uploads.length, 0);
  delete env.DRY_RUN;
  await assert.rejects(publishRelease(env, request), /DRY_RUN/);
});

test('only a version_exists conflict preserves the old version as a successful skip', async t => {
  for (const [status, error] of [[409, 'version_exists'], [409, 'other'], [403, 'forbidden'], [503, 'unavailable']]) {
    const { env, request, calls } = fixture(t, cmb);
    calls.result = Response.json({ error }, { status });
    if (error === 'version_exists') {
      assert.equal(await publishRelease(env, request), 'existing');
    } else {
      await assert.rejects(publishRelease(env, request), new RegExp('HTTP ' + status));
    }
    assert.equal(calls.uploads.length, 1);
    assert.equal(calls.uploads[0].has('force'), false);
  }
});

test('wrong project, token, version, or empty changelog never reaches the upload', async t => {
  for (const [change, reason] of [
    [f => { f.plugin.id = 'wrong'; }, /Wrong MC Foundry project/],
    [f => { f.plugin.slug = 'wrong'; }, /Wrong MC Foundry project/],
    [f => { f.env.FOUNDRY_TOKEN = ' '; }, /Missing MC Foundry token/],
    [f => { f.env.RELEASE_TAG = 'v1.0.5'; }, /Invalid MC Foundry project or release tag/],
    [f => { f.env.VERSION = '1.0.5'; f.env.RELEASE_TAG = 'v1.0.5'; }, /Wrong plugin/],
    [f => { writeFileSync(f.env.JAR_PATH, jars[paper]); }, /Wrong plugin/],
    [f => { writeFileSync(f.env.NOTES_PATH, '\n'); }, /Release notes are empty/],
  ]) {
    const f = fixture(t, cmb);
    change(f);
    await assert.rejects(publishRelease(f.env, f.request), reason);
    assert.equal(f.calls.uploads.length, 0);
  }
});

test('unreleased or ambiguous Codeberg files and mismatched checksums are rejected', async t => {
  for (const change of [
    r => { r.tag_name = 'v0.2.17'; }, r => { r.draft = true; }, r => { r.prerelease = true; },
    r => { r.assets.shift(); }, r => { r.assets.push(r.assets[0]); },
    r => { r.assets[0].browser_download_url = 'https://example.org/' + paper; },
    r => { r.assets[0].size++; }, r => { r.assets[0].size = 30_000_000; },
    r => { r.body = r.body.replace(sha(jars[paper]), '0'.repeat(64)); },
    r => { r.assets[0].digest = 'sha256:' + '0'.repeat(64); },
  ]) {
    const { env, release, request, calls } = fixture(t, 'AxionPaper');
    change(release);
    await assert.rejects(publishRelease(env, request), /Codeberg|Incorrect size/);
    assert.equal(calls.lookups + calls.uploads.length, 0);
  }
});

test('workflow uses the right secrets and excludes retired marketplaces', () => {
  const step = name => workflow.split(/^      - name: /m).find(s => s.startsWith(name + '\n'));
  for (const repo of ['Axion', 'AxionPaper', cmb]) {
    for (const retired of ['modrinth', 'modrinth_project_id', 'curseforge', 'spigot']) {
      assert.equal(Object.hasOwn(config[repo], retired), false);
    }
    for (const name of ['Publish to Modrinth', 'Publish to SpigotMC', 'Create or update public GitHub release']) {
      assert.ok(step(name).includes("matrix.repository != '" + repo + "'"), name + ' excludes ' + repo);
    }
    assert.equal(step('Publish to CurseForge').includes("'" + repo + "'"), false);
    assert.equal(step('Publish to Hangar').includes("matrix.repository != '" + repo + "'"), repo !== cmb);
    assert.equal(!!config[repo].hangar, repo === cmb);
  }
  assert.equal(config[cmb].hangar.project_id, 'CinchsMissingBlocksPaperized');
  assert.match(workflow, /Axion \+ AxionPaper/);
  for (const secret of ['AXION_FOUNDRY_TOKEN', 'AXIONPAPER_FOUNDRY_TOKEN', 'CMB_FOUNDRY_TOKEN']) {
    assert.ok(step('Resolve release config').includes('foundry_secret=' + secret));
  }
  assert.match(step('Publish to MC Foundry'), /!inputs\.dry_run && secrets\[steps\.config\.outputs\.foundry_secret\]/);
  assert.match(step('Prepare release notes'), /GITHUB_WORKSPACE\/docs/);
  assert.match(step('Send Discord notification'), /steps\.foundry\.outputs\.status == 'uploaded'/);
});
