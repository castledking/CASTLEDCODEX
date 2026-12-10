import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  Colors, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { canUseAdminCommands } from './admin-access.js';
import { TICKET_TRANSCRIPTS_CHANNEL_ID } from './constants.js';
import { DM_MEMBERSHIP_REQUIRED, getBotDmMember } from './dm-member.js';
import { projects } from './config.js';
import { stmts } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Ticket system configuration. IDs can be overridden with env vars; defaults
// are the Castled community IDs requested for this system.
export const TICKET_PANEL_CHANNEL_ID = process.env.TICKET_PANEL_CHANNEL_ID || '1577266733822115840';
export const TICKET_CATEGORY_ID = process.env.TICKET_CATEGORY_ID || '1577264674347687936';
export const TICKET_ARCHIVE_CATEGORY_ID = process.env.TICKET_ARCHIVE_CATEGORY_ID || '1577285091959373895';
export const TICKET_SUPPORT_ROLE_ID = process.env.TICKET_SUPPORT_ROLE_ID || '1399830979266351145';
export { TICKET_TRANSCRIPTS_CHANNEL_ID };

export const TICKET_EMBED_COLOR = Colors.Blue;
export const LOGO_NAME = 'logo.png';
export const LOGO_PATH = join(__dirname, '..', 'assets', LOGO_NAME);

const PANEL_CONFIG_KEY = 'ticket_panel_message_id';
const PANEL_TITLE = 'Create a ticket!';
const PANEL_DESCRIPTION =
  'You can pick a specific project to report a bug, ask for support or suggest a feature or a new project idea.\n\n' +
  'Click the button below to create a private ticket';
const OPEN_TICKET_LABEL = 'Open Ticket';
const OPEN_TICKET_CUSTOM_ID = 'ticket:open';

const EPHEMERAL = MessageFlags.Ephemeral;
const MAX_FIELD_LENGTH = 1024;
const MAX_DETAILS_LENGTH = 1000;

// Non-project dropdown entries.
const OTHER_PROJECTS = [
  { id: 'new-project', label: 'New Project' },
  { id: 'other', label: 'Other' },
];

// Full prompt text; Discord modal input labels cap at 45 chars, so this lives
// in the input `description` (max 100) while `label` stays short.
const DETAILS_PROMPT = 'Briefly explain your bug, feature suggestion, question or other inquiry';
const DETAILS_LABEL = 'Details';

// Per-user state for the ephemeral creation dialog (in-memory, like release picker state).
const pendingTickets = new Map(); // userId:channelId -> { projectId, projectLabel }
// Per-user close-with-reason drafts awaiting confirmation.
const pendingCloses = new Map(); // `${userId}:${channelId}` -> reason | null

function truncate(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function isLogoPresent() {
  return existsSync(LOGO_PATH);
}

function logoAttachment() {
  return new AttachmentBuilder(LOGO_PATH, { name: LOGO_NAME });
}

// ---------- Panel ----------

export function buildTicketPanel(logoAttached = isLogoPresent()) {
  const embed = new EmbedBuilder()
    .setTitle(PANEL_TITLE)
    .setDescription(PANEL_DESCRIPTION)
    .setColor(TICKET_EMBED_COLOR);

  if (logoAttached) embed.setThumbnail(`attachment://${LOGO_NAME}`);

  const payload = {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(OPEN_TICKET_CUSTOM_ID)
          .setLabel(OPEN_TICKET_LABEL)
          .setStyle(ButtonStyle.Primary)
          .setEmoji('📩'),
      ),
    ],
  };

  if (logoAttached) payload.files = [logoAttachment()];
  return payload;
}

// Create or refresh the panel message in the panel channel on startup.
export async function syncTicketPanel(client) {
  const channel = await client.channels.fetch(TICKET_PANEL_CHANNEL_ID).catch(() => null);
  if (!channel?.isTextBased?.()) {
    console.error(`[Tickets] Panel channel ${TICKET_PANEL_CHANNEL_ID} not found or not text-based`);
    return;
  }

  const payload = buildTicketPanel();
  const panelId = stmts.getConfig.get(PANEL_CONFIG_KEY)?.value;

  if (panelId) {
    const existing = await channel.messages.fetch(panelId).catch(() => null);
    if (existing) {
      await existing.edit({ ...payload, attachments: [] });
      return;
    }
  }

  const message = await channel.send(payload);
  stmts.setConfig.run(PANEL_CONFIG_KEY, message.id);
}

// ---------- Creation dialog ----------

export function resolveProject(value) {
  const other = OTHER_PROJECTS.find(p => p.id === value);
  if (other) return { ...other };
  if (Object.hasOwn(projects, value)) {
    return { id: value, label: projects[value].name };
  }
  return null;
}

function projectOptions() {
  return [
    ...Object.entries(projects).map(([id, cfg]) => ({
      label: truncate(cfg.name, 100),
      value: id,
      ...(cfg.emoji ? { emoji: cfg.emoji } : {}),
    })),
    // "New Project" and "Other" live in the dropdown itself.
    ...OTHER_PROJECTS.map(p => ({ label: p.label, value: p.id })),
  ];
}

export function buildProjectMessage() {
  return {
    content: 'What project is this ticket about?',
    components: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('ticket:project')
          .setPlaceholder('Pick a project, New Project, or Other')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(projectOptions()),
      ),
    ],
    flags: EPHEMERAL,
  };
}

// Modal shown on selection: one big paragraph box asking for brief details.
function buildDetailsModal(project) {
  return new ModalBuilder()
    .setCustomId('ticket:create')
    .setTitle(truncate(`Create a ticket · ${project.label}`, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(
        // discord.js doesn't expose setDescription; @discordjs/builders passes it through.
        new TextInputBuilder({
          custom_id: 'details',
          style: TextInputStyle.Paragraph,
          label: DETAILS_LABEL,
          description: DETAILS_PROMPT,
          required: true,
          max_length: MAX_DETAILS_LENGTH,
        }),
      ),
    );
}

// ---------- Channel + ticket message ----------

export function sanitizeChannelName(name) {
  const cleaned = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 90);
  return cleaned || 'user';
}

function ticketChannelName(user) {
  return `ticket-${sanitizeChannelName(user.username ?? user.tag ?? user.id)}`;
}

// Resolve TICKET_CATEGORY_ID to a real category in *this* guild. Returns null
// if it's missing, not a category, or not visible to the bot, so callers can
// create the channel without a parent instead of failing.
export async function resolveCategory(guild, id) {
  await guild.channels.fetch().catch(() => null);

  let category = guild.channels.cache.get(id) ?? null;
  if (category?.type !== ChannelType.GuildCategory) {
    // Not in cache / not visible in the full listing — try a direct fetch.
    category = await guild.channels.fetch(id).catch(() => null);
  }

  if (category?.type !== ChannelType.GuildCategory) return null;
  if (category.guildId && category.guildId !== guild.id) return null;
  return category.id;
}

async function createTicketChannel(guild, user, project) {
  await guild.channels.fetch().catch(() => null);

  const base = ticketChannelName(user);
  let name = base;
  let suffix = 2;
  while ([...guild.channels.cache.values()].some(c => c.name === name)) {
    name = `${base}-${suffix}`;
    suffix += 1;
  }

  const allow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.AttachFiles,
  ];
  const permissionOverwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: user.id, allow },
    { id: TICKET_SUPPORT_ROLE_ID, allow: [...allow, PermissionFlagsBits.ManageMessages] },
  ];
  if (guild.members.me) {
    permissionOverwrites.push({
      id: guild.members.me.id,
      allow: [...allow, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages],
    });
  }

  const parent = await resolveCategory(guild, TICKET_CATEGORY_ID);
  if (!parent) {
    console.error(`[Tickets] Category ${TICKET_CATEGORY_ID} not found in guild ${guild.id}; creating ticket without a parent category`);
  }

  return guild.channels.create({
    name,
    type: ChannelType.GuildText,
    ...(parent ? { parent } : {}),
    permissionOverwrites,
    topic: truncate(`Ticket for ${user.username ?? user.id} · ${project.label}`, 1024),
  });
}

export async function resolveTicketCategory(guild) {
  return resolveCategory(guild, TICKET_CATEGORY_ID);
}

export function buildTicketEmbed(ticket) {
  const embed = new EmbedBuilder()
    .setTitle(truncate(ticket.project_label, 256))
    .setColor(TICKET_EMBED_COLOR)
    // Support team is @'d in the embed; the message content ping handles notification.
    .setDescription(`<@&${TICKET_SUPPORT_ROLE_ID}>`)
    .addFields(
      { name: 'Member', value: truncate(`<@${ticket.user_id}> (${ticket.username})`, MAX_FIELD_LENGTH), inline: true },
      { name: 'Project', value: truncate(ticket.project_label, MAX_FIELD_LENGTH), inline: true },
      { name: 'Brief details', value: truncate(ticket.details, MAX_FIELD_LENGTH) },
    )
    .setTimestamp(new Date(ticket.created_at));

  if (ticket.claimed_by_name) {
    embed.addFields({
      name: 'Claimed by',
      value: truncate(`${ticket.claimed_by_name} (<@${ticket.claimed_by}>)`, MAX_FIELD_LENGTH),
    });
  }

  if (ticket.status === 'closed') {
    embed.setFooter({
      text: `Closed by ${ticket.closed_by_name ?? 'unknown'}${ticket.close_reason ? ` · Reason: ${truncate(ticket.close_reason, 200)}` : ''}`,
    });
  }

  return embed;
}

export function buildTicketComponents(ticket) {
  if (ticket.status === 'closed') return [];
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket:close').setLabel('Close').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('ticket:close-reason').setLabel('Close With Reason').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('ticket:claim').setLabel('Claim').setStyle(ButtonStyle.Success),
    ),
  ];
}

// ---------- Transcript ----------

export function buildTranscriptEmbed(ticket) {
  const embed = new EmbedBuilder()
    .setTitle(truncate(`📄 Ticket Transcript · ${ticket.channel_name ?? `ticket-${ticket.username}`}`, 256))
    .setColor(TICKET_EMBED_COLOR)
    .addFields(
      { name: '#️⃣ Channel', value: truncate(ticket.channel_name ? `#${ticket.channel_name}` : 'unknown', MAX_FIELD_LENGTH), inline: true },
      { name: '🆔 Ticket ID', value: String(ticket.channel_id), inline: true },
      { name: '👤 Member', value: truncate(`${ticket.username} (${ticket.user_id})`, MAX_FIELD_LENGTH), inline: true },
      { name: '📁 Project', value: truncate(ticket.project_label, MAX_FIELD_LENGTH), inline: true },
      { name: '📝 Brief details', value: truncate(ticket.details, MAX_FIELD_LENGTH) },
      { name: '🙋 Claimed by', value: truncate(ticket.claimed_by_name ? `${ticket.claimed_by_name} (${ticket.claimed_by})` : 'Not claimed', MAX_FIELD_LENGTH), inline: true },
      { name: '🕐 Opened', value: ticket.created_at, inline: true },
      { name: '🕑 Closed', value: ticket.closed_at ?? 'unknown', inline: true },
      { name: '🛠️ Closed by', value: truncate(ticket.closed_by_name ? `${ticket.closed_by_name} (${ticket.closed_by})` : 'unknown', MAX_FIELD_LENGTH), inline: true },
      { name: '📋 Close reason', value: truncate(ticket.close_reason || 'No reason given', MAX_FIELD_LENGTH) },
    );

  return embed;
}

function dismissRow() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket:dismiss').setLabel('Dismiss').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

// ---------- Staff checks ----------

export async function isSupportMember(interaction) {
  if (!interaction.guild) return false;
  if (interaction.member?.roles?.cache?.has?.(TICKET_SUPPORT_ROLE_ID)) return true;
  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  return Boolean(member?.roles?.cache?.has?.(TICKET_SUPPORT_ROLE_ID));
}

// A "real ticket" channel: recorded in the tickets table (created by this bot).
function isActualTicketChannel(channel) {
  return Boolean(stmts.getTicket.get(channel.id));
}

// Prunable = inside the archive category, a text channel, not the category itself, AND an actual ticket.
async function collectPrunableTickets(guild) {
  await guild.channels.fetch().catch(() => null);
  const archiveId = TICKET_ARCHIVE_CATEGORY_ID;
  return [...guild.channels.cache.values()].filter(c =>
    c.parentId === archiveId &&
    c.id !== archiveId &&
    c.type === ChannelType.GuildText &&
    isActualTicketChannel(c));
}

// Delete every prunable archived ticket channel. Returns counts.
async function pruneArchivedTickets(guild) {
  const doomed = await collectPrunableTickets(guild);
  let deleted = 0;
  let failed = 0;
  for (const channel of doomed) {
    try {
      await channel.delete('Pruned archived tickets');
      deleted += 1;
    } catch (err) {
      failed += 1;
      console.error(`[Tickets] Failed to delete channel ${channel.id}:`, err.message);
    }
  }
  return { total: doomed.length, deleted, failed };
}

// ---------- Closing ----------

async function editTicketMessage(client, ticket) {
  const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);
  if (!channel?.isTextBased?.() || !ticket.message_id) return;
  const message = await channel.messages.fetch(ticket.message_id).catch(() => null);
  if (!message) return;
  await message
    .edit({ embeds: [buildTicketEmbed(ticket)], components: buildTicketComponents(ticket) })
    .catch(err => console.error('[Tickets] Failed to update ticket message:', err.message));
}

async function moveTicketToArchive(client, ticket) {
  const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);
  if (!channel?.guild) return;

  // On close, remove the ticket member's access (they can no longer see the channel).
  // Support team / staff keep access; nothing else is removed.
  await channel.permissionOverwrites
    ?.edit(ticket.user_id, { ViewChannel: false, SendMessages: false })
    ?.catch(err => console.error('[Tickets] Failed to revoke member access:', err.message));

  if (typeof channel.setParent !== 'function') return;

  const archiveId = await resolveCategory(channel.guild, TICKET_ARCHIVE_CATEGORY_ID);
  if (!archiveId) {
    console.error(`[Tickets] Archive category ${TICKET_ARCHIVE_CATEGORY_ID} not found in guild ${channel.guild.id}; leaving channel in place`);
    return;
  }
  if (channel.parentId === archiveId) return;

  await channel
    .setParent(archiveId, { lockPermissions: false }) // keep remaining permissions; never delete
    .catch(err => console.error('[Tickets] Failed to move ticket to archive category:', err.message));
}

async function postTranscript(client, ticket) {
  const channel = await client.channels.fetch(TICKET_TRANSCRIPTS_CHANNEL_ID).catch(() => null);
  if (!channel?.isTextBased?.()) {
    console.error(`[Tickets] Transcripts channel ${TICKET_TRANSCRIPTS_CHANNEL_ID} not found or not text-based`);
    return;
  }
  // No mentions at all in the transcripts channel — in particular, never ping the support team.
  await channel
    .send({ embeds: [buildTranscriptEmbed(ticket)], allowedMentions: { parse: [] } })
    .catch(err => console.error('[Tickets] Failed to post transcript:', err.message));
}

async function dmTranscript(client, userId, ticket) {
  const user = await client.users.fetch(userId).catch(() => null);
  if (!user) return;
  // DMs get a Dismiss button only; no pings and no transcripts-channel link.
  await user
    .send({
      embeds: [buildTranscriptEmbed(ticket)],
      components: dismissRow(),
      allowedMentions: { parse: [] },
    })
    .catch(err => console.log(`[Tickets] Could not DM ${userId}:`, err.message));
}

export async function closeTicket(client, ticket, closer, reason) {
  const closedAt = new Date().toISOString();
  const closeReason = reason?.trim() ? truncate(reason.trim(), MAX_DETAILS_LENGTH) : null;

  stmts.closeTicket.run(
    closedAt,
    closer.id,
    closer.username ?? null,
    closeReason,
    ticket.channel_id,
  );

  const closed = stmts.getTicket.get(ticket.channel_id);

  await editTicketMessage(client, closed);
  // Closing does NOT delete the channel; it moves it to the archive category.
  await moveTicketToArchive(client, closed);
  await postTranscript(client, closed);

  // DM the staff member who closed it and the member; if they're the same
  // person, DM once. The support team role is never pinged. If a regular
  // member closed their own ticket, only they are DM'd.
  const recipients = new Set([closed.user_id, closer.id].filter(Boolean));
  for (const userId of recipients) {
    await dmTranscript(client, userId, closed);
  }

  return closed;
}

// ---------- Interaction router ----------

async function respondError(interaction, content) {
  const payload = { content, flags: EPHEMERAL };
  try {
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
    else await interaction.reply(payload);
  } catch (err) {
    console.error('[Tickets] Could not report error:', err.message);
  }
}

function closeConfirmation(channelId, reason) {
  const lines = ['Are you sure you want to close this ticket?'];
  if (reason) lines.push(`**Reason:** ${truncate(reason, 500)}`);
  return {
    content: lines.join('\n'),
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket:close-confirm').setLabel('Close Ticket').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ticket:close-cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      ),
    ],
    flags: EPHEMERAL,
  };
}

function closeReasonModal() {
  return new ModalBuilder()
    .setCustomId('ticket:close-reason-submit')
    .setTitle('Close with reason')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('reason')
          .setLabel('Reason')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(MAX_DETAILS_LENGTH)
          .setPlaceholder('Why is this ticket being closed?'),
      ),
    );
}

function pendingKey(interaction) {
  return `${interaction.user.id}:${interaction.channelId}`;
}

function getTicketForInteraction(interaction) {
  if (!interaction.channelId) return null;
  return stmts.getTicket.get(interaction.channelId) ?? null;
}

// Slash commands: /ticket for any member and /prunetickets for admins.
export async function handleTicketCommand(interaction) {
  if (!interaction.isChatInputCommand?.()) return false;

  if (interaction.commandName === 'ticket') {
    const key = pendingKey(interaction);
    if (interaction.guildId || interaction.guild) {
      pendingTickets.set(key, {});
      await interaction.reply(buildProjectMessage());
    } else {
      await interaction.deferReply();
      const member = await getBotDmMember(interaction);
      if (!member) {
        await interaction.editReply({ content: DM_MEMBERSHIP_REQUIRED });
        return true;
      }
      pendingTickets.set(key, {});
      const { content, components } = buildProjectMessage();
      await interaction.editReply({ content, components });
    }
    return true;
  }

  if (interaction.commandName === 'prunetickets') {
    if (!canUseAdminCommands(interaction)) {
      await interaction.reply({ content: 'Only administrators can prune tickets.', flags: EPHEMERAL });
      return true;
    }

    const guild = interaction.guild ?? await interaction.client.guilds.fetch(process.env.GUILD_ID).catch(() => null);
    if (!guild) {
      await interaction.reply({ content: 'Could not find the server.', flags: EPHEMERAL });
      return true;
    }

    const doomed = await collectPrunableTickets(guild);
    if (doomed.length === 0) {
      await interaction.reply({
        content: `Nothing to prune — no archived ticket channels in <#${TICKET_ARCHIVE_CATEGORY_ID}>.`,
        flags: EPHEMERAL,
      });
      return true;
    }

    // Confirm before deleting: irreversible, scoped to actual tickets only.
    await interaction.reply({
      content:
        `Prune **${doomed.length}** archived ticket channel(s) in <#${TICKET_ARCHIVE_CATEGORY_ID}>?\n` +
        `This permanently deletes those channels. Only actual ticket channels are affected.`,
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('ticket:prunetickets-confirm').setLabel('Confirm Prune').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId('ticket:prunetickets-cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
        ),
      ],
      flags: EPHEMERAL,
    });
    return true;
  }

  return false;
}

export async function handleTicketInteraction(interaction) {
  const customId = interaction.customId ?? '';
  if (!customId.startsWith('ticket:')) return false;

  const [, action, arg] = customId.split(':');
  const isInteractionKind =
    interaction.isButton?.() || interaction.isStringSelectMenu?.() || interaction.isModalSubmit?.();
  if (!isInteractionKind) return false;

  try {
    switch (action) {
      // --- Open the creation dialog ---
      case 'open': {
        pendingTickets.set(pendingKey(interaction), {});
        await interaction.reply(buildProjectMessage());
        return true;
      }

      // --- Step 1: pick a project -> open the details modal ---
      case 'project': {
        if (!interaction.isStringSelectMenu?.()) return true;
        const project = resolveProject(interaction.values?.[0]);
        if (!project) {
          await respondError(interaction, 'That project is no longer available. Open the ticket picker again.');
          return true;
        }
        pendingTickets.set(pendingKey(interaction), {
          projectId: project.id,
          projectLabel: project.label,
        });
        await interaction.showModal(buildDetailsModal(project));
        return true;
      }

      // --- Step 2: brief details -> create the ticket ---
      case 'create': {
        if (!interaction.isModalSubmit?.()) return true;
        const details = interaction.fields.getTextInputValue('details').trim();
        const key = pendingKey(interaction);
        const pending = pendingTickets.get(key) ?? {};
        const project = pending.projectId
          ? { id: pending.projectId, label: pending.projectLabel }
          : { id: 'other', label: 'Other' };

        const inGuild = Boolean(interaction.guildId || interaction.guild);
        await interaction.deferReply(inGuild ? { flags: EPHEMERAL } : {});

        const dmMember = inGuild ? null : await getBotDmMember(interaction);
        if (!inGuild && !dmMember) {
          await interaction.editReply({ content: DM_MEMBERSHIP_REQUIRED });
          return true;
        }
        const guild = dmMember?.guild ?? interaction.guild
          ?? await interaction.client.guilds.fetch(interaction.guildId).catch(() => null);
        if (!guild) {
          await interaction.editReply({ content: 'Could not find the server to create your ticket in.' });
          return true;
        }

        const channel = await createTicketChannel(guild, interaction.user, project);

        const now = new Date().toISOString();
        stmts.insertTicket.run({
          channel_id: channel.id,
          channel_name: channel.name,
          guild_id: guild.id,
          user_id: interaction.user.id,
          username: interaction.user.username ?? interaction.user.tag ?? String(interaction.user.id),
          project: project.id,
          project_label: project.label,
          type: 'inquiry',
          type_label: '',
          details: truncate(details, MAX_DETAILS_LENGTH),
          created_at: now,
        });

        const ticket = stmts.getTicket.get(channel.id);

        const message = await channel.send({
          // Ping the support team in the ticket channel only.
          content: `<@&${TICKET_SUPPORT_ROLE_ID}>`,
          embeds: [buildTicketEmbed(ticket)],
          components: buildTicketComponents(ticket),
          allowedMentions: { roles: [TICKET_SUPPORT_ROLE_ID] },
        });

        stmts.setTicketMessage.run(message.id, channel.id);

        pendingTickets.delete(key);

        const link = inGuild ? `<#${channel.id}>` : `https://discord.com/channels/${guild.id}/${channel.id}`;
        await interaction.editReply({ content: `Your ticket was created: ${link}` });
        return true;
      }

      // --- Claim (support team only) ---
      case 'claim': {
        const ticket = getTicketForInteraction(interaction);
        if (!ticket) {
          await respondError(interaction, 'This channel is not a ticket.');
          return true;
        }
        if (ticket.status === 'closed') {
          await respondError(interaction, 'This ticket is already closed.');
          return true;
        }
        if (!(await isSupportMember(interaction))) {
          await respondError(interaction, 'Only the support team can claim tickets.');
          return true;
        }

        stmts.setTicketClaimed.run(
          interaction.user.id,
          interaction.user.username ?? null,
          ticket.channel_id,
        );
        const updated = stmts.getTicket.get(ticket.channel_id);

        if (interaction.message) {
          await interaction.message
            .edit({ embeds: [buildTicketEmbed(updated)], components: buildTicketComponents(updated) })
            .catch(() => {});
        }

        await interaction.reply({
          content: ticket.claimed_by === interaction.user.id
            ? 'You already claimed this ticket.'
            : `You claimed this ticket.`,
          flags: EPHEMERAL,
        });
        return true;
      }

      // --- Close (staff and ticket members) ---
      case 'close': {
        const ticket = getTicketForInteraction(interaction);
        if (!ticket) {
          await respondError(interaction, 'This channel is not a ticket.');
          return true;
        }
        if (ticket.status === 'closed') {
          await respondError(interaction, 'This ticket is already closed.');
          return true;
        }
        pendingCloses.delete(pendingKey(interaction));
        await interaction.reply(closeConfirmation(interaction.channelId, null));
        return true;
      }

      case 'close-reason': {
        const ticket = getTicketForInteraction(interaction);
        if (!ticket) {
          await respondError(interaction, 'This channel is not a ticket.');
          return true;
        }
        if (ticket.status === 'closed') {
          await respondError(interaction, 'This ticket is already closed.');
          return true;
        }
        await interaction.showModal(closeReasonModal());
        return true;
      }

      case 'close-reason-submit': {
        if (!interaction.isModalSubmit?.()) return true;
        const reason = interaction.fields.getTextInputValue('reason').trim();
        const ticket = getTicketForInteraction(interaction);
        if (!ticket) {
          await respondError(interaction, 'This channel is not a ticket.');
          return true;
        }
        if (ticket.status === 'closed') {
          await respondError(interaction, 'This ticket is already closed.');
          return true;
        }
        pendingCloses.set(pendingKey(interaction), reason);
        await interaction.reply(closeConfirmation(interaction.channelId, reason));
        return true;
      }

      case 'close-confirm': {
        const key = pendingKey(interaction);
        const ticket = getTicketForInteraction(interaction);
        if (!ticket) {
          await respondError(interaction, 'This channel is not a ticket.');
          return true;
        }
        if (ticket.status === 'closed') {
          await respondError(interaction, 'This ticket is already closed.');
          return true;
        }
        const reason = pendingCloses.get(key) ?? null;
        pendingCloses.delete(key);

        // Turn the confirmation itself into the result and remove its buttons.
        await interaction.deferUpdate();
        await closeTicket(interaction.client, ticket, interaction.user, reason);
        await interaction.editReply({ content: 'Ticket closed. A transcript has been posted.', components: [] });
        return true;
      }

      case 'close-cancel': {
        pendingCloses.delete(pendingKey(interaction));
        if (interaction.message) {
          await interaction.update({ content: 'Close cancelled.', components: [] }).catch(() => {});
        } else {
          await interaction.reply({ content: 'Close cancelled.', flags: EPHEMERAL });
        }
        return true;
      }

      // --- /prunetickets confirmation (admins only, scoped to actual tickets) ---
      case 'prunetickets-confirm': {
        if (!interaction.isButton?.()) return true;
        if (!canUseAdminCommands(interaction)) {
          await respondError(interaction, 'Only administrators can prune tickets.');
          return true;
        }
        const guild = interaction.guild ?? await interaction.client.guilds.fetch(process.env.GUILD_ID).catch(() => null);
        if (!guild) {
          await respondError(interaction, 'Could not find the server.');
          return true;
        }
        await interaction.deferUpdate();
        const { total, deleted, failed } = await pruneArchivedTickets(guild);
        await interaction.editReply({
          content:
            `Pruned archived tickets in <#${TICKET_ARCHIVE_CATEGORY_ID}>: **${deleted}** deleted` +
            (failed ? `, **${failed}** failed` : '') +
            (total === 0 ? ' — nothing to prune' : '') + '.',
          components: [],
        });
        return true;
      }

      case 'prunetickets-cancel': {
        await interaction.update({ content: 'Cancelled.', components: [] }).catch(() => {});
        return true;
      }

      // --- Dismiss (DM only) ---
      case 'dismiss': {
        if (interaction.guild) {
          await interaction.reply({ content: 'This button only dismisses DMs.', flags: EPHEMERAL });
          return true;
        }
        await interaction.deferUpdate().catch(() => {});
        await interaction.message?.delete().catch(() => {});
        return true;
      }

      default:
        return true;
    }
  } catch (err) {
    console.error(`[Tickets] Error handling ${customId}:`, err);
    await respondError(interaction, 'Something went wrong with the ticket system. Please try again.');
    return true;
  }
}
