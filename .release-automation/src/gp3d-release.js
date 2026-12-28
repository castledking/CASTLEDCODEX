import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

export function splitGP3D(repoName, version) {
  return repoName === 'GriefPrevention3D' && Number(version.split('.')[0]) >= 20;
}

function range(versions, first, last) {
  const start = versions.indexOf(first);
  const end = versions.indexOf(last);
  if (start < 0 || end < start) throw new Error(`Missing GP3D game range ${first} to ${last}`);
  return versions.slice(start, end + 1);
}

// Keep the pre-20 universal settings available for retries. The controller owns the
// permitted tags and dependencies, and independently checks the build's proposed metadata.
export function gp3dProjects(config, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !splitGP3D('GriefPrevention3D', version)) {
    throw new Error('Expected a GP3D 20+ release version');
  }
  // Early Bukkit builds cover a selection of Minecraft releases, with gaps.
  const bukkit = ['b1.7.3', 'b1.8.1', '1.0', '1.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.3.2',
    '1.4.2', '1.4.5', '1.4.6', '1.4.7', '1.5.1', '1.5.2', '1.6.2', '1.6.4', '1.7.2', '1.7.5', '1.7.9',
    '1.7.10', '1.8', '1.8.1', '1.8.2', '1.8.3', '1.8.4', '1.8.5', '1.8.6', '1.8.7',
    ...range(config.game_versions, '1.8.8', '26.4.1')];
  const legacyFabric = ['1.7.6', '1.7.7', '1.7.8', '1.7.9', '1.7.10'];
  const fabric = range(config.game_versions, '1.14', '26.4.1');
  const neo = [...range(config.game_versions, '1.20.2', '1.21.11'), '26.1.2', '26.2', '26.3'];
  const quilt = ['1.14.4', '1.15.2', '1.16.5', '1.17.1', '1.18.2', '1.19.4', '1.20.1', '1.21.1',
    '1.21.11', '26.1', '26.2', '26.3', '26.4', '26.4.1'];

  function project(label, tag, games, { loaders = [tag], dependencies = [] } = {}) {
    const name = version + '+' + tag;
    return {
      label: 'GriefPrevention3D ' + label,
      project_id: config.modrinth_project_id,
      slug: config.modrinth,
      name,
      version_number: name,
      environment: 'dedicated_server_only',
      version_type: 'release',
      loaders,
      game_versions: games,
      asset_pattern: `GriefPrevention3D-${label}-${version}.jar`,
      download_filename: 'GriefPrevention3D.jar',
      dependencies,
    };
  }
  return [
    project('Bukkit', 'bukkit', bukkit, {
      loaders: ['bukkit', 'folia', 'paper', 'purpur', 'spigot'],
      dependencies: config.dependencies, // VaultUnlocked, PlaceholderAPI and QuickShop-Hikari
    }),
    project('Fabric', 'fabric', fabric, { dependencies: [
      { project_id: 'P7dR8mSH', dependency_type: 'required' }, // Fabric API
      { project_id: 'H4o5bO7g', dependency_type: 'optional' }, // EconomyCraft
    ] }),
    project('NeoForge', 'neoforge', neo),
    project('Babric', 'babric', ['b1.7.3']),
    project('Quilt', 'quilt', quilt),
    project('LegacyFabric', 'legacy-fabric', legacyFabric),
    project('Forge-1.7.10', 'forge', ['1.7.10']),
    project('Ornithe', 'ornithe', ['b1.7', 'b1.7.2', 'b1.7.3', ...legacyFabric]),
  ];
}

export function verifyGP3D(manifestPath, version, projects, jarPaths) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const expected = projects.map(({ asset_pattern, name, version_number, game_versions, loaders,
    version_type, environment, download_filename }) =>
    [asset_pattern, { name, version_number, game_versions, loaders, version_type, environment, filename: download_filename }]);
  // A pinned mapping is a GitHub-only option. Modrinth gets the ranged adapter once.
  for (const game of ['b1.7.3', '1.7.10']) {
    for (const generation of ['Gen1', 'Gen2']) {
      expected.push([`GriefPrevention3D-Ornithe${generation}-${game}-${version}.jar`, null]);
    }
  }
  if (manifest.version !== version || manifest.publish !== false ||
      !Array.isArray(manifest.artifacts) || manifest.artifacts.length !== expected.length) {
    throw new Error('Wrong GP3D manifest version, publication flag or artifact count');
  }
  const paths = [];
  for (const [file, metadata] of expected) {
    const row = manifest.artifacts.find(entry => entry.name === file);
    if (!row || !isDeepStrictEqual(row.modrinth, metadata)) {
      throw new Error(`Missing or incorrect GP3D metadata for ${file}`);
    }
    const path = resolve(dirname(manifestPath), file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size < 1 || stat.size > 5_000_000 || stat.size !== row.bytes ||
        createHash('sha256').update(readFileSync(path)).digest('hex') !== row.sha256) {
      throw new Error(`GP3D asset failed size or digest check: ${file}`);
    }
    paths.push(path);
  }
  if (jarPaths && !isDeepStrictEqual(paths.sort(), jarPaths.map(file => resolve(file)).sort())) {
    throw new Error('GP3D JAR_PATHS must match all verified release assets');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , path, version] = process.argv;
  const config = JSON.parse(readFileSync(new URL('spigot-resource-ids.json', import.meta.url), 'utf8'));
  verifyGP3D(path, version, gp3dProjects(config.GriefPrevention3D, version));
  console.log(`Verified all GP3D ${version} assets and Modrinth listings`);
}
