import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';
import { projectReleaseLabel } from './downloads.js';
import { formatProjectEmoji, resolveEmojiPlaceholders } from './emoji-placeholders.js';

export function buildGlobalMessage(latest, catalog = projects) {
  const latestMap = new Map(latest.map(r => [r.project_id, r]));
  const mostRecent = latest.filter(release => Object.hasOwn(catalog, release.project_id))
    .sort((a, b) => (Date.parse(b.published_at) || 0) - (Date.parse(a.published_at) || 0))[0];
  const description = ['Pick a project to get its download link.'];
  if (mostRecent) {
    const project = catalog[mostRecent.project_id];
    const version = mostRecent.version ? `v${mostRecent.version.replace(/^v/, '')}` : 'No release yet';
    const icon = formatProjectEmoji(project.emoji);
    const releaseText = icon ? `${icon} ${project.name} ${version}` : `${project.name} ${version}`;
    description.push(resolveEmojiPlaceholders(`**Last release:** ${releaseText}`));
  }

  const embed = new EmbedBuilder()
    .setTitle('Latest Releases')
    .setDescription(description.join('\n\n'))
    .setColor(0x5865F2)
    .setTimestamp(new Date())
    .setFooter({ text: 'Click Subscribe to pick projects and get DMs' });

  const options = Object.entries(catalog).map(([id, project]) => ({
    label: projectReleaseLabel(project, latestMap.get(id)).slice(0, 100),
    value: id,
    ...(project.emoji ? { emoji: project.emoji } : {}),
  }));
  const components = [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('release:download')
        .setPlaceholder('Choose a project to download')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(options),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('release:subscribe')
        .setLabel('Subscribe')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🔔'),
    ),
  ];

  return { embeds: [embed], components };
}

export async function updateGlobalMessage(client) {
  const projectIds = Object.keys(projects);
  if (!projectIds.length) return;

  const channelId = projects[projectIds[0]].channel_id;
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased()) throw new Error(`Channel ${channelId} not text-based`);
  const payload = buildGlobalMessage(stmts.latestPerProject.all());

  const ROLE_MENTION = '<@&1400394882727673906>';

  const messageId = stmts.getConfig.get('global_message_id')?.value;
  let message;

  if (messageId) {
    try {
      message = await channel.messages.fetch(messageId);
      await message.edit({ content: ROLE_MENTION, ...payload, allowedMentions: { parse: [] } });
      if (!message.pinned) {
        try {
          await message.pin();
          console.log('[Release] Re-pinned global message');
        } catch (err) {
          console.warn('[Release] Could not re-pin global message:', err.message);
        }
      }
      console.log('[Release] Edited global pinned message');
      return message;
    } catch (err) {
      if (err.code !== 10008) throw err;
    }
  }

  message = await channel.send({ content: ROLE_MENTION, ...payload, allowedMentions: { parse: [] } });
  try { await message.pin(); } catch (err) {
    console.warn('[Release] Could not pin global message:', err.message);
  }

  stmts.setConfig.run('global_message_id', message.id);
  stmts.setConfig.run('global_channel_id', channelId);
  console.log(`[Release] Sent global pinned message (${message.id})`);
  return message;
}
