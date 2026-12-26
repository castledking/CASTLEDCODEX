import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { filterJarPaths, resolveProjectReleaseMetadata, selectPlatformReleases } from '../src/modrinth-release.js';

const { CrowBar } = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));

test('one CrowBar version covers all seven loaders and the full Minecraft range', () => {
  const jar = '/tmp/release-assets/CrowBar.jar';
  const jars = [jar, '/tmp/release-assets/CrowBar-26.4.x-3.0.0.jar', '/tmp/universal/build/libs/CrowBar.jar'];
  const projects = selectPlatformReleases('CrowBar', '3.0.0', CrowBar, jars);
  assert.equal(projects.length, 1);
  const [project] = projects;
  assert.deepEqual(filterJarPaths(jars, project.asset_pattern, '3.0.0'), [jar]);
  const meta = resolveProjectReleaseMetadata({
    repoName: 'CrowBar', version: '3.0.0', project, repoConfig: CrowBar,
  });
  assert.equal(meta.projectId, 'yP7IdsBH');
  assert.equal(meta.version, '3.0.0');
  assert.equal(meta.environment, 'client_only_server_optional');
  assert.deepEqual(meta.loaders, ['fabric', 'neoforge', 'bukkit', 'folia', 'paper', 'purpur', 'spigot']);
  assert.deepEqual(meta.gameVersions, [
    '1.21', '1.21.1', '1.21.2', '1.21.3', '1.21.4', '1.21.5', '1.21.6', '1.21.7', '1.21.8',
    '1.21.9', '1.21.10', '1.21.11', '26.1', '26.1.1', '26.1.2', '26.2', '26.3', '26.4', '26.4.1',
  ]);
  assert.deepEqual(meta.dependencies, [{ project_id: 'P7dR8mSH', dependency_type: 'optional' }]);
});
