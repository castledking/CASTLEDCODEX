import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "fs";
import { hasAlliumLegacyJar, isLegacyBukkitVersion } from "./allium-bukkit-artifacts.js";
import { gp3dProjects, splitGP3D } from "./gp3d-release.js";

const API_BASE = "https://hangar.papermc.io/api";

function log(...args) {
  console.log(`[${new Date().toISOString()}] [Hangar]`, ...args);
}

function die(...args) {
  console.error(`[${new Date().toISOString()}] FATAL:`, ...args);
  process.exit(1);
}

function env(key, fallback) {
  const val = process.env[key];
  if (val === undefined || val === "") {
    if (fallback !== undefined) return fallback;
    die(`Missing env var: ${key}`);
  }
  return val;
}

function loadRepoConfig(repoName) {
  const configPath = new URL("spigot-resource-ids.json", import.meta.url);
  const config = JSON.parse(readFileSync(configPath, "utf-8"));
  return config[repoName] || null;
}

function releaseNotesFor(version) {
  const notesPath = `/tmp/release-notes/v${version}.md`;
  if (!existsSync(notesPath)) {
    return `Version ${version}`;
  }

  const content = readFileSync(notesPath, "utf-8").replace(/\r\n/g, "\n");
  const lines = content.split("\n");
  return lines.slice(1).join("\n").trim() || `Version ${version}`;
}

async function authenticateWithApiKey(apiKey) {
  log("Authenticating with Hangar API key...");

  const maxRetries = 3;
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(
        `${API_BASE}/v1/authenticate?apiKey=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: {
            "User-Agent": "CASTLEDCODEX-ReleaseBot/1.0",
          },
        },
      );

      if (response.ok) {
        const data = await response.json();
        return data.token;
      }

      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        const error = new Error(`Hangar rejected authentication (HTTP ${response.status}). Check HANGAR_API_KEY.`);
        error.permanent = true;
        throw error;
      }
      const text = await response.text();
      if (response.status >= 500 && attempt < maxRetries) {
        log(`Hangar auth returned HTTP ${response.status}. Retrying in ${attempt * 3}s...`);
        await new Promise((r) => setTimeout(r, attempt * 3000));
        continue;
      }
      throw new Error(`Authentication failed: ${response.status} ${text}`);
    } catch (err) {
      if (err.permanent) throw err;
      lastError = err;
      if (attempt < maxRetries) {
        log(`Auth attempt ${attempt} failed: ${err.message}. Retrying in ${attempt * 3}s...`);
        await new Promise((r) => setTimeout(r, attempt * 3000));
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

const FALLBACK_PAPER_VERSIONS = [
  "1.20",
  "1.20.1",
  "1.20.2",
  "1.20.3",
  "1.20.4",
  "1.20.5",
  "1.20.6",
  "1.21",
  "1.21.1",
  "1.21.2",
  "1.21.3",
  "1.21.4",
  "1.21.5",
  "1.21.6",
  "1.21.7",
  "1.21.8",
  "1.21.9",
  "1.21.10",
  "1.21.11",
  "26.1",
  "26.1.1",
  "26.1.2",
  "26.2",
  "26.3",
];

async function fetchPaperVersions(session) {
  const resp = await fetch(`${API_BASE}/v1/platforms/PAPER/versions`, {
    headers: {
      "User-Agent": "CASTLEDCODEX-ReleaseBot/1.0",
    },
  });
  if (!resp.ok) {
    log(`Could not fetch PAPER versions (${resp.status}), using full version list`);
    return null;
  }
  const data = await resp.json();
  const valid = new Set();
  for (const entry of data) {
    valid.add(entry.version);
    if (entry.subVersions) {
      for (const sv of entry.subVersions) {
        valid.add(sv);
      }
    }
  }
  return valid;
}

function intersectVersions(desired, valid) {
  if (!valid) return desired;
  const filtered = desired.filter((v) => valid.has(v));
  log(
    `Platform versions: ${filtered.length}/${desired.length} available on Hangar`,
  );
  return filtered;
}

// A Hangar release must keep pointing at the same Bukkit build after the next update.
async function modrinthDownload(project, jarPath) {
  const { project_id: id, version_number: number } = project;
  const response = await fetch(
    `https://api.modrinth.com/v3/project/${encodeURIComponent(id)}/version/${encodeURIComponent(number)}`,
    { headers: { "User-Agent": "CASTLEDCODEX-ReleaseBot/1.0" } },
  );
  if (!response.ok) {
    throw new Error(`Cannot verify Modrinth ${number} (HTTP ${response.status}). Publish it before Hangar.`);
  }
  const release = await response.json();
  const file = release.files?.find(entry => entry.primary);
  if (release.project_id !== id || release.version_number !== number ||
      release.status !== "listed" || release.version_type !== project.version_type ||
      !release.loaders?.includes("paper") || release.files?.length !== 1 ||
      file?.filename !== project.download_filename || !file.url ||
      new URL(file.url).origin !== "https://cdn.modrinth.com") {
    throw new Error(`Expected the public Modrinth Bukkit download for ${number}`);
  }
  const hash = createHash("sha512").update(readFileSync(jarPath)).digest("hex");
  if (file.hashes?.sha512 !== hash) {
    throw new Error(`Modrinth ${number} does not match the staged Bukkit JAR`);
  }
  log(`Verified Modrinth ${number}: ${file.url}`);
  return file.url;
}

async function createVersion(
  session,
  projectId,
  version,
  download,
  changelog,
  channel,
  desiredPaperVersions = FALLBACK_PAPER_VERSIONS,
) {
  log(
    `Creating version ${version} for project ${projectId} on channel ${channel}...`,
  );

  const boundary = `----Hangar${Math.random().toString(36).slice(2, 10)}`;
  const encoder = new TextEncoder();
  const chunks = [];

  const validVersions = await fetchPaperVersions(session);
  const paperVersions = intersectVersions(desiredPaperVersions, validVersions);

  // Build multipart form data with version upload info
  // See: https://hangar.papermc.io/api-docs
  const versionUpload = {
    version,
    description: changelog,
    channel,
    platformDependencies: {
      PAPER: paperVersions,
    },
    pluginDependencies: {},
    files: [{ platforms: ["PAPER"], externalUrl: download.externalUrl ?? null }],
  };

  chunks.push(encoder.encode(`--${boundary}\r\n`));
  chunks.push(
    encoder.encode('Content-Disposition: form-data; name="versionUpload"\r\n'),
  );
  chunks.push(encoder.encode("Content-Type: application/json\r\n\r\n"));
  chunks.push(encoder.encode(JSON.stringify(versionUpload)));
  chunks.push(encoder.encode("\r\n"));

  if (download.jarPath) {
    const jarName = download.jarPath.split("/").pop() || "plugin.jar";
    chunks.push(encoder.encode(`--${boundary}\r\n`));
    chunks.push(
      encoder.encode(
        `Content-Disposition: form-data; name="files"; filename="${jarName}"\r\n`,
      ),
    );
    chunks.push(encoder.encode("Content-Type: application/java-archive\r\n\r\n"));
    chunks.push(readFileSync(download.jarPath));
    chunks.push(encoder.encode("\r\n"));
  }

  chunks.push(encoder.encode(`--${boundary}--\r\n`));

  const bodyLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const body = new Uint8Array(bodyLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const maxRetries = 3;
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    log(`Uploading version to Hangar (attempt ${attempt}/${maxRetries})...`);
    try {
      const response = await fetch(`${API_BASE}/v1/projects/${projectId}/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session}`,
          "User-Agent": "CASTLEDCODEX-ReleaseBot/1.0",
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(bodyLength),
        },
        body,
      });

      if (response.ok) {
        return await response.json();
      }

      const text = await response.text();
      if (response.status >= 500 && attempt < maxRetries) {
        log(`Hangar returned HTTP ${response.status} (bad gateway / server error). Retrying in ${attempt * 5}s...`);
        await new Promise((r) => setTimeout(r, attempt * 5000));
        continue;
      }
      throw new Error(`Version creation failed: ${response.status} ${text}`);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && (err.message.includes("502") || err.message.includes("503") || err.message.includes("504") || err.name === "FetchError")) {
        log(`Upload attempt ${attempt} failed: ${err.message}. Retrying in ${attempt * 5}s...`);
        await new Promise((r) => setTimeout(r, attempt * 5000));
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

async function ensureFoliaTag(session, projectId) {
  try {
    const resp = await fetch(
      `${API_BASE}/internal/projects/project/${projectId}`,
      {
        headers: {
          Authorization: `Bearer ${session}`,
          "User-Agent": "CASTLEDCODEX-ReleaseBot/1.0",
        },
      },
    );
    if (!resp.ok) {
      log(`Could not fetch project ${projectId} (${resp.status}), skipping Folia tag check`);
      return;
    }
    const project = await resp.json();
    const tags = project.settings?.tags || [];
    if (tags.includes("SUPPORTS_FOLIA")) {
      log("Project already has SUPPORTS_FOLIA tag");
      return;
    }

    log("Adding SUPPORTS_FOLIA tag to project...");
    const settingsForm = {
      settings: {
        links: project.settings.links || [],
        tags: [...tags, "SUPPORTS_FOLIA"],
        license: project.settings.license || { name: "", url: "" },
        keywords: project.settings.keywords || [],
        sponsors: project.settings.sponsors || "",
      },
      category: project.category,
      description: project.description,
    };

    const saveResp = await fetch(
      `${API_BASE}/internal/projects/project/${projectId}/settings`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session}`,
          "User-Agent": "CASTLEDCODEX-ReleaseBot/1.0",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(settingsForm),
      },
    );
    if (!saveResp.ok) {
      const text = await saveResp.text();
      log(`Failed to save SUPPORTS_FOLIA tag: ${saveResp.status} ${text}`);
      return;
    }
    log("SUPPORTS_FOLIA tag added successfully");
  } catch (err) {
    log(`Error ensuring Folia tag: ${err.message}`);
  }
}

async function main() {
  log("=== Hangar Release ===");

  const apiKey = env("HANGAR_API_KEY").trim();
  if (!apiKey) die("Empty HANGAR_API_KEY");
  const repoName = env("REPO_NAME");
  const version = env("VERSION");
  const jarPath = env("JAR_PATH");
  const dryRun = env("DRY_RUN", "false") === "true";
  const split = splitGP3D(repoName, version);

  if (!existsSync(jarPath)) {
    if (split) die(`Missing staged Bukkit JAR for Modrinth verification: ${jarPath}`);
    log(`JAR not found at ${jarPath}, skipping Hangar release`);
    return;
  }

  const repoConfig = loadRepoConfig(repoName);
  const hangar = repoConfig && repoConfig.hangar;
  if (!hangar) {
    log(`No Hangar config for ${repoName}, skipping`);
    return;
  }

  const projectId = hangar.project_id;
  const channel = hangar.channel || "Release";
  const changelog = releaseNotesFor(version);
  const bukkit = split
    ? gp3dProjects(repoConfig, version).find(p => p.loaders.includes("paper"))
    : null;
  if (split && !bukkit) die("Missing GP3D Bukkit release metadata");

  if (dryRun) {
    log("DRY RUN - skipping Hangar submission");
    log(bukkit
      ? `Would link ${projectId} to the verified Modrinth ${bukkit.version_number} file without uploading a JAR`
      : `Would upload ${jarPath} to project ${projectId}`);
    log(`Version: ${version}`);
    log(`Channel: ${channel}`);
    log(`Changelog: ${changelog.substring(0, 100)}...`);
    return;
  }

  try {
    const session = await authenticateWithApiKey(apiKey);
    log("Authentication successful");

    const download = bukkit
      ? { externalUrl: await modrinthDownload(bukkit, jarPath) }
      : { jarPath };
    const versions = bukkit?.game_versions ?? repoConfig.game_versions ?? FALLBACK_PAPER_VERSIONS;
    const jars = env("JAR_PATHS", "").split(",").filter(path => path && existsSync(path));
    const paperVersions = hasAlliumLegacyJar(repoName, version, jars)
      ? versions.filter(version => !isLegacyBukkitVersion(version))
      : versions;
    const result = await createVersion(
      session,
      projectId,
      version,
      download,
      changelog,
      channel,
      paperVersions,
    );
    log(`Hangar release complete: version ${result.version || version}`);

    // Only projects that list Folia among their loaders get the tag. Tagging every project
    // would advertise Folia support on plugins that do not have it.
    if ((repoConfig.loaders || []).includes("folia")) {
      await ensureFoliaTag(session, projectId);
    } else {
      log("Folia is not among this project's loaders; leaving the SUPPORTS_FOLIA tag alone");
    }
  } catch (err) {
    die(err.message);
  }
}

main().catch((err) => die(err.message));
