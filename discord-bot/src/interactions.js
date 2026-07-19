import {
  ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle,
} from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';
import { SUBSCRIBE_ROLE_ID } from './index.js';

const pendingSelections = new Map();

function projectOptions(userId) {
  const subscribed = new Set(
    stmts.getUserSubscriptions.all(userId).map(r => r.project_id),
  );
  return Object.entries(projects).map(([id, cfg]) => ({
    label: cfg.name,
    value: id,
    description: subscribed.has(id) ? 'Currently subscribed' : 'Not subscribed',
    default: subscribed.has(id),
  }));
}

function buildPickerMessage(userId) {
  const options = projectOptions(userId);
  const hasAny = options.some(o => o.default);

  const rows = [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('release:select')
        .setPlaceholder(hasAny ? 'Edit your subscriptions' : 'Pick projects to follow')
        .setMinValues(0)
        .setMaxValues(options.length)
        .addOptions(options),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('release:confirm')
        .setLabel('Confirm')
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅'),
    ),
  ];

  return {
    content: hasAny
      ? 'Select the projects you want DM updates for, then click **Confirm**.\nDeselect all and confirm to unsubscribe completely.'
      : 'Select the projects you want DM updates for, then click **Confirm**.',
    components: rows,
    flags: 64,
  };
}

export async function handleInteraction(interaction) {
  if (!interaction.isButton() && !interaction.isStringSelectMenu()) return false;

  const [prefix, action] = interaction.customId.split(':');
  if (prefix !== 'release') return false;

  const userId = interaction.user.id;

  if (action === 'subscribe') {
    pendingSelections.set(userId, null);
    setTimeout(() => pendingSelections.delete(userId), 300_000);
    await interaction.reply(buildPickerMessage(userId));
    return true;
  }

  if (action === 'select') {
    pendingSelections.set(userId, interaction.values);
    await interaction.reply({
      content: `Selected **${interaction.values.length}** project${interaction.values.length !== 1 ? 's' : ''}. Click **Confirm** to save.`,
      flags: 64,
    });
    return true;
  }

  if (action === 'confirm') {
    const selected = pendingSelections.get(userId);
    pendingSelections.delete(userId);

    if (!selected) {
      await interaction.reply({
        content: 'Nothing to confirm. Open the Subscribe picker first.',
        flags: 64,
      });
      return true;
    }

    stmts.unsubscribeAllProjects.run(userId);
    for (const projectId of selected) {
      stmts.subscribeProject.run(userId, projectId);
    }

    let guild = interaction.guild;
    if (!guild) {
      guild = await interaction.client.guilds.fetch(process.env.GUILD_ID);
    }

    if (guild) {
      const member = await guild.members.fetch(userId);
      if (selected.length > 0) {
        await member.roles.add(SUBSCRIBE_ROLE_ID);
      } else {
        await member.roles.remove(SUBSCRIBE_ROLE_ID);
      }
    }

    const names = selected.map(id => projects[id]?.name ?? id);
    if (selected.length > 0) {
      await interaction.reply({
        content: `Subscribed to **${names.join(', ')}**. You'll get a DM when any of these release an update.`,
        flags: 64,
      });
    } else {
      await interaction.reply({
        content: 'Unsubscribed from all projects. You won\'t receive any more DMs.',
        flags: 64,
      });
    }
    return true;
  }

  return false;
}
