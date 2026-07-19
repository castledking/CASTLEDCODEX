import { ButtonInteraction, ButtonStyle, ActionRowBuilder, ButtonBuilder } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';

export async function handleInteraction(interaction) {
  if (!interaction.isButton()) return false;

  const [prefix, action, projectId] = interaction.customId.split(':');
  if (prefix !== 'release' || action !== 'toggle') return false;
  if (!projects[projectId]) {
    return interaction.reply({ content: 'Unknown project.', flags: 64 });
  }

  const userId = interaction.user.id;
  const existing = stmts.isSubscribed.get(projectId, userId);

  if (existing) {
    stmts.unsubscribe.run(projectId, userId);
    await interaction.reply({
      content: `Unsubscribed from **${projects[projectId].name}**. You won't receive DMs for new releases.`,
      flags: 64,
    });
  } else {
    stmts.subscribe.run(projectId, userId);
    await interaction.reply({
      content: `Subscribed to **${projects[projectId].name}**! You'll get a DM when a new release drops.`,
      flags: 64,
    });
  }

  return true;
}
