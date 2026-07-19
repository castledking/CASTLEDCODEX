import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = join(__dirname, '..', 'projects.json');

export async function updateReleaseMessage(client, payload) {
  const project = stmts.getProject.get(payload.projectId);
  if (!project) throw new Error(`Unknown project: ${payload.projectId}`);

  const projectConfig = projects[payload.projectId];
  if (!projectConfig) throw new Error(`No config for project: ${payload.projectId}`);

  const channel = await client.channels.fetch(project.channel_id);
  if (!channel?.isTextBased()) throw new Error(`Channel ${project.channel_id} not text-based`);

  const embed = new EmbedBuilder()
    .setTitle(payload.title)
    .setColor(projectConfig.color)
    .setTimestamp(new Date(payload.publishedAt))
    .setFooter({ text: 'Released via GitHub Actions' });

  if (payload.description) {
    embed.setDescription(payload.description);
  }
  if (payload.releaseUrl) {
    embed.setURL(payload.releaseUrl);
  }
  if (projectConfig.avatar_url) {
    embed.setThumbnail(projectConfig.avatar_url);
  }
  embed.addFields({ name: 'Version', value: payload.version, inline: true });

  const components = buildComponents(payload.projectId, projectConfig.download_links, payload.releaseUrl);

  let message;
  if (project.message_id) {
    try {
      message = await channel.messages.fetch(project.message_id);
      await message.edit({ embeds: [embed], components });
      console.log(`[Release] Edited pinned message for ${payload.projectId} v${payload.version}`);
      return message;
    } catch (err) {
      if (err.code !== 10008) throw err; // Unknown Message — fall through to send new
    }
  }

  message = await channel.send({ embeds: [embed], components });
  try { await message.pin(); } catch (err) {
    console.warn(`[Release] Could not pin message for ${payload.projectId}:`, err.message);
  }
  stmts.updateMessageId.run(message.id, payload.projectId);

  // Update projects.json on disk so message_id persists across restarts
  projectConfig.message_id = message.id;
  persistMessageId(payload.projectId, message.id);

  console.log(`[Release] Sent pinned message for ${payload.projectId} v${payload.version} (${message.id})`);
  return message;
}

function buildComponents(projectId, downloadLinks, releaseUrl) {
  const row = new ActionRowBuilder();

  // Up to 4 download link buttons
  const links = downloadLinks || [];
  for (const link of links.slice(0, 4)) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel(link.label)
        .setStyle(ButtonStyle.Link)
        .setURL(link.url),
    );
  }

  // Release notes link button
  if (releaseUrl) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Release Notes')
        .setStyle(ButtonStyle.Link)
        .setURL(releaseUrl),
    );
  }

  // Interactive subscribe button (must be last — limited to 5 per row)
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(`release:toggle:${projectId}`)
      .setLabel('Subscribe')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔔'),
  );

  return [row];
}

function persistMessageId(projectId, messageId) {
  try {
    const raw = JSON.parse(readFileSync(configPath, 'utf-8'));
    if (raw.projects[projectId]) {
      raw.projects[projectId].message_id = messageId;
      writeFileSync(configPath, JSON.stringify(raw, null, 2) + '\n');
    }
  } catch (err) {
    console.warn(`[Release] Could not persist message_id for ${projectId}:`, err.message);
  }
}
