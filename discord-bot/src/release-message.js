import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';

export async function updateGlobalMessage(client) {
  const projectIds = Object.keys(projects);
  if (!projectIds.length) return;

  const channelId = projects[projectIds[0]].channel_id;
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased()) throw new Error(`Channel ${channelId} not text-based`);

  const latest = stmts.latestPerProject.all();
  const latestMap = new Map(latest.map(r => [r.project_id, r]));

  const embed = new EmbedBuilder()
    .setTitle('Latest Releases')
    .setColor(0x5865F2)
    .setTimestamp(new Date())
    .setFooter({ text: 'Click Subscribe to pick projects and get DMs' });

  for (const id of projectIds) {
    const cfg = projects[id];
    const rel = latestMap.get(id);

    if (rel) {
      const notesUrl = cfg.notes_url?.replace('{version}', rel.version) || rel.release_url;
      const dl = cfg.download_links.find(l => /modrinth/i.test(l.label)) || cfg.download_links[0];
      const dlUrl = dl?.url || rel.release_url;

      const lines = [
        `[v${rel.version}](${notesUrl})`,
        `[Download](${dlUrl})`,
      ];

      embed.addFields({
        name: cfg.name,
        value: lines.join('\n'),
        inline: true,
      });
    } else {
      embed.addFields({
        name: cfg.name,
        value: '*No releases yet*',
        inline: true,
      });
    }
  }

  const components = [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('release:subscribe')
        .setLabel('Subscribe')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🔔'),
    ),
  ];

  const ROLE_MENTION = '<@&1400394882727673906>';

  const messageId = stmts.getConfig.get('global_message_id')?.value;
  let message;

  if (messageId) {
    try {
      message = await channel.messages.fetch(messageId);
      await message.edit({ content: ROLE_MENTION, embeds: [embed], components });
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

  message = await channel.send({ content: ROLE_MENTION, embeds: [embed], components });
  try { await message.pin(); } catch (err) {
    console.warn('[Release] Could not pin global message:', err.message);
  }

  stmts.setConfig.run('global_message_id', message.id);
  stmts.setConfig.run('global_channel_id', channelId);
  console.log(`[Release] Sent global pinned message (${message.id})`);
  return message;
}
