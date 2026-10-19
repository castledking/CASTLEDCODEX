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
const changelogScript = readFileSync(new URL('../src/modrinth-release.js', import.meta.url), 'utf8');

test('GriefPrevention3D publishes one release for Bukkit-family loaders and Fabric', () => {
  const projects = config.GriefPrevention3D.modrinth_releases;

  assert.ok(Array.isArray(projects));
  assert.equal(projects.length, 1);

  const [universal] = projects;
  assert.equal(universal.project_id, 'pqVXF7b5');
  assert.deepEqual(universal.game_versions, [
    '1.21.2', '1.21.3', '1.21.4', '1.21.5', '1.21.6', '1.21.7', '1.21.8',
    '1.21.9', '1.21.10', '1.21.11', '26.1', '26.1.1', '26.1.2', '26.2', '26.3',
  ]);
  assert.deepEqual(universal.loaders, ['bukkit', 'folia', 'paper', 'purpur', 'spigot', 'fabric']);
  assert.equal(universal.version_type, 'release');
  assert.equal(universal.version_number, '{version}');
  assert.equal(universal.asset_pattern, '*/release-assets/GriefPrevention3D.jar');
  assert.equal(universal.environment, 'dedicated_server_only');
  assert.ok(universal.dependencies.some((dependency) =>
    dependency.project_id === 'P7dR8mSH' && dependency.dependency_type === 'required'));
});

test('the release workflow publishes one canonical JAR and one combined changelog', () => {
  assert.doesNotMatch(workflow, /experimental_fabric_only|modrinth-fabric-experimental|fabric-marker/);
  assert.doesNotMatch(workflow, /v\$\{VERSION\}-\*\.md/);
  assert.doesNotMatch(changelogScript, /notes_suffix|suffix/);

  const paths = [
    '/runner/_temp/release-assets/GriefPrevention3D.jar',
    '/runner/_temp/modrinth-fabric-experimental/GriefPrevention3D.jar',
  ];
  const universal = config.GriefPrevention3D.modrinth_releases[0];
  assert.deepEqual(filterJarPaths(paths, universal.asset_pattern, '19.0.0'), [paths[0]]);
});

test('the combined Modrinth release uses the base release notes', () => {
  const notesDir = mkdtempSync(join(tmpdir(), 'gp3d-notes-'));
  writeFileSync(join(notesDir, 'v19.0.0.md'), 'v19.0.0: combined title\n# Heading\n\nCombined body.\n');
  writeFileSync(join(notesDir, 'v19.0.0-fabric.md'), 'Fabric title\nFabric-only body.\n');

  assert.equal(readChangelogBody(notesDir, '19.0.0'), '# Heading\n\nCombined body.');
  assert.equal(readChangelogBody.length, 2);
});

test('the universal Modrinth version resolves release metadata for every supported loader', () => {
  const repoConfig = config.GriefPrevention3D;
  const project = repoConfig.modrinth_releases[0];
  const metadata = resolveProjectReleaseMetadata({
    repoName: 'GriefPrevention3D',
    version: '19.0.0',
    project,
    repoConfig,
    docsDependencies: [{ project_id: 'ignored', dependency_type: 'optional' }],
  });

  assert.deepEqual(metadata, {
    projectId: 'pqVXF7b5',
    version: '19.0.0',
    name: 'GriefPrevention3D v19.0.0',
    gameVersions: project.game_versions,
    loaders: ['bukkit', 'folia', 'paper', 'purpur', 'spigot', 'fabric'],
    dependencies: project.dependencies,
    environment: 'dedicated_server_only',
    versionType: 'release',
    featured: false,
    status: 'listed',
  });
});
