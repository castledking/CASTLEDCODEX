import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  filterJarPaths,
  resolveSingleReleaseJars,
  readChangelogBody,
  resolveProjectReleaseMetadata,
} from '../src/modrinth-release.js';
import { resolveModrinthProjectId } from '../src/modrinth.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
const discordProjects = JSON.parse(
  readFileSync(new URL('../../discord-bot/projects.json', import.meta.url)),
);
const workflow = readFileSync(
  new URL('../../.github/workflows/plugin-release.yml', import.meta.url),
  'utf8',
);
const hangarSource = readFileSync(new URL('../src/hangar-release.js', import.meta.url), 'utf8');
const spigotSource = readFileSync(new URL('../src/spigot-release.js', import.meta.url), 'utf8');

const stallVersions = ['26.1.2', '26.2', '26.3', '26.4', '26.4.1'];

// What the workflow's Stall build case stages in release-assets.
const stagedJars = [
  '/runner/release-assets/Stall-Fabric-1.0.0.jar',
  '/runner/release-assets/Stall-Paper-1.0.0.jar',
  '/runner/release-assets/Stall-Banking-Paper-1.0.0.jar',
  '/runner/release-assets/Stall-Banking-Fabric-1.0.0.jar',
];

test('Stall publishes a Paper and a Fabric version of one Modrinth project', () => {
  const [paper, fabric] = config.Stall.modrinth;

  for (const entry of [paper, fabric]) {
    assert.equal(entry.slug, 'stall');
    assert.equal(entry.project_id, 'W95YYJyW');
    assert.deepEqual(entry.game_versions, stallVersions);
  }

  // Stall compiles against Spigot, with runtime adapters and ownership guards for Folia.
  assert.deepEqual(paper.loaders, ['spigot', 'paper', 'purpur', 'folia']);
  assert.deepEqual(fabric.loaders, ['fabric']);
  assert.equal(paper.environment, undefined);
  assert.equal(fabric.environment, 'dedicated_server_only');

  const fabricApi = { dependency_type: 'required', project_id: 'P7dR8mSH' };
  assert.ok(fabric.dependencies.some(d => d.project_id === fabricApi.project_id
    && d.dependency_type === fabricApi.dependency_type));
  assert.ok(!paper.dependencies.some(d => d.project_id === fabricApi.project_id));
});

test('each Stall Modrinth version picks exactly its own jar', () => {
  const [paper, fabric] = config.Stall.modrinth;

  assert.deepEqual(filterJarPaths(stagedJars, paper.asset_pattern, '1.0.0'), [stagedJars[1]]);
  assert.deepEqual(filterJarPaths(stagedJars, fabric.asset_pattern, '1.0.0'), [stagedJars[0]]);
});

test('each base jar has exactly its own supplementary banking addon', () => {
  const [paper, fabric] = config.Stall.modrinth;
  for (const [project, primary, addon] of [[paper, 1, 2], [fabric, 0, 3]]) {
    const resolve = envJarPaths => resolveSingleReleaseJars({
      primaryJarPath: stagedJars[primary], envJarPaths,
      supplementaryPattern: project.supplementary_asset_pattern, version: '1.0.0',
    });
    assert.deepEqual(resolve(stagedJars), [stagedJars[primary], stagedJars[addon]]);
    assert.throws(() => resolve(stagedJars.filter((_, i) => i !== addon)), /No supplementary JARs/);
  }
  assert.ok(workflow.includes('cp "$paper_jar" "$fabric_jar" "$banking_paper" "$banking_fabric" "$assets_dir/"'));
});

test('the Modrinth publisher refuses a missing platform jar instead of uploading the other jar', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'stall-release-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fabricJar = join(directory, 'Stall-Fabric-1.0.0.jar');
  writeFileSync(fabricJar, 'fabric fixture');

  // Run the actual CLI without network access. Any lookup or upload is a failure here.
  const mockFetch = 'globalThis.fetch = async () => { throw new Error("UNEXPECTED_NETWORK_REQUEST"); };';
  const result = spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(mockFetch)}`,
    new URL('../src/modrinth-release.js', import.meta.url).pathname,
  ], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MODRINTH_API_KEY: 'test-token',
      REPO_NAME: 'Stall',
      VERSION: '1.0.0',
      PROJECT_INDEX: '0',
      JAR_PATHS: fabricJar,
      RELEASE_NOTES_DIR: directory,
    },
    timeout: 10000,
  });

  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Stall Spigot\/Paper: no matching JARs were found/);
  assert.doesNotMatch(result.stdout + result.stderr, /UNEXPECTED_NETWORK_REQUEST/);
});

test('Stall Modrinth version numbers are told apart by platform', () => {
  const [paper, fabric] = config.Stall.modrinth.map(project => resolveProjectReleaseMetadata({
    repoName: 'Stall',
    version: '1.0.0',
    project,
    repoConfig: config.Stall,
    docsDependencies: null,
  }));

  assert.equal(paper.version, '1.0.0+paper');
  assert.equal(fabric.version, '1.0.0+fabric');
  assert.equal(paper.name, 'Stall v1.0.0 (Spigot/Paper)');
  assert.equal(fabric.name, 'Stall v1.0.0 (Fabric)');
  assert.equal(paper.projectId, 'W95YYJyW');
});

test('a Modrinth slug resolves to its project ID with the token', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify({ id: 'AbCd1234', slug: 'stall' }), { status: 200 });
  };

  assert.equal(await resolveModrinthProjectId({ token: 'secret', slug: 'stall' }), 'AbCd1234');
  assert.equal(requests[0].url, 'https://api.modrinth.com/v3/project/stall');
  // Drafts are hidden from anonymous requests, so the lookup must be authenticated.
  assert.equal(requests[0].options.headers.Authorization, 'secret');
});

test('a Modrinth slug that does not resolve says to create the project', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async () => new Response('{"error":"not_found"}', { status: 404 });

  await assert.rejects(
    resolveModrinthProjectId({ token: 'secret', slug: 'stall' }),
    /does not exist or the token cannot see it; create the project first/,
  );
});

test('Stall goes to Hangar as the Paper jar with Folia support', () => {
  assert.deepEqual(config.Stall.hangar, { project_id: 'Stall', channel: 'Release' });
  assert.deepEqual(config.Stall.game_versions, stallVersions);
  assert.ok(config.Stall.loaders.includes('folia'));

  // Hangar takes primary_jar, and Stall-Fabric sorts before Stall-Paper.
  assert.match(workflow, /primary_jar_override="\$assets_dir\/Stall-Paper-\$\{VERSION\}\.jar"/);
  assert.match(workflow, /primary_jar="\$\{primary_jar_override:-\$\(head -n1 "\$artifacts_file"\)\}"/);
  assert.match(hangarSource, /\(repoConfig\.loaders \|\| \[\]\)\.includes\("folia"\)[\s\S]*ensureFoliaTag\(session, projectId\)/);
});

test('Hangar release metadata includes Folia for Allium', () => {
  assert.ok(config.Allium.hangar);
  assert.ok(config.Allium.loaders.includes('folia'));
  for (const [name, project] of Object.entries(config)) {
    if (!project.hangar || name === 'Stall' || name === 'Allium') continue;
    assert.ok(project.loaders.includes('folia'), `${name} would lose its SUPPORTS_FOLIA tag`);
  }
});

test('Stall goes to CurseForge as the Fabric mod', () => {
  const curseforge = config.Stall.curseforge;

  // A Mods project: the Bukkit version type is excluded, as for CrowBar.
  assert.deepEqual(curseforge.excluded_game_version_type_ids, [1]);
  assert.deepEqual(curseforge.environments, ['Server']);
  assert.equal(curseforge.files.length, 1);
  assert.deepEqual(curseforge.files[0].loaders, ['Fabric']);
  assert.deepEqual(curseforge.files[0].game_versions, stallVersions);
  assert.deepEqual(
    filterJarPaths(stagedJars, curseforge.files[0].asset_pattern, '1.0.0'),
    [stagedJars[0]],
  );
  assert.match(workflow, /Publish to CurseForge[^\n]*\n[^\n]*matrix\.repository == 'Stall'/);
  assert.equal(curseforge.project_id, 1762648);
});

test('the SpigotMC listing links to Modrinth instead of a GitHub asset', () => {
  assert.equal(config.Stall.spigot, 139940);
  assert.equal(config.Stall.spigot_download_url, 'https://modrinth.com/plugin/stall');
  assert.match(spigotSource, /repoConfig\?\.spigot_download_url/);
  // An array of Modrinth releases is not a slug and must never become part of a URL.
  assert.match(spigotSource, /typeof repoConfig\?\.modrinth === 'string'/);
  assert.match(workflow, /Publish to SpigotMC\n[^\n]*matrix\.repository != 'Axion'/);
  assert.doesNotMatch(workflow, /Publish to SpigotMC\n[^\n]*'Stall'/);
});

test('the workflow builds Stall and checks both jars', () => {
  assert.match(workflow, /^          - Stall$/m);
  assert.match(workflow, /^            Stall\)\n[\s\S]*docs_name=Stall/m);
  assert.match(workflow, /Stall gradle\.properties declares v/);
  assert.match(workflow, /\.\/gradlew clean build --no-daemon/);
  assert.match(workflow, /stall-paper\/build\/libs\/Stall-Paper-\$\{VERSION\}\.jar/);
  assert.match(workflow, /stall-fabric\/build\/libs\/Stall-Fabric-\$\{VERSION\}\.jar/);
  assert.match(workflow, /fabric\.mod\.json does not declare v\$\{VERSION\}/);
});

test('Stall is known to the Discord release bot', () => {
  const stall = discordProjects.projects.stall;

  // The workflow sends the lowercased repository name as the project ID.
  assert.equal(stall.github_repo, 'Stall');
  assert.equal(stall.global_send_version, '1.0.1');
  assert.equal(
    stall.download_links.find(link => link.label === 'Modrinth')?.url,
    'https://modrinth.com/plugin/stall',
  );
});

test('Stall release notes have a summary line that publishers strip', () => {
  const notesDir = new URL('../../docs/Stall/', import.meta.url).pathname;
  const fullNotes = readFileSync(new URL('../../docs/Stall/v1.0.0.md', import.meta.url), 'utf8');
  const [summary] = fullNotes.split('\n');

  assert.match(summary, /^v1\.0\.0: /);
  assert.doesNotMatch(readChangelogBody(notesDir, '1.0.0'), /^v1\.0\.0:/);
  assert.match(readChangelogBody(notesDir, '1.0.0'), /^# Stall v1\.0\.0/);
});
