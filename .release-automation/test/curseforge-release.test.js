import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolveGameVersionIds } from '../src/curseforge-release.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));

test('CurseForge version resolution selects only project-compatible version types', () => {
  const availableVersions = [
    { id: 6580, gameVersionTypeID: 628, name: '1.12', slug: '1-12' },
    { id: 6588, gameVersionTypeID: 1, name: '1.12', slug: '1-12' },
    { id: 14406, gameVersionTypeID: 77784, name: '1.21.11', slug: '1-21-11' },
    { id: 14417, gameVersionTypeID: 1, name: '1.21.11', slug: '1-21-11' },
  ];

  const resolved = resolveGameVersionIds(availableVersions, ['1.12', '1.21.11'], [1]);

  assert.deepEqual(resolved.ids, [6588, 14417]);
  assert.deepEqual(resolved.resolved, [
    '1.12=6588:1:1/1',
    '1.21.11=14417:1:1/1',
  ]);
});

test('GriefPrevention3D declares the Bukkit version type and omits unavailable labels', () => {
  const curseforge = config.GriefPrevention3D.curseforge;

  assert.deepEqual(curseforge.game_version_type_ids, [1]);
  assert.ok(!curseforge.game_versions.includes('1.17.1'));
});

test('CurseForge version resolution rejects names found only in incompatible types', () => {
  const availableVersions = [
    { id: 8516, gameVersionTypeID: 73242, name: '1.17.1', slug: '1-17-1' },
  ];

  assert.throws(
    () => resolveGameVersionIds(availableVersions, ['1.17.1'], [1]),
    /1\.17\.1.*type IDs: 1/,
  );
});

test('CurseForge version resolution skips excluded version types', () => {
  const availableVersions = [
    { id: 14406, gameVersionTypeID: 77784, name: '1.21.11', slug: '1-21-11' },
    { id: 14417, gameVersionTypeID: 1, name: '1.21.11', slug: '1-21-11' },
  ];

  const resolved = resolveGameVersionIds(availableVersions, ['1.21.11'], [], [1]);

  assert.deepEqual(resolved.ids, [14406]);
});

test('CurseForge version resolution reports excluded types when nothing resolves', () => {
  const availableVersions = [
    { id: 14417, gameVersionTypeID: 1, name: '1.21.11', slug: '1-21-11' },
  ];

  assert.throws(
    () => resolveGameVersionIds(availableVersions, ['1.21.11'], [], [1]),
    /excluded game version type IDs: 1/,
  );
});

test('Allium declares a Bukkit CurseForge project with modern, legacy, Fabric, and NeoForge files', () => {
  const curseforge = config.Allium.curseforge;

  assert.equal(curseforge.project_id, 1840979);
  assert.deepEqual(curseforge.game_version_type_ids, [1]);
  assert.ok(!curseforge.excluded_game_version_type_ids);
  assert.deepEqual(curseforge.files.map(file => file.asset_pattern), [
    'Allium-Paper-{version}.jar',
    'Allium-Legacy-{version}.jar',
    'Allium-Fabric-{version}.jar',
    'Allium-NeoForge-{version}.jar',
  ]);

  const [modern, legacy, fabric, neoforge] = curseforge.files;
  assert.equal(modern.game_versions[0], '1.20');
  assert.equal(modern.game_versions.at(-1), '26.4');
  assert.equal(legacy.game_versions[0], '1.12.2');
  assert.equal(legacy.game_versions.at(-1), '1.19.4');
  assert.equal(fabric.game_versions[0], '1.14');
  assert.equal(fabric.game_versions.at(-1), '26.4');
  assert.equal(neoforge.game_versions[0], '1.20.2');
  assert.equal(neoforge.game_versions.at(-1), '26.4');

  // The Bukkit (type 1) namespace has no 1.17.1 label; see the GP3D test above.
  for (const file of curseforge.files) {
    assert.ok(!file.game_versions.includes('1.17.1'), file.label);
  }
});

test('CrowBar excludes the Bukkit version type and declares CurseForge relations', () => {
  const curseforge = config.CrowBar.curseforge;

  assert.deepEqual(curseforge.excluded_game_version_type_ids, [1]);
  assert.ok(!curseforge.game_version_type_ids);

  for (const file of curseforge.files) {
    for (const project of file.relations?.projects ?? []) {
      assert.equal(project.type, 'requiredDependency');
      assert.equal(typeof project.slug, 'string');
      assert.ok(!('id' in project));
    }
  }
});
