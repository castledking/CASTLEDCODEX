import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const projects = JSON.parse(readFileSync(new URL('./spigot-resource-ids.json', import.meta.url)));
const codeberg = 'https://codeberg.org/api/v1/repos/castledking/Axion';
const foundry = 'https://mc-foundry.com/api/v1/plugins/';
const agent = { 'User-Agent': 'CASTLEDCODEX-ReleaseBot/1.0 (https://codeberg.org/castledking/Axion)' };
const maxFile = 25_000_000;

async function readPublic(url, request) {
  const response = await request(url, { headers: agent, signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error('Codeberg returned HTTP ' + response.status);
  return response;
}

async function getRelease(tag, request) {
  const response = await readPublic(codeberg + '/releases/tags/' + tag, request);
  const release = await response.json();
  if (release.tag_name !== tag || release.draft || release.prerelease || !Array.isArray(release.assets)) {
    throw new Error('Expected a published stable Codeberg release for ' + tag);
  }
  return release;
}

async function getAsset(release, name, request) {
  const matches = release.assets.filter(asset => asset.name === name);
  const [asset] = matches;
  if (matches.length !== 1 || !(asset.size > 0 && asset.size <= maxFile) ||
      asset.browser_download_url !== 'https://codeberg.org/castledking/Axion/releases/download/' + release.tag_name + '/' + name) {
    throw new Error('Expected one Codeberg asset named ' + name);
  }
  const response = await readPublic(asset.browser_download_url, request);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (asset.size !== bytes.length) throw new Error('Incorrect size for ' + name);
  const digest = createHash('sha256').update(bytes).digest('hex');
  // Forgejo may supply the checksum only in the release's SHA256SUMS block.
  const checksums = (release.body || '').split(/\r?\n/).map(line => line.split(/\s+/))
    .filter(([hash, file]) => /^[0-9a-f]{64}$/i.test(hash) && file === name);
  if ((asset.digest && asset.digest !== 'sha256:' + digest) ||
      checksums.some(([hash]) => hash.toLowerCase() !== digest)) {
    throw new Error('Codeberg digest mismatch for ' + name);
  }
  return bytes;
}

// Only inspect the descriptors. Never run a downloaded jar in the publisher.
function checkJar(path, repo, label, version) {
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', env: { PATH: process.env.PATH } });
  unzip('-tqq', path);
  const read = entry => unzip('-p', path, entry);
  if (repo === 'Axion' && label === 'Fabric') {
    const mod = JSON.parse(read('fabric.mod.json'));
    if (mod.id === 'axion' && mod.version === version && mod.languageAdapters?.axion) return;
  } else if (repo === 'Axion' && label === 'NeoForge') {
    const toml = read('META-INF/neoforge.mods.toml');
    if (/^modId="axion"$/m.test(toml) && toml.match(/^version="([^"]+)"$/m)?.[1] === version &&
        /^\d+(?:\.\d+)+=mc\w+$/m.test(read('META-INF/axion-adapters.properties'))) return;
  } else {
    const meta = read('paper-plugin.yml');
    const expected = repo === 'AxionPaper' ? 'Axion' : 'CMB';
    if (meta.match(/^name:\s*([\w-]+)\s*$/m)?.[1] === expected &&
        meta.match(/^version:[ \t]*['"]?([\w.+-]+)['"]?[ \t]*$/m)?.[1] === version) return;
  }
  throw new Error('Wrong plugin, loader or version for ' + repo + ' ' + label);
}

export async function prepareRelease(env, request = fetch) {
  const { REPO_NAME: repo, VERSION: version, RELEASE_TAG: tag, NOTES_PATH: notes } = env;
  const config = projects[repo];
  if (!config?.foundry || !/^\d+(?:\.\d+)+$/.test(version) || tag !== 'v' + version) {
    throw new Error('Invalid MC Foundry project or release tag');
  }
  const changelog = readFileSync(notes, 'utf8').trim();
  if (!changelog) throw new Error('Release notes are empty');
  const cmb = repo === 'Cinchs_Missing_Blocks_Paperized';
  const release = cmb ? null : await getRelease(tag, request);
  const folder = mkdtempSync(join(tmpdir(), 'foundry-'));
  const files = [];
  try {
    for (const { name: pattern, label } of config.foundry.artifacts) {
      const name = pattern.replace('{version}', version);
      const bytes = cmb ? readFileSync(env.JAR_PATH) : await getAsset(release, name, request);
      if (!bytes.length || bytes.length > maxFile) throw new Error('Invalid jar size for ' + name);
      const path = join(folder, name);
      writeFileSync(path, bytes);
      checkJar(path, repo, label, version);
      files.push({ name, label, bytes, digest: createHash('sha256').update(bytes).digest('hex') });
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return { config, version, tag, changelog, files };
}

function uploadForm({ config, version, tag, changelog, files }) {
  const body = new FormData();
  const fields = {
    version, tag, changelog, channel: 'stable', prerelease: 'false', draft: 'false',
    loaders: config.loaders.join(','), mc_versions: config.game_versions.join(','),
  };
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  // The API takes one checksum. Labels follow artifact order, with the default file first.
  if (files.length === 1) body.append('sha256', files[0].digest);
  for (const { name, label, bytes } of files) {
    body.append('artifact', new Blob([bytes], { type: 'application/java-archive' }), name);
    body.append('label', label);
  }
  return body;
}

export async function publishRelease(env, request = fetch) {
  if (!['true', 'false'].includes(env.DRY_RUN)) throw new Error('Set DRY_RUN to true or false');
  const release = await prepareRelease(env, request);
  const { project_id: id, slug } = release.config.foundry;
  const body = uploadForm(release);
  for (const file of release.files) {
    console.log([slug, file.label, file.name, file.bytes.length + ' bytes', file.digest].join('  '));
  }
  if (env.DRY_RUN === 'true') return 'dry-run';

  const token = env.FOUNDRY_TOKEN?.trim();
  if (!token) throw new Error('Missing MC Foundry token for ' + slug);
  const options = { headers: { ...agent, Authorization: 'Bearer ' + token }, redirect: 'error' };
  const url = foundry + id;
  const info = await request(url, { ...options, signal: AbortSignal.timeout(30_000) });
  if (!info.ok) throw new Error('MC Foundry project lookup returned HTTP ' + info.status);
  const { plugin } = await info.json();
  if (plugin?.id !== id || plugin.slug !== slug) throw new Error('Wrong MC Foundry project for ' + slug);

  // A draft can already report current_version. Let the server check for duplicates atomically.
  const result = await request(url + '/versions', {
    ...options, method: 'POST', body, signal: AbortSignal.timeout(180_000),
  });
  const reply = await result.json().catch(() => null);
  if (result.status === 409 && reply?.error === 'version_exists') {
    console.log('::notice::MC Foundry already has ' + slug + ' ' + release.version + '. Existing files kept.');
    return 'existing';
  }
  if (!result.ok || !reply || reply.error || reply.success === false || reply.ok === false) {
    throw new Error('MC Foundry upload failed for ' + slug + ' (HTTP ' + result.status + ')');
  }
  console.log('MC Foundry accepted ' + slug + ' ' + release.version);
  return 'uploaded';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const status = await publishRelease(process.env);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'status=' + status + '\n');
  } catch (error) {
    console.error('MC Foundry:', error.message);
    process.exitCode = 1;
  }
}
