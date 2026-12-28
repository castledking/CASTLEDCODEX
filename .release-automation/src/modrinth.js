import { readFileSync, statSync } from 'fs';
import { resolve } from 'path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const API_BASE = 'https://api.modrinth.com/v3';

function log(...args) {
  console.log(`[${new Date().toISOString()}] [Modrinth]`, ...args);
}

// Labrinth only runs its loader/game-version rules while a version is created and its
// files are uploaded. Editing the version afterwards (`PATCH /version/{id}`) writes the
// `game_versions` field straight to the database, so a release can be created inside
// Fabric's upload-time floor and then widened to the full advertised range.
export async function editModrinthVersionGameVersions({ token, versionId, gameVersions }) {
  log(`Extending version ${versionId} to ${gameVersions.length} game versions`);

  const response = await fetch(`${API_BASE}/version/${versionId}`, {
    method: 'PATCH',
    headers: {
      'Authorization': token,
      'User-Agent': 'spigot-release-automation/1.0',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ game_versions: gameVersions }),
  });

  const responseText = await response.text();

  if (!response.ok) {
    let detail = responseText;
    try {
      const parsed = JSON.parse(responseText);
      detail = parsed.description || parsed.error || responseText;
    } catch {}
    if (response.status === 401 || response.status === 403) {
      detail = `${detail} (the Modrinth token needs the VERSION_WRITE scope to widen an existing version)`;
    }
    throw new Error(`Modrinth API ${response.status}: ${detail}`);
  }

  log(`Version ${versionId} now lists ${gameVersions.length} game versions`);
}

// A release config can name its project by slug alone, before anyone has copied the project's
// ID into it. Creating a version needs the ID, so it is looked up. The token goes along so a
// draft project, which anonymous requests cannot see, still resolves.
export async function resolveModrinthProjectId({ token, slug }) {
  const response = await fetch(`${API_BASE}/project/${encodeURIComponent(slug)}`, {
    headers: {
      'Authorization': token,
      'User-Agent': 'spigot-release-automation/1.0',
    },
  });

  if (response.status === 404) {
    throw new Error(`Modrinth project "${slug}" does not exist or the token cannot see it; create the project first`);
  }
  if (!response.ok) {
    throw new Error(`Modrinth API ${response.status} while looking up project "${slug}"`);
  }

  const project = await response.json();
  log(`Project "${slug}" is ${project.id}`);
  return project.id;
}

export async function releaseToModrinth({
  token,
  projectId,
  version,
  name,
  changelogMd,
  gameVersions,
  loaders,
  jarPath,
  jarPaths,
  fileTypes = {},
  dependencies = [],
  environment,
  versionType = 'release',
  featured = false,
  status = 'listed',
  exactListing = false,
  downloadFilename,
}) {
  const files = jarPaths ? (Array.isArray(jarPaths) ? jarPaths : [jarPaths]) : (jarPath ? [jarPath] : []);
  if (!files.length) throw new Error('No jar files provided');

  if (downloadFilename && (files.length !== 1 || !/^[a-zA-Z0-9._+-]+\.jar$/.test(downloadFilename))) {
    throw new Error('A download filename requires exactly one JAR and a plain .jar filename');
  }
  const filename = file => downloadFilename || file.split('/').pop() || `${version}.jar`;

  // A platform may have succeeded before another platform failed. Authenticate the lookup
  // so draft projects work, and only reuse a completed upload when the files really match.
  const lookup = await fetch(`${API_BASE}/project/${encodeURIComponent(projectId)}/version/${encodeURIComponent(version)}`, {
    headers: { Authorization: token, 'User-Agent': 'spigot-release-automation/1.0' },
  });
  if (lookup.ok) {
    const existing = await lookup.json();
    const sameLoaders = existing.loaders?.length === loaders.length
      && loaders.every(loader => existing.loaders.includes(loader));
    const sameTargets = gameVersions.every(target => existing.game_versions?.includes(target));
    const sameFiles = existing.files?.length === files.length && files.every((file, index) => {
      const hash = createHash('sha512').update(readFileSync(file)).digest('hex');
      return existing.files.some(remote => remote.filename === filename(file)
        && remote.hashes?.sha512 === hash && (index === 0 ? remote.primary === true : !remote.primary));
    });
    // Modrinth returns dependencies in arbitrary order, with absent fields set to null.
    const dependencyKeys = deps => deps.map(d =>
      JSON.stringify([d.project_id, d.dependency_type, d.version_id ?? null, d.file_name ?? null])).sort();
    if ((exactListing && (existing.name !== name || existing.game_versions?.length !== gameVersions.length
          || !isDeepStrictEqual(dependencyKeys(existing.dependencies ?? []), dependencyKeys(dependencies))))
        || existing.version_number !== version || !sameLoaders || !sameTargets || !sameFiles
        || existing.version_type !== versionType || existing.status !== status
        || (environment && existing.environment !== environment)) {
      throw new Error(`Version ${version} already exists with different files or release metadata; refusing to upload a duplicate`);
    }
    log(`Reusing existing version ${existing.id} (${version}); files and metadata match`);
    return existing;
  }
  if (lookup.status !== 404) {
    throw new Error(`Modrinth API ${lookup.status} during version lookup for ${version}`);
  }

  log(`Creating version ${version} for project ${projectId}`);
  log(`Game versions: ${gameVersions.join(', ')}`);
  log(`Loaders: ${loaders.join(', ')}`);
  if (environment) log(`Environment: ${environment}`);
  log(`Files: ${files.join(', ')}`);

  const file_parts = files.map((_, i) => `file${i}`);
  const file_types = Object.fromEntries(file_parts.map((part, i) => {
    const fileName = filename(files[i]);
    return [part, fileTypes[part] ?? fileTypes[fileName] ?? null];
  }));

  const metadata = {
    name: name || version,
    project_id: projectId,
    version_number: version,
    changelog: changelogMd || '',
    game_versions: gameVersions,
    version_type: versionType,
    loaders: loaders,
    featured: featured,
    status: status,
    file_parts: file_parts,
    file_types: file_types,
    primary_file: file_parts[0],
    dependencies: dependencies,
  };

  if (environment) {
    metadata.environment = environment;
  }

  const metadataJson = JSON.stringify(metadata);

  const boundary = `----WebKitFormBoundary${Math.random().toString(36).slice(2, 10)}`;
  const encoder = new TextEncoder();
  const chunks = [];

  // metadata part
  chunks.push(encoder.encode(`--${boundary}\r\n`));
  chunks.push(encoder.encode('Content-Disposition: form-data; name="data"\r\n'));
  chunks.push(encoder.encode('Content-Type: application/json\r\n\r\n'));
  chunks.push(encoder.encode(metadataJson));
  chunks.push(encoder.encode('\r\n'));

  // file parts
  for (let i = 0; i < files.length; i++) {
    const filePath = files[i];
    const jarBytes = readFileSync(filePath);
    const jarName = filename(filePath);
    chunks.push(encoder.encode(`--${boundary}\r\n`));
    chunks.push(encoder.encode(`Content-Disposition: form-data; name="file${i}"; filename="${jarName}"\r\n`));
    chunks.push(encoder.encode('Content-Type: application/java-archive\r\n\r\n'));
    chunks.push(jarBytes);
    chunks.push(encoder.encode('\r\n'));
  }

  // end boundary
  chunks.push(encoder.encode(`--${boundary}--\r\n`));

  // Combine all chunks
  const bodyLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const body = new Uint8Array(bodyLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  log(`Request body size: ${(bodyLength / 1024 / 1024).toFixed(2)} MB`);

  const response = await fetch(`${API_BASE}/version`, {
    method: 'POST',
    headers: {
      'Authorization': token,
      'User-Agent': 'spigot-release-automation/1.0',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(bodyLength),
    },
    body: body,
  });

  const responseText = await response.text();

  if (!response.ok) {
    let detail = responseText;
    try {
      const parsed = JSON.parse(responseText);
      detail = parsed.description || parsed.error || responseText;
    } catch {}
    throw new Error(`Modrinth API ${response.status}: ${detail}`);
  }

  const result = JSON.parse(responseText);
  log(`Version created: ${result.id} (${result.version_number})`);
  return result;
}
