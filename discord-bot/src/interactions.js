import {
  ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle,
} from 'discord.js';
import { db, stmts } from './db.js';
import { projects } from './config.js';
import { SUBSCRIBE_ROLE_ID } from './constants.js';
import { DM_MEMBERSHIP_REQUIRED, getBotDmMember } from './dm-member.js';
import { buildDownloadReply } from './downloads.js';

const pendingSelections = new Map();

// DMs have no bulk-delete endpoint, so the sweep costs one request per message.
// Bound it so a single click cannot run for minutes against a long history.
const CLEAR_MAX_PAGES = 5;
const CLEAR_PAGE_SIZE = 100;
const UNKNOWN_MESSAGE = 10008;

async function clearBotDirectMessages(interaction) {
  // interaction.channel can be absent for a DM the bot has not cached, and the
  // client runs without the DirectMessages intent, so open the DM explicitly.
  const channel = interaction.channel ?? await interaction.user.createDM();
  const botId = interaction.client.user.id;

  let deleted = 0;
  let failed = 0;
  let before;

  for (let page = 0; page < CLEAR_MAX_PAGES; page++) {
    const options = { limit: CLEAR_PAGE_SIZE };
    if (before) options.before = before;

    const batch = await channel.messages.fetch(options);
    if (batch.size === 0) break;
    before = batch.last().id;

    for (const message of batch.values()) {
      // A bot may only delete its own messages in a DM; the member's are not
      // ours to remove.
      if (message.author.id !== botId) continue;
      try {
        await message.delete();
        deleted += 1;
      } catch (err) {
        if (err.code !== UNKNOWN_MESSAGE) failed += 1;
      }
    }

    if (batch.size < CLEAR_PAGE_SIZE) break;
  }

  return { deleted, failed };
}

function projectOptions(userId) {
  const subscribed = new Set(
    stmts.getUserSubscriptions.all(userId).map(r => r.project_id),
  );
  return Object.entries(projects).map(([id, cfg]) => ({
    label: cfg.name,
    value: id,
    description: subscribed.has(id) ? 'Currently subscribed' : 'Not subscribed',
    default: subscribed.has(id),
    ...(cfg.emoji ? { emoji: cfg.emoji } : {}),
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
  if (interaction.isChatInputCommand?.() && interaction.commandName === 'follow') {
    const inGuild = Boolean(interaction.guildId || interaction.guild);
    const projectId = interaction.options.getString('project', true);
    const project = Object.hasOwn(projects, projectId) ? projects[projectId] : null;
    if (!project) {
      await interaction.reply({ content: 'That project is no longer available.', ...(inGuild ? { flags: 64 } : {}) });
      return true;
    }

    await interaction.deferReply(inGuild ? { flags: 64 } : {});
    const dmMember = inGuild ? null : await getBotDmMember(interaction);
    if (!inGuild && !dmMember) {
      await interaction.editReply({ content: DM_MEMBERSHIP_REQUIRED });
      return true;
    }
    const userId = interaction.user.id;
    db.transaction(() => {
      stmts.subscribe.run(userId);
      stmts.subscribeProject.run(userId, projectId);
    })();

    let roleWarning = '';
    try {
      let member = dmMember ?? interaction.member;
      if (!member?.roles?.add) {
        const guild = interaction.guild ?? await interaction.client.guilds.fetch(interaction.guildId);
        member = await guild.members.fetch(userId);
      }
      await member.roles.add(SUBSCRIBE_ROLE_ID);
    } catch (err) {
      console.error('[Follow] Could not assign the Updates role:', err.message);
      roleWarning = '\nYour subscription was saved, but I couldn’t assign the Updates role.';
    }

    await interaction.editReply({
      content: `You’ll get a DM when **${project.name}** releases an update.${roleWarning}`,
    });
    return true;
  }

  if (!interaction.isButton() && !interaction.isStringSelectMenu()) return false;

  const [prefix, action] = interaction.customId.split(':');
  if (prefix !== 'release') return false;

  if (action === 'download' && interaction.isStringSelectMenu()) {
    const projectId = interaction.values.length === 1 ? interaction.values[0] : null;
    const project = Object.hasOwn(projects, projectId) ? projects[projectId] : null;
    await interaction.reply(project
      ? buildDownloadReply(project, stmts.latestRelease.get(projectId))
      : { content: 'That project is no longer available. Open the project picker again.', flags: 64 });
    return true;
  }

  const userId = interaction.user.id;

  if (action === 'subscribe') {
    pendingSelections.set(userId, null);
    setTimeout(() => pendingSelections.delete(userId), 300_000).unref();
    await interaction.reply(buildPickerMessage(userId));
    return true;
  }

  if (action === 'clear') {
    // Guild channels are shared space: the same button there would strip the
    // bot's messages out from under everyone, so it stays DM-only.
    if (interaction.guild) {
      await interaction.reply({
        content: 'This button only clears our DM conversation. Open your DMs with me and use it there.',
        flags: 64,
      });
      return true;
    }

    // Deleting the message the button lives on invalidates it as a reply target,
    // so acknowledge first with a separate ephemeral response.
    await interaction.deferReply({ flags: 64 });

    let result;
    try {
      result = await clearBotDirectMessages(interaction);
    } catch (err) {
      console.error('[Interactions] Failed to clear DMs:', err);
      await interaction.editReply({
        content: 'Something went wrong clearing your notifications. Please try again in a moment.',
      });
      return true;
    }

    const { deleted, failed } = result;
    if (deleted === 0 && failed === 0) {
      await interaction.editReply({ content: 'There was nothing left to clear.' });
      return true;
    }

    const cleared = `Cleared **${deleted}** notification${deleted === 1 ? '' : 's'}.`;
    await interaction.editReply({
      content: failed > 0
        ? `${cleared} **${failed}** could not be removed — Discord may still be rate limiting; try again shortly.`
        : cleared,
    });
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
