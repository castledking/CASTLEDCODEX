import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { projects } from './config.js';

// `!command` -> project hint. `github`/`modrinth` are null when that platform
// is not offered (Axion and Pandora are GitHub-only).
export const HINTS = {
  axion: {
    name: 'Axion',
    icon: 'https://castled.codes/assets/axion-icon.png',
    github: 'https://github.com/castledking/axion/releases',
    download: 'https://castled.codes/axion/dl',
    modrinth: null,
  },
  pandora: {
    name: 'Pandora Launcher',
    icon: 'https://castled.codes/assets/pandora.png',
    github: 'https://github.com/castledking/pandoralauncher-enhanced/releases',
    modrinth: null,
  },
  sugarcane: {
    name: 'Sugarcane',
    icon: 'https://castled.codes/assets/sugar_cane.png',
    github: 'https://github.com/castledking/sugarcane',
    download: 'https://castled.codes/sugarcane/dl',
    modrinth: null,
  },
  crowbar: {
    name: 'CrowBar',
    icon: 'https://castled.codes/assets/crowbar.png',
    github: 'https://github.com/castledking/CrowBar',
    modrinth: 'https://modrinth.com/mod/crowbar',
  },
  gp3d: {
    name: 'GriefPrevention 3D',
    icon: 'https://castled.codes/assets/GP3D.png',
    github: 'https://github.com/castledking/GriefPrevention3D/releases',
    modrinth: 'https://modrinth.com/plugin/griefprevention-3d-subdivisions',
  },
  gpx: {
    name: 'GPExpansion',
    icon: 'https://castled.codes/assets/GPX.png',
    github: 'https://github.com/castledking/GPExpansion/releases',
    modrinth: 'https://modrinth.com/plugin/gpexpansion',
  },
  chess: {
    name: 'Chess',
    icon: 'https://castled.codes/assets/chess2.png',
    github: 'https://github.com/castledking/Chess/releases',
    modrinth: 'https://modrinth.com/plugin/chess-plugin',
  },
  allium: {
    name: 'Allium',
    icon: 'https://castled.codes/assets/allium.png',
    github: 'https://github.com/castledking/Allium/releases',
    modrinth: 'https://modrinth.com/plugin/allium-essentials',
  },
  karasu: {
    name: 'Karasu',
    icon: 'https://castled.codes/assets/karasu.png',
    github: 'https://github.com/castledking/Karasu/releases',
    modrinth: 'https://modrinth.com/plugin/karasu',
  },
  // Keyed 'cmb', not 'cmb-paperized': handleHintCommand matches /^!([a-z0-9]+)/, which has
  // no hyphen in its class, so a hyphenated key is unreachable and !cmb-paperized would
  // silently do nothing. projects.json keys are a separate namespace and keep the
  // descriptive id.
  cmb: {
    name: 'CMB Paperized',
    icon: 'https://castled.codes/assets/cmb.png',
    github: 'https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/releases',
    modrinth: 'https://modrinth.com/plugin/cinchs-missing-blocks-paperized',
  },
};

function buildHintReply(key) {
  const hint = HINTS[key];
  const color = projects[key]?.color ?? 0x5865F2;

  const embed = new EmbedBuilder()
    .setTitle(hint.name)
    .setThumbnail(hint.icon)
    .setColor(color)
    .setDescription(`Get **${hint.name}** from the following platforms:`);

  const row = new ActionRowBuilder();
  if (hint.github) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('GitHub')
        .setStyle(ButtonStyle.Link)
        .setURL(hint.github)
        .setEmoji('🔗'),
    );
  }
  if (hint.download) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Download')
        .setStyle(ButtonStyle.Link)
        .setURL(hint.download)
        .setEmoji('⬇️'),
    );
  }
  if (hint.modrinth) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Modrinth')
        .setStyle(ButtonStyle.Link)
        .setURL(hint.modrinth)
        .setEmoji('🔗'),
    );
  }

  // Public, visible to everyone.
  return { embeds: [embed], components: [row] };
}

// Returns true when the message was a recognized hint command.
export async function handleHintCommand(message) {
  const match = message.content.trim().toLowerCase().match(/^!([a-z0-9]+)/);
  if (!match) return false;

  const key = match[1];
  if (!HINTS[key]) return false;

  await message.reply(buildHintReply(key));
  return true;
}
