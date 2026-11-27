import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} from 'discord.js';

function downloadCandidate(link) {
  try {
    const url = new URL(link?.url);
    if (url.protocol !== 'https:' || url.username || url.password
        || /(^|\.)spigotmc\.org$/i.test(url.hostname)) return null;
    return { label: link.label || 'Downloads', url };
  } catch {
    return null;
  }
}

/** Use the project's downloads, preferring Modrinth's versions tab over its description. */
export function projectDownload(project, release) {
  const candidates = (project.download_links || []).map(downloadCandidate).filter(Boolean);
  const modrinth = candidates.find(link => link.url.hostname === 'modrinth.com');
  if (modrinth) {
    if (/^\/(mod|plugin|modpack|resourcepack|datapack|shader)\/[^/]+\/?$/.test(modrinth.url.pathname)) {
      modrinth.url.pathname = `${modrinth.url.pathname.replace(/\/$/, '')}/versions`;
    }
    return { label: 'Modrinth', url: modrinth.url.href };
  }
  const fallback = candidates[0]
    || downloadCandidate({ url: release?.download_url, label: 'Downloads' })
    || downloadCandidate({ url: release?.release_url, label: 'Downloads' });
  return fallback ? { label: fallback.label, url: fallback.url.href } : null;
}

/** "v1.2.3" by default; projects numbered by build set `version_format`, e.g. "Build {version}". */
export function formatProjectVersion(project, version) {
  const bare = String(version).replace(/^v/, '');
  return project?.version_format ? project.version_format.replaceAll('{version}', bare) : `v${bare}`;
}

export function projectReleaseLabel(project, release) {
  return `${project.name} · ${release?.version ? formatProjectVersion(project, release.version) : 'No release yet'}`;
}

/** A private link button is necessary: Discord select options cannot navigate to URLs. */
export function buildDownloadReply(project, release) {
  const download = projectDownload(project, release);
  if (!download) {
    return { content: `Downloads for ${project.name} are not available yet.`, flags: MessageFlags.Ephemeral };
  }
  const button = new ButtonBuilder()
    .setStyle(ButtonStyle.Link)
    .setLabel(download.label === 'Modrinth' ? 'Download on Modrinth' : 'Download')
    .setURL(download.url);
  if (project.emoji) button.setEmoji(project.emoji);
  return {
    content: `**${projectReleaseLabel(project, release)}**`,
    components: [new ActionRowBuilder().addComponents(button)],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  };
}
