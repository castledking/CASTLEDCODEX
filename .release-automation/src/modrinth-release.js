import { readFileSync, existsSync } from 'fs';
import { execSync } from 'child_process';
import { pathToFileURL } from 'url';
import { editModrinthVersionGameVersions, releaseToModrinth, resolveModrinthProjectId } from './modrinth.js';
import { hasAlliumLegacyJar, isLegacyBukkitVersion, LEGACY_ASSET_PATTERN } from './allium-bukkit-artifacts.js';
import { gp3dProjects, splitGP3D, verifyGP3D } from './gp3d-release.js';

function log(...args) {
  console.log(`[${new Date().toISOString()}] [Modrinth]`, ...args);
}

function die(...args) {
  console.error(`[${new Date().toISOString()}] FATAL:`, ...args);
  process.exit(1);
}

function env(key, fallback) {
  const val = process.env[key];
  if (val === undefined || val === '') {
    if (fallback !== undefined) return fallback;
    die(`Missing env var: ${key}`);
  }
  return val;
}

function loadRepoConfig(repoName) {
  const configPath = new URL('spigot-resource-ids.json', import.meta.url);
  const config = JSON.parse(readFileSync(configPath, 'utf-8'));
  return config[repoName] || null;
}

const DOCS_NAME_MAP = {
  Allium: 'Allium',
  CrowBar: 'CrowBar',
  GPExpansion: 'GPX',
  GriefPrevention3D: 'GP3D',
  // The repository is named after the mod; the docs folder is 'CMB'. Without this the
  // lookup misses and the Modrinth version is created with no dependencies at all -- which
  // fails silently, because an empty dependency list is a valid request.
  Cinchs_Missing_Blocks_Paperized: 'CMB',
};

function loadDocsDependencies(repoName) {
  try {
    const docsPath = '../../../docs/dependencies.json';
    const data = JSON.parse(readFileSync(new URL(docsPath, import.meta.url), 'utf-8'));
    const key = DOCS_NAME_MAP[repoName] || repoName;
    return data[key] || null;
  } catch {
    return null;
  }
}

function findJar(jarDir, pattern) {
  if (!pattern) return '';
  const glob = pattern.replace(/\{version\}/g, env('VERSION'));
  try {
    const result = execSync(`find ${jarDir} -path "${glob}" -type f 2>/dev/null | head -1`).toString().trim();
    return result || '';
  } catch { return ''; }
}

function findAllJars(jarDir, pattern) {
  if (!pattern) return [];
  const glob = pattern.replace(/\{version\}/g, env('VERSION'));
  try {
    const result = execSync(`find ${jarDir} -path "${glob}" -type f 2>/dev/null`).toString().trim();
    return result ? result.split('\n') : [];
  } catch { return []; }
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replaceAll('*', '.*')}$`);
}

export function filterJarPaths(paths, pattern, version) {
  if (!pattern) return paths;
  const resolvedPattern = pattern.replace(/\{version\}/g, version);
  const matcher = globToRegExp(resolvedPattern);
  return paths.filter((path) => {
    const fileName = path.split('/').pop() || path;
    return matcher.test(fileName) || matcher.test(path);
  });
}

export function resolveSingleReleaseJars({ primaryJarPath, envJarPaths = [], supplementaryPattern = '', version }) {
  if (!primaryJarPath) return [];
  const files = [primaryJarPath];
  if (!supplementaryPattern) return files;
  const supplementary = filterJarPaths(envJarPaths, supplementaryPattern, version)
    .filter(path => path && path !== primaryJarPath);
  if (!supplementary.length) {
    throw new Error(`No supplementary JARs matched "${supplementaryPattern.replace(/\{version\}/g, version)}"`);
  }
  for (const path of supplementary) {
    if (!files.includes(path)) files.push(path);
  }
  return files;
}

function formatReleaseField(value, replacements) {
  if (typeof value !== 'string' || value === '') return '';
  return Object.entries(replacements).reduce(
    (result, [key, replacement]) => result.replaceAll(`{${key}}`, replacement),
    value,
  );
}

/** Reads the combined release notes body, dropping its first line (the release title). */
export function readChangelogBody(notesDir, version) {
  const notesPath = `${notesDir}/v${version}.md`;
  if (!existsSync(notesPath)) return null;

  const content = readFileSync(notesPath, 'utf-8').replace(/\r\n/g, '\n');
  return content.split('\n').slice(1).join('\n').trim() || null;
}

// Labrinth rejects a version at upload time when any listed game version predates
// a loader's floor: Fabric's floor is `18w43b` (`1.14` is the earliest release),
// and NeoForge's earliest Minecraft release is `1.20.1`. Older targets are still
// valid for the Bukkit-family loaders and are PATCHed on after the version exists.
const FABRIC_MIN_GAME_VERSION = '1.14';
const NEOFORGE_MIN_GAME_VERSION = '1.20.1';

export function parseGameVersion(version) {
  // Snapshots such as `17w47a` are deliberately unparsable: ordering them by their
  // leading number would place them above Fabric's floor even though they predate it.
  if (!/^\d+(?:\.\d+){0,2}$/.test(version)) return null;
  const [major, minor = 0, patch = 0] = version.split('.').map(Number);
  return [major, minor, patch];
}

export function compareGameVersions(left, right) {
  const a = parseGameVersion(left);
  const b = parseGameVersion(right);
  if (!a || !b) return null;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Splits a version's game versions into the list used to create it and the full list
 * that gets PATCHed on afterwards. Only Fabric's upload-time floor is handled here;
 * dedicated historical loaders use their own exact Minecraft tags.
 */
export function planGameVersions({ gameVersions, loaders = [] }) {
  const noPatch = {
    createGameVersions: gameVersions,
    patchGameVersions: null,
  };

  if (gameVersions.length === 0) return noPatch;

  let minGameVersion = null;
  if (loaders.includes('neoforge')) {
    minGameVersion = NEOFORGE_MIN_GAME_VERSION;
  } else if (loaders.includes('fabric')) {
    minGameVersion = FABRIC_MIN_GAME_VERSION;
  }

  if (!minGameVersion) return noPatch;

  const createGameVersions = gameVersions.filter((gameVersion) => {
    const order = compareGameVersions(gameVersion, minGameVersion);
    return order !== null && order >= 0;
  });

  // Nothing survived the floor: hand the full list to the upload so the API reports
  // the real problem instead of failing on an empty array.
  if (createGameVersions.length === 0) return noPatch;

  return {
    createGameVersions,
    patchGameVersions: createGameVersions.length === gameVersions.length
      ? null
      : gameVersions,
  };
}

export function resolveProjectReleaseMetadata({ repoName, version, project, repoConfig, docsDependencies }) {
  const releaseVersion = formatReleaseField(project.version_number, { version, repoName }) || version;
  const releaseName = formatReleaseField(project.name, { version, releaseVersion, repoName }) ||
    `${repoName} v${releaseVersion}`;

  return {
    projectId: project.project_id,
    ...(project.download_filename && { downloadFilename: project.download_filename }),
    version: releaseVersion,
    name: releaseName,
    gameVersions: project.game_versions || repoConfig.game_versions || [],
    loaders: project.loaders || repoConfig.loaders || ['paper'],
    dependencies: project.dependencies ?? docsDependencies ?? repoConfig.dependencies ?? [],
    environment: project.environment ?? repoConfig.environment,
    versionType: project.version_type || 'release',
    featured: project.featured ?? false,
    status: project.status || 'listed',
  };
}

export function selectPlatformReleases(repoName, version, repoConfig, jars) {
  if (splitGP3D(repoName, version)) return gp3dProjects(repoConfig, version);
  const releases = repoConfig.modrinth_releases || repoConfig.modrinth;
  if (!Array.isArray(releases) || !hasAlliumLegacyJar(repoName, version, jars)) return releases;

  const paper = releases.find(project => project.asset_pattern === 'Allium-Paper-{version}.jar');
  if (!paper) throw new Error('Allium has a legacy jar but no Paper release configuration');
  const modernVersion = '{version}+mc1.20-26.4-paper';
  const legacyVersion = '{version}+mc1.12.2-1.19.4-legacy';
  return [
    ...releases.map(project => project !== paper ? project : {
      ...paper,
      game_versions: paper.game_versions.filter(version => !isLegacyBukkitVersion(version)),
      version_number: modernVersion,
      name: modernVersion,
    }),
    {
      label: 'Allium Legacy Bukkit',
      slug: paper.slug,
      project_id: paper.project_id,
      game_versions: paper.game_versions.filter(isLegacyBukkitVersion),
      loaders: paper.loaders.filter(loader => loader !== 'folia'),
      version_type: paper.version_type,
      version_number: legacyVersion,
      name: legacyVersion,
      asset_pattern: LEGACY_ASSET_PATTERN,
    },
  ];
}

async function main() {
  log('=== Modrinth Release ===');

  const repoName = env('REPO_NAME');
  const version = env('VERSION');
  const jarDir = env('JAR_DIR', '.');
  const split = splitGP3D(repoName, version);
  const dryRun = env('DRY_RUN', 'false') === 'true';
  if (dryRun && !split) die('Offline Modrinth preview requires GP3D 20+');
  const token = dryRun ? null : env('MODRINTH_API_KEY');

  const repoConfig = loadRepoConfig(repoName);
  if (!repoConfig || !repoConfig.modrinth) {
    log(`No Modrinth config for ${repoName}, skipping`);
    return;
  }

  const notesDir = process.env.RELEASE_NOTES_DIR || '/tmp/release-notes';
  const defaultChangelogMd = readChangelogBody(notesDir, version) || `Version ${version}`;

  const allErrors = [];

  const paths = env('JAR_PATHS', '').split(',').filter(Boolean);
  const envJars = split ? paths : paths.filter(p => existsSync(p));
  const configuredReleases = selectPlatformReleases(repoName, version, repoConfig, envJars);

  if (split) verifyGP3D(env('GP3D_RELEASE_MANIFEST'), version, configuredReleases, envJars);
  if (Array.isArray(configuredReleases)) {
    const projectIndex = env('PROJECT_INDEX', '');
    const projects = projectIndex !== ''
      ? [configuredReleases[parseInt(projectIndex, 10)]].filter(Boolean)
      : configuredReleases;

    if (projectIndex !== '' && projects.length === 0) {
      die(`No Modrinth release config exists at project index ${projectIndex} for ${repoName}`);
    }

    for (const project of projects) {
      const projectLabel = project.label || project.slug || project.project_id;
      const jars = project.asset_pattern
        ? filterJarPaths(envJars, project.asset_pattern, version)
        : [];
      // An explicit asset pattern must never fall back to another platform's jars.
      let resolvedJars = project.asset_pattern
        ? jars
        : (project.jar_pattern ? findAllJars(jarDir, project.jar_pattern) : envJars);
      if (!resolvedJars.length) {
        allErrors.push(`${projectLabel}: no matching JARs were found`);
        continue;
      }
      if (project.supplementary_asset_pattern) {
        try {
          resolvedJars = resolveSingleReleaseJars({
            primaryJarPath: resolvedJars[0],
            envJarPaths: envJars,
            supplementaryPattern: project.supplementary_asset_pattern,
            version,
          });
        } catch (err) {
          allErrors.push(`${projectLabel}: ${err.message}`);
          continue;
        }
      }

      try {
        const metadata = resolveProjectReleaseMetadata({
          repoName,
          version,
          project,
          repoConfig,
          docsDependencies: loadDocsDependencies(repoName),
        });
        if (dryRun) {
          log('DRY RUN ' + JSON.stringify({ ...metadata, jarPaths: resolvedJars }));
          continue;
        }
        if (!metadata.projectId) {
          if (!project.slug) throw new Error('the release config has neither project_id nor slug');
          metadata.projectId = await resolveModrinthProjectId({ token, slug: project.slug });
        }
        const plan = planGameVersions(metadata);
        const result = await releaseToModrinth({
          token,
          ...metadata,
          exactListing: split,
          gameVersions: plan.createGameVersions,
          changelogMd: defaultChangelogMd,
          jarPaths: resolvedJars,
        });
        if (plan.patchGameVersions) {
          log(`Widening the listing to the full ${plan.patchGameVersions.length} game versions`);
          await editModrinthVersionGameVersions({
            token,
            versionId: result.id,
            gameVersions: plan.patchGameVersions,
          });
        }
        log(`Released ${projectLabel}: ${result.id} (${result.version_number})`);
      } catch (err) {
        allErrors.push(`${projectLabel}: ${err.message}`);
      }
    }
  } else {
    const jarPath = env('JAR_PATH');
    if (!jarPath || !existsSync(jarPath)) {
      log(`JAR not found at ${jarPath}, skipping Modrinth release`);
      return;
    }
    const envJars = env('JAR_PATHS', '').split(',').filter(p => p && existsSync(p));
    const jarPaths = resolveSingleReleaseJars({
      primaryJarPath: jarPath,
      envJarPaths: envJars,
      supplementaryPattern: repoConfig.supplementary_asset_pattern || '',
      version,
    });
    const projectId = repoConfig.modrinth_project_id || repoConfig.modrinth;
    try {
      const result = await releaseToModrinth({
        token, projectId, version,
        name: `${repoName} v${version}`,
        changelogMd: defaultChangelogMd,
        gameVersions: repoConfig.game_versions || [],
        loaders: repoConfig.loaders || ['paper'],
        jarPaths, dependencies: loadDocsDependencies(repoName) || repoConfig.dependencies || [],
        environment: repoConfig.environment,
        versionType: 'release', featured: false, status: 'listed',
      });
      log(`Modrinth release complete: ${result.id} (${result.version_number})`);
    } catch (err) {
      allErrors.push(err.message);
    }
  }

  if (allErrors.length) die(allErrors.join('; '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => die(err.message));
}
