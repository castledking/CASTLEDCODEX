import { basename } from 'node:path';

export const LEGACY_ASSET_PATTERN = 'Allium-Legacy-{version}.jar';

export function hasAlliumLegacyJar(repoName, version, jars) {
  return repoName === 'Allium'
    && jars.some(jar => basename(jar) === LEGACY_ASSET_PATTERN.replace('{version}', version));
}

// Allium's published list already starts at 1.12.2 and stops the legacy range at 1.19.4.
export function isLegacyBukkitVersion(version) {
  return /^1\.(?:1[2-9])(?:\.|$)/.test(version);
}
