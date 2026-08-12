import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  filterJarPaths,
  readChangelogBody,
  resolveProjectReleaseMetadata,
} from '../src/modrinth-release.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
const workflow = readFileSync(
  new URL('../../.github/workflows/plugin-release.yml', import.meta.url),
  'utf8',
);

test('GriefPrevention3D defines separate Bukkit and experimental Fabric Modrinth releases', () => {
  const projects = config.GriefPrevention3D.modrinth_releases;

  assert.ok(Array.isArray(projects), 'GriefPrevention3D Modrinth config must contain two releases');
  assert.equal(projects.length, 2);

  const [bukkit, fabric] = projects;
  assert.equal(bukkit.project_id, 'pqVXF7b5');
  assert.deepEqual(bukkit.loaders, ['bukkit', 'folia', 'paper', 'purpur', 'spigot']);
  assert.ok(!bukkit.loaders.includes('fabric'));

  assert.equal(fabric.project_id, bukkit.project_id);
  assert.deepEqual(fabric.game_versions, ['1.21.11']);
  assert.deepEqual(fabric.loaders, ['fabric']);
  assert.equal(fabric.environment, 'dedicated_server_only');
  assert.equal(fabric.version_type, 'alpha');
  assert.equal(fabric.version_number, '{version}-fabric-1.21.11');
  assert.match(fabric.name, /experimental/i);
  assert.notEqual(fabric.asset_pattern, bukkit.asset_pattern);
});

test('the experimental Fabric listing reads its own changelog file', () => {
  const [bukkit, fabric] = config.GriefPrevention3D.modrinth_releases;

  assert.equal(fabric.notes_suffix, '-fabric');
  assert.equal(bukkit.notes_suffix, undefined);

  assert.match(workflow, /docs_dir="\$TARGET_DIR\/\.\.\/docs\//);
  assert.match(workflow, /for variant_notes in "\$docs_dir\/v\$\{VERSION\}"-\*\.md; do/);
});

test('loader changelogs override the base and fall back to it when absent', () => {
  const notesDir = mkdtempSync(join(tmpdir(), 'gp3d-notes-'));
  writeFileSync(join(notesDir, 'v18.3.2.md'), 'v18.3.2: bukkit title\n# Heading\n\nBukkit body.\n');
  writeFileSync(
    join(notesDir, 'v18.3.2-fabric.md'),
    'v18.3.2 (Fabric): fabric title\n# Heading\n\nFabric body.\n',
  );
  writeFileSync(join(notesDir, 'v18.3.2-empty.md'), 'v18.3.2: empty variant\n');

  assert.equal(readChangelogBody(notesDir, '18.3.2'), '# Heading\n\nBukkit body.');
  assert.equal(readChangelogBody(notesDir, '18.3.2', '-fabric'), '# Heading\n\nFabric body.');

  assert.equal(readChangelogBody(notesDir, '18.3.2', '-neoforge'), '# Heading\n\nBukkit body.');
  assert.equal(readChangelogBody(notesDir, '18.3.2', '-empty'), null);
  assert.equal(readChangelogBody(notesDir, '99.0.0'), null);
  assert.equal(readChangelogBody(notesDir, '99.0.0', '-fabric'), null);
});

test('manual workflow exposes an experimental-Fabric-only checkbox', () => {
  assert.match(workflow, /^      experimental_fabric_only:\n/m);
  assert.match(workflow, /PROJECT_INDEX: \$\{\{ inputs\.experimental_fabric_only && '1' \|\| '' \}\}/);
  assert.match(
    workflow,
    /Create or update public GitHub release[\s\S]*!inputs\.experimental_fabric_only/,
  );
  assert.match(
    workflow,
    /Publish to CurseForge[\s\S]*!inputs\.experimental_fabric_only/,
  );
  assert.match(
    workflow,
    /Publish to Hangar[\s\S]*!inputs\.experimental_fabric_only/,
  );
  assert.match(
    workflow,
    /Send Discord notification[\s\S]*!inputs\.experimental_fabric_only/,
  );
});

test('experimental release resolves to Modrinth v3 alpha metadata', () => {
  const repoConfig = config.GriefPrevention3D;
  const project = repoConfig.modrinth_releases[1];
  const metadata = resolveProjectReleaseMetadata({
    repoName: 'GriefPrevention3D',
    version: '18.2.16',
    project,
    repoConfig,
    docsDependencies: [{ project_id: 'ignored', dependency_type: 'optional' }],
  });

  assert.deepEqual(metadata, {
    projectId: 'pqVXF7b5',
    version: '18.2.16-fabric-1.21.11',
    name: 'GriefPrevention3D v18.2.16 (Fabric 1.21.11 experimental)',
    gameVersions: ['1.21.11'],
    loaders: ['fabric'],
    dependencies: [{ project_id: 'P7dR8mSH', dependency_type: 'required' }],
    environment: 'dedicated_server_only',
    versionType: 'alpha',
    featured: false,
    status: 'listed',
  });
  assert.ok(metadata.version.length <= 32, 'Modrinth limits version numbers to 32 characters');
});

test('normal and experimental listings select only their own staged universal copy', () => {
  const repoConfig = config.GriefPrevention3D;
  const [bukkit, fabric] = repoConfig.modrinth_releases;
  const paths = [
    '/runner/_temp/release-assets/GriefPrevention3D.jar',
    '/runner/_temp/modrinth-fabric-experimental/GriefPrevention3D.jar',
  ];

  assert.deepEqual(filterJarPaths(paths, bukkit.asset_pattern, '18.2.16'), [paths[0]]);
  assert.deepEqual(filterJarPaths(paths, fabric.asset_pattern, '18.2.16'), [paths[1]]);

  const metadata = resolveProjectReleaseMetadata({
    repoName: 'GriefPrevention3D',
    version: '18.2.16',
    project: bukkit,
    repoConfig,
    docsDependencies: repoConfig.dependencies,
  });
  assert.deepEqual(metadata.gameVersions, repoConfig.game_versions);
  assert.deepEqual(metadata.loaders, ['bukkit', 'folia', 'paper', 'purpur', 'spigot']);
  assert.equal(metadata.versionType, 'release');
  assert.equal(metadata.version, '18.2.16');
});
