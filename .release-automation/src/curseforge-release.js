import { existsSync, readFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { basename } from 'node:path';
import { gp3dProjects, splitGP3D, verifyGP3D } from './gp3d-release.js';

const API_BASE = 'https://minecraft.curseforge.com/api';

function log(...args) {
  console.log(`[${new Date().toISOString()}] [CurseForge]`, ...args);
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

function releaseTypeFor(version) {
  const normalized = version.toLowerCase();
  if (normalized.includes('alpha')) return 'alpha';
  if (normalized.includes('beta')) return 'beta';
  return env('CURSEFORGE_RELEASE_TYPE', 'release');
}

function releaseNotesFor(version) {
  const notesPath = `/tmp/release-notes/v${version}.md`;
  if (!existsSync(notesPath)) {
    return `Version ${version}`;
  }

  const content = readFileSync(notesPath, 'utf-8').replace(/\r\n/g, '\n');
  return content.trim() || `Version ${version}`;
}

function normalizeVersionKey(value) {
  return value.trim().toLowerCase();
}

function slugFor(value) {
  return normalizeVersionKey(value)
    .replace(/\./g, '-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function fetchGameVersions(token) {
  const response = await fetch(`${API_BASE}/game/versions`, {
    headers: {
      'X-Api-Token': token,
      'User-Agent': 'GriefPrevention3DReleaseBot/1.0',
    },
  });
  const responseText = await response.text();
  if (!response.ok) {
    throw new Error(`Game versions API ${response.status}: ${responseText}`);
  }

  const parsed = JSON.parse(responseText);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.data)) return parsed.data;
  if (Array.isArray(parsed.versions)) return parsed.versions;
  throw new Error('Game versions API returned an unrecognized response shape');
}

function gameVersionTypeId(version) {
  return version.gameVersionTypeID ?? version.gameVersionTypeId;
}

// GP3D's CurseForge project is in Bukkit Plugins. Never substitute a Mods ID,
// snapshot, nearby patch or CraftBukkit revision for a missing release tag.
export function gp3dBukkitTags(games, catalog) {
  const available = new Map(catalog.filter(v => v?.name && v.id != null && Number(gameVersionTypeId(v)) === 1)
    .map(v => [normalizeVersionKey(v.name), v.name]));
  const tags = [];
  const missing = [];
  for (const game of games) {
    if (game === '1.5' || game === '1.5.0') throw new Error('GP3D excludes Bukkit 1.5.0');
    const alias = game === '1.0' ? '1.0.0' : game.replace(/^b(?=\d)/, 'beta ');
    const name = available.get(game) || available.get(alias);
    if (name) tags.push(name);
    else missing.push(game);
  }
  if (!tags.length) throw new Error('No matching GP3D Bukkit versions in the CurseForge catalog');
  if (missing.length) log('Unavailable Bukkit labels: ' + missing.join(', '));
  return tags;
}

export function resolveGameVersionIds(
  availableVersions,
  configuredVersions,
  allowedTypeIds = [],
  excludedTypeIds = [],
) {
  const allowedTypes = new Set(allowedTypeIds.map(Number));
  const excludedTypes = new Set(excludedTypeIds.map(Number));
  const selections = [];
  const missing = [];
  for (const versionName of configuredVersions) {
    const key = normalizeVersionKey(versionName);
    const slug = slugFor(versionName);
    const candidates = availableVersions.filter(version =>
      version &&
      version.id !== undefined &&
      (!allowedTypes.size || allowedTypes.has(Number(gameVersionTypeId(version)))) &&
      !excludedTypes.has(Number(gameVersionTypeId(version))) &&
      (
        (version.name && normalizeVersionKey(version.name) === key) ||
        (version.slug && normalizeVersionKey(version.slug) === slug)
      )
    );

    if (!candidates.length) {
      missing.push(versionName);
    } else {
      selections.push({
        name: versionName,
        candidates,
        index: 0,
      });
    }
  }

  if (missing.length) {
    const typeParts = [];
    if (allowedTypes.size) {
      typeParts.push(`allowed game version type IDs: ${[...allowedTypes].join(', ')}`);
    }
    if (excludedTypes.size) {
      typeParts.push(`excluded game version type IDs: ${[...excludedTypes].join(', ')}`);
    }
    const typeSuffix = typeParts.length ? ` with ${typeParts.join(' and ')}` : '';
    throw new Error(`Could not resolve CurseForge game version IDs for: ${missing.join(', ')}${typeSuffix}`);
  }

  return selectedGameVersionState(selections);
}

function selectedGameVersionState(selections) {
  const ids = [];
  const resolved = [];

  for (const selection of selections) {
    const version = selection.candidates[selection.index];
    if (!version || ids.includes(version.id)) continue;

    ids.push(version.id);
    const candidateCount = selection.candidates.length;
    resolved.push(
      `${selection.name}=${version.id}:${gameVersionTypeId(version) ?? 'unknown'}:${selection.index + 1}/${candidateCount}`
    );
  }

  return { ids, resolved, selections };
}

function replaceInvalidGameVersion(selections, invalidId) {
  const selected = selections.find(selection => selection.candidates[selection.index]?.id === invalidId);
  if (!selected) {
    return false;
  }

  selected.index += 1;
  if (selected.index < selected.candidates.length) {
    const replacement = selected.candidates[selected.index];
    log(
      `CurseForge rejected ${selected.name} ID ${invalidId}; trying alternate ID ${replacement.id}` +
      ` (${selected.index + 1}/${selected.candidates.length})`
    );
  } else {
    log(`CurseForge rejected ${selected.name} ID ${invalidId}; no alternate IDs remain, dropping this version`);
  }

  return true;
}

function invalidGameVersionId(error) {
  const match = String(error.message || error).match(/Invalid game version ID:\s*(\d+)/i);
  return match ? Number(match[1]) : null;
}

async function uploadWithInvalidVersionRetry({ token, projectId, metadata, jarPath }) {
  const rejected = [];
  const selections = metadata.gameVersionSelections;

  while (true) {
    const state = selectedGameVersionState(selections);
    if (!state.ids.length) {
      break;
    }

    log(`Trying CurseForge game versions: ${state.resolved.join(', ')}`);
    try {
      return await uploadToCurseForge({
        token,
        projectId,
        metadata: {
          ...metadata,
          gameVersionSelections: undefined,
          gameVersions: state.ids,
        },
        jarPath,
      });
    } catch (error) {
      const badId = invalidGameVersionId(error);
      if (badId == null || !state.ids.includes(badId)) {
        throw error;
      }

      rejected.push(badId);
      replaceInvalidGameVersion(selections, badId);
    }
  }

  throw new Error(`CurseForge rejected every resolved game version ID: ${rejected.join(', ')}`);
}

function buildMultipartBody(metadata, jarPath) {
  const boundary = `----GP3DCurseForge${Math.random().toString(36).slice(2, 10)}`;
  const encoder = new TextEncoder();
  const chunks = [];
  const jarBytes = readFileSync(jarPath);
  const jarName = jarPath.split('/').pop() || 'GriefPrevention3D.jar';

  chunks.push(encoder.encode(`--${boundary}\r\n`));
  chunks.push(encoder.encode('Content-Disposition: form-data; name="metadata"\r\n'));
  chunks.push(encoder.encode('Content-Type: application/json\r\n\r\n'));
  chunks.push(encoder.encode(JSON.stringify(metadata)));
  chunks.push(encoder.encode('\r\n'));

  chunks.push(encoder.encode(`--${boundary}\r\n`));
  chunks.push(encoder.encode(`Content-Disposition: form-data; name="file"; filename="${jarName}"\r\n`));
  chunks.push(encoder.encode('Content-Type: application/java-archive\r\n\r\n'));
  chunks.push(jarBytes);
  chunks.push(encoder.encode('\r\n'));

  chunks.push(encoder.encode(`--${boundary}--\r\n`));

  const bodyLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const body = new Uint8Array(bodyLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { body, boundary, bodyLength };
}

async function uploadToCurseForge({ token, projectId, metadata, jarPath }) {
  const { body, boundary, bodyLength } = buildMultipartBody(metadata, jarPath);

  log(`Uploading ${jarPath} to project ${projectId}`);
  log(`Request body size: ${(bodyLength / 1024 / 1024).toFixed(2)} MB`);

  const response = await fetch(`${API_BASE}/projects/${projectId}/upload-file`, {
    method: 'POST',
    headers: {
      'X-Api-Token': token,
      'User-Agent': 'GriefPrevention3DReleaseBot/1.0',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(bodyLength),
    },
    body,
  });
  const responseText = await response.text();

  if (!response.ok) {
    let detail = responseText;
    try {
      const parsed = JSON.parse(responseText);
      detail = parsed.error || parsed.message || parsed.description || responseText;
    } catch {}
    throw new Error(`CurseForge upload API ${response.status}: ${detail}`);
  }

  return JSON.parse(responseText);
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replaceAll('*', '.*')}$`);
}

function filterJarPaths(paths, pattern, version) {
  if (!pattern) return paths;
  const resolvedPattern = pattern.replace(/\{version\}/g, version);
  const matcher = globToRegExp(resolvedPattern);
  return paths.filter((path) => {
    const fileName = path.split('/').pop() || path;
    return matcher.test(fileName) || matcher.test(path);
  });
}

export function planFileUploads(curseforge, availableVersions, jars, version, skipAssets = []) {
  const remainingSkips = new Set(skipAssets);
  const uploads = [];
  for (const file of curseforge.files) {
    const label = file.label || file.asset_pattern;
    const matches = file.asset_pattern ? filterJarPaths(jars, file.asset_pattern, version) : [];
    if (matches.length !== 1) {
      throw new Error(`${label}: expected one JAR matching ${file.asset_pattern}, found ${matches.length}`);
    }
    const jarPath = matches[0];
    const filename = jarPath.split('/').pop();
    if (remainingSkips.delete(filename)) {
      log(`Skipping previously uploaded CurseForge asset: ${filename}`);
      continue;
    }
    // Modloader and environment selectors also use entries from the game's versions catalog.
    const configuredVersions = [
      ...(file.game_versions || []),
      ...(file.loaders || curseforge.loaders || []),
      ...(file.environments || curseforge.environments || []),
    ];
    // Additional Files inherit their parent. CurseForge rejects gameVersions alongside parentFileID.
    if (file.parent_file_id !== undefined) {
      if (!Number.isSafeInteger(file.parent_file_id) || file.parent_file_id < 1 || configuredVersions.length) {
        throw new Error(`${label}: an Additional File needs a positive parent_file_id and no version, loader or environment tags`);
      }
      uploads.push({ file, label, jarPath, parentFileID: file.parent_file_id });
      continue;
    }
    try {
      const resolved = resolveGameVersionIds(availableVersions, configuredVersions,
        curseforge.game_version_type_ids || [], curseforge.excluded_game_version_type_ids || []);
      uploads.push({ file, label, jarPath, resolved });
    } catch (error) {
      throw new Error(`${label}: ${error.message}`, { cause: error });
    }
  }
  if (remainingSkips.size) {
    throw new Error(`Unknown CurseForge assets to skip: ${[...remainingSkips].join(', ')}`);
  }
  return uploads;
}

// Only the Bukkit build can own Bukkit game tags. Additional Files have their
// own download and description but must omit gameVersions in the upload API.
async function publishGP3D({ repoConfig, version, catalog, token, projectId, changelog, dryRun, skipAssets }) {
  const projects = gp3dProjects(repoConfig, version);
  const jars = env('JAR_PATHS').split(',');
  verifyGP3D(env('GP3D_RELEASE_MANIFEST'), version, projects, jars);
  const bukkit = projects.find(p => p.loaders.includes('bukkit'));
  const bukkitOnly = env('GP3D_CURSEFORGE_BUKKIT_ONLY', 'false') === 'true';
  if (bukkitOnly && (skipAssets.length || env('GP3D_CURSEFORGE_PARENT_ID', ''))) {
    throw new Error('Bukkit-only publishing cannot be combined with an Additional Files retry');
  }
  const games = gp3dBukkitTags(bukkit.game_versions, catalog);
  const resolved = resolveGameVersionIds(catalog, games, [1]);
  const uploads = (bukkitOnly ? [bukkit] : projects).map(p => ({
    project: p, jarPath: jars.find(file => basename(file) === p.asset_pattern),
  }));
  const skip = new Set(skipAssets);
  let parentId = Number(env('GP3D_CURSEFORGE_PARENT_ID', '0'));
  if (!Number.isSafeInteger(parentId) || parentId < 0 ||
      skipAssets.some(name => !projects.some(p => p !== bukkit && p.asset_pattern === name)) ||
      (skip.size && !parentId)) {
    throw new Error('GP3D retries require the existing Bukkit file ID and valid additional filenames');
  }
  for (const { project, jarPath } of uploads) {
    const main = project === bukkit;
    if ((main && parentId) || skip.has(project.asset_pattern)) continue;
    const metadata = {
      displayName: project.name, releaseType: project.version_type, changelogType: 'markdown',
      changelog: '**' + project.name + ' · Dedicated server only**\n\n' +
        'Minecraft ' + project.game_versions.join(', ') + '\n\n' + changelog,
      ...(main ? { gameVersions: resolved.ids, gameVersionSelections: resolved.selections } : { parentFileID: parentId }),
    };
    log(`--- ${project.name} (${basename(jarPath)}) ---`);
    if (main) log('Resolved Bukkit versions: ' + resolved.resolved.join(', '));
    if (dryRun) {
      log('DRY RUN - ' + (main ? 'Bukkit primary' : 'Additional File under ' + (parentId || bukkit.name)));
      continue;
    }
    if (!main && !parentId) throw new Error('Missing GP3D Bukkit file ID');
    const upload = main ? uploadWithInvalidVersionRetry : uploadToCurseForge;
    const result = await upload({ token, projectId, metadata, jarPath });
    if (!Number.isSafeInteger(result.id) || result.id < 1) throw new Error('Missing CurseForge upload ID');
    if (main) parentId = result.id;
    log(`CurseForge upload complete: ${project.name} file id ${result.id}`);
  }
}

async function main() {
  log('=== CurseForge Release ===');

  const token = env('CURSEFORGE_API_TOKEN');
  const repoName = env('REPO_NAME');
  const version = env('VERSION');
  const dryRun = env('DRY_RUN', 'false') === 'true';
  const skipAssets = env('CURSEFORGE_SKIP_ASSETS', '').split(',').map(name => name.trim()).filter(Boolean);

  const repoConfig = loadRepoConfig(repoName);
  const curseforge = repoConfig && repoConfig.curseforge;
  if (!curseforge) {
    log(`No CurseForge config for ${repoName}, skipping`);
    return;
  }

  // A project that is configured before its CurseForge listing exists has a null project_id.
  // String(null) would send "null" and fail with an unhelpful API error, so say what is missing.
  if (!curseforge.project_id && !process.env.CURSEFORGE_PROJECT_ID) {
    die(`No CurseForge project_id for ${repoName}; set curseforge.project_id in spigot-resource-ids.json`);
  }
  const projectId = env('CURSEFORGE_PROJECT_ID', String(curseforge.project_id));
  const gameVersionTypeIds = curseforge.game_version_type_ids || [];
  // CurseForge publishes the same Minecraft version name under a separate ID per
  // project family. Type 1 is the Bukkit-plugin namespace, so a Mods project has to
  // exclude it or every ID it sends is rejected as invalid.
  const excludedGameVersionTypeIds = curseforge.excluded_game_version_type_ids || [];
  const additionalOnly = Array.isArray(curseforge.files) && curseforge.files.every(file => file.parent_file_id !== undefined);
  const availableVersions = additionalOnly ? [] : await fetchGameVersions(token);

  const displayVersion = version.startsWith('v') ? version : `v${version}`;
  const changelog = releaseNotesFor(version);

  if (splitGP3D(repoName, version)) {
    return publishGP3D({ repoConfig, version, catalog: availableVersions, token, projectId,
      changelog, dryRun, skipAssets });
  }

  if (curseforge.files && Array.isArray(curseforge.files)) {
    const jarsFromEnv = env('JAR_PATHS', '');
    const envJars = jarsFromEnv.split(',').filter(p => p && existsSync(p));
    const allErrors = [];

    // Resolve every file before uploading the first one, so a bad catalog entry cannot leave a partial release.
    const uploads = planFileUploads(curseforge, availableVersions, envJars, version, skipAssets);
    for (const { file, label, jarPath, resolved, parentFileID } of uploads) {
      const metadata = {
        changelog,
        changelogType: 'markdown',
        displayName: file.name
          ? file.name.replaceAll('{version}', version)
          : repoName === 'Allium' ? `${label} ${displayVersion}` : `${repoName} ${displayVersion}`,
        ...(parentFileID ? { parentFileID } : { gameVersions: resolved.ids, gameVersionSelections: resolved.selections }),
        releaseType: releaseTypeFor(version),
      };

      if (file.relations) {
        metadata.relations = file.relations;
      } else if (curseforge.relations) {
        metadata.relations = curseforge.relations;
      }

      log(`--- ${label} ---`);
      if (parentFileID) {
        log(`Additional File for parent ${parentFileID}`);
      } else {
        log(`Resolved ${resolved.ids.length} CurseForge game version IDs`);
        log(`Resolved versions: ${resolved.resolved.join(', ')}`);
      }
      log(`Release type: ${metadata.releaseType}`);

      if (dryRun) {
        log('DRY RUN - skipping CurseForge submission');
        log(JSON.stringify({ ...metadata, gameVersionSelections: undefined }, null, 2));
        continue;
      }

      try {
        const upload = parentFileID ? uploadToCurseForge : uploadWithInvalidVersionRetry;
        const result = await upload({ token, projectId, metadata, jarPath });
        log(`CurseForge upload complete: file id ${result.id}`);
      } catch (err) {
        allErrors.push(`${label}: ${err.message}`);
      }
    }

    if (allErrors.length) die(allErrors.join('; '));
  } else {
    const jarPath = env('JAR_PATH');
    if (skipAssets.length) {
      if (skipAssets.length !== 1 || skipAssets[0] !== jarPath.split('/').pop()) {
        throw new Error(`Unknown CurseForge assets to skip: ${skipAssets.join(', ')}`);
      }
      log(`Skipping previously uploaded CurseForge asset: ${skipAssets[0]}`);
      return;
    }
    if (!jarPath || !existsSync(jarPath)) {
      log(`JAR not found at ${jarPath}, skipping CurseForge release`);
      return;
    }

    const configuredVersions = [
      ...(curseforge.game_versions || []),
      ...(curseforge.loaders || []),
      ...(curseforge.environments || []),
    ];
    const resolvedGameVersions = resolveGameVersionIds(
      availableVersions,
      configuredVersions,
      gameVersionTypeIds,
      excludedGameVersionTypeIds,
    );
    const gameVersions = resolvedGameVersions.ids;

    const metadata = {
      changelog,
      changelogType: 'markdown',
      displayName: `${repoName} ${displayVersion}`,
      gameVersions,
      gameVersionSelections: resolvedGameVersions.selections,
      releaseType: releaseTypeFor(version),
    };

    if (curseforge.relations) {
      metadata.relations = curseforge.relations;
    }

    if (gameVersionTypeIds.length) {
      log(`Restricted game versions to CurseForge type IDs: ${gameVersionTypeIds.join(', ')}`);
    }
    log(`Resolved ${gameVersions.length} CurseForge game version IDs`);
    log(`Resolved versions: ${resolvedGameVersions.resolved.join(', ')}`);
    log(`Release type: ${metadata.releaseType}`);

    if (dryRun) {
      log('DRY RUN - skipping CurseForge submission');
      log(JSON.stringify({ ...metadata, gameVersionSelections: undefined }, null, 2));
      return;
    }

    const result = await uploadWithInvalidVersionRetry({ token, projectId, metadata, jarPath });
    log(`CurseForge upload complete: file id ${result.id}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => die(err.message));
}
