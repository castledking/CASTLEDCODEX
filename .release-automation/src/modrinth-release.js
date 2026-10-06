import { readFileSync, existsSync } from 'fs';
import { execSync } from 'child_process';
import { pathToFileURL } from 'url';
import { releaseToModrinth } from './modrinth.js';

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

function formatReleaseField(value, replacements) {
  if (typeof value !== 'string' || value === '') return '';
  return Object.entries(replacements).reduce(
    (result, [key, replacement]) => result.replaceAll(`{${key}}`, replacement),
    value,
  );
}

/**
 * Reads the body of a controller-owned release notes file, dropping its first line (the
 * release title). Returns null when the base file is absent or the selected file has no body.
 *
 * A project may set `notes_suffix` to prefer `v<version><suffix>.md`, which keeps separate
 * listings — such as the experimental Fabric version — off the Bukkit changelog. When that
 * optional variant is absent, the base `v<version>.md` file is used instead.
 */
export function readChangelogBody(notesDir, version, suffix = '') {
  const notesPath = `${notesDir}/v${version}${suffix}.md`;
  if (!existsSync(notesPath)) {
    return suffix ? readChangelogBody(notesDir, version) : null;
  }

  const content = readFileSync(notesPath, 'utf-8').replace(/\r\n/g, '\n');
  return content.split('\n').slice(1).join('\n').trim() || null;
}

export function resolveProjectReleaseMetadata({ repoName, version, project, repoConfig, docsDependencies }) {
  const releaseVersion = formatReleaseField(project.version_number, { version, repoName }) || version;
  const releaseName = formatReleaseField(project.name, { version, releaseVersion, repoName }) ||
    `${repoName} v${releaseVersion}`;

  return {
    projectId: project.project_id,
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

async function main() {
  log('=== Modrinth Release ===');

  const token = env('MODRINTH_API_KEY');
  const repoName = env('REPO_NAME');
  const version = env('VERSION');
  const jarDir = env('JAR_DIR', '.');

  const repoConfig = loadRepoConfig(repoName);
  if (!repoConfig || !repoConfig.modrinth) {
    log(`No Modrinth config for ${repoName}, skipping`);
    return;
  }

  const notesDir = process.env.RELEASE_NOTES_DIR || '/tmp/release-notes';
  const defaultChangelogMd = readChangelogBody(notesDir, version) || `Version ${version}`;

  const allErrors = [];

  const configuredReleases = repoConfig.modrinth_releases || repoConfig.modrinth;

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
      const jarsFromEnv = env('JAR_PATHS', '');
      const envJars = jarsFromEnv.split(',').filter(p => p && existsSync(p));
      const jars = project.asset_pattern
        ? filterJarPaths(envJars, project.asset_pattern, version)
        : [];
      const resolvedJars = jars.length
        ? jars
        : (project.jar_pattern ? findAllJars(jarDir, project.jar_pattern) : envJars);
      if (!resolvedJars.length) {
        allErrors.push(`${projectLabel}: no matching JARs were found`);
        continue;
      }

      // Prefer a listing-specific notes file, falling back to the base changelog when
      // the optional variant was not supplied for this release.
      const notesSuffix = project.notes_suffix || '';
      const changelogMd = notesSuffix
        ? readChangelogBody(notesDir, version, notesSuffix)
        : defaultChangelogMd;
      if (changelogMd === null) {
        allErrors.push(
          `${projectLabel}: missing release notes v${version}${notesSuffix}.md in ${notesDir}`,
        );
        continue;
      }

      try {
        const metadata = resolveProjectReleaseMetadata({
          repoName,
          version,
          project,
          repoConfig,
          docsDependencies: loadDocsDependencies(repoName),
        });
        const result = await releaseToModrinth({
          token,
          ...metadata,
          changelogMd,
          jarPaths: resolvedJars,
        });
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
    const projectId = repoConfig.modrinth_project_id || repoConfig.modrinth;
    try {
      const result = await releaseToModrinth({
        token, projectId, version,
        name: `${repoName} v${version}`,
        changelogMd: defaultChangelogMd,
        gameVersions: repoConfig.game_versions || [],
        loaders: repoConfig.loaders || ['paper'],
        jarPath, dependencies: loadDocsDependencies(repoName) || repoConfig.dependencies || [],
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
