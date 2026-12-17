import 'dotenv/config';
import { startSpigotReminder, handleSpigotReminder } from './spigot-reminder.js';
import { Client, GatewayIntentBits, Events, MessageFlags } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';
import { startServer, syncRoleSubscribers } from './server.js';
import { handleInteraction } from './interactions.js';
import { startDmWorker } from './dm-worker.js';
import { updateGlobalMessage } from './release-message.js';
import { handleSubsCommand } from './subs-command.js';
import { handleHintCommand } from './hint-command.js';
import { startServerAgeRoleManager } from './server-age-roles.js';
import { startActivityRoleManager, reconcileActivityRoles, handleXpCommand } from './activity-roles.js';
import { handleTicketInteraction, handleTicketCommand, syncTicketPanel } from './tickets.js';
import { snapshotRestrictedViolation, reportRestrictedViolation } from './restricted-channels.js';

const VIP_ROLE_ID = process.env.VIP_ROLE_ID?.trim();
const RESTRICTED_CHANNELS = (process.env.RESTRICTED_CHANNELS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once('ready', async () => {
  console.log(`[Bot] Logged in as ${client.user.tag} (${client.user.id})`);
  syncProjects();
  startDmWorker(client);
  startSpigotReminder(client);

  try {
    await updateGlobalMessage(client);
  } catch (err) {
    console.error('[Bot] Failed to create/update global message on startup:', err.message);
  }

  // Sequenced to avoid hammering Discord with concurrent member fetches + role edits.
  await syncRoleSubscribers(client, null).catch(err => {
    console.error('[Bot] Failed to sync role subscribers on startup:', err.message);
  });

  // Ticket system: create or refresh the panel embed in the panel channel.
  try {
    await syncTicketPanel(client);
  } catch (err) {
    console.error('[Tickets] Failed to sync ticket panel:', err.message,
      `| code=${err.code}`, `| method=${err.method}`, `| url=${err.url}`);
    console.error(err.stack ?? err);
  }

  // Server age automatic role manager: full member sweep on (re)build/restart,
  // reconcile new joins, and periodic re-sweeps. Roles live in server-age-roles.md.
  let serverAgeManager = null;
  try {
    serverAgeManager = startServerAgeRoleManager(client);
  } catch (err) {
    console.error('[ServerAgeRoles] Failed to start server age role manager:', err.message);
  }
  if (serverAgeManager?.ready) await serverAgeManager.ready.catch(() => {});

  // XP / activity automatic role manager: award XP on chat + assign activity roles.
  try {
    startActivityRoleManager(client);
  } catch (err) {
    console.error('[ActivityRoles] Failed to start activity role manager:', err.message);
  }

  // Reconcile activity roles from stored XP across every member on (re)build.
  await reconcileActivityRoles(client).catch(err => {
    console.error('[ActivityRoles] Failed to reconcile activity roles on startup:', err.message);
  });
});

function hasVipRole(member) {
  if (!VIP_ROLE_ID) return false;
  return member.roles.cache.has(VIP_ROLE_ID);
}

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild) return;
  if (message.author.bot) return;

  const wasHint = await handleHintCommand(message);

  if (RESTRICTED_CHANNELS.length === 0) return;
  if (!RESTRICTED_CHANNELS.includes(message.channelId)) return;

  let member = message.member;
  if (!member) {
    member = await message.guild.members.fetch(message.author.id).catch(() => null);
    if (!member) return;
  }

  if (hasVipRole(member)) return;

  console.log(`[ChatFilter] Blocked message from ${message.author.tag} in channel ${message.channelId} - missing VIP role`);

  // Snapshot who/what/when before deleting, so the removal can be reported
  // in the violations log channel afterwards.
  const violation = snapshotRestrictedViolation(message, {
    reason: 'Missing VIP role in a restricted channel',
    removedBy: client.user ? { id: client.user.id, username: client.user.username } : null,
  });

  try {
    await message.delete();
  } catch (e) {
    console.error('[ChatFilter] Error handling restricted channel message:', e);
    return;
  }

  violation.removedAt = new Date();

  // Report the removed message (never throws, so it can't undo the removal).
  await reportRestrictedViolation(client, violation);

  try {
    // For a hint command the embed already answered; only nag on plain chat.
    if (!wasHint) {
      await message.reply({
        content: "You can't chat in this channel",
        flags: MessageFlags.Ephemeral
      });
    }
  } catch (e) {
    console.error('[ChatFilter] Error handling restricted channel message:', e);
  }
});

client.on('interactionCreate', (interaction) => {
  Promise.resolve()
    .then(async () => {
      if (await handleSpigotReminder(interaction)) return;
      if (await handleXpCommand(interaction)) return;
      if (await handleSubsCommand(interaction)) return;
      if (await handleTicketCommand(interaction)) return;
      if (await handleTicketInteraction(interaction)) return;
      await handleInteraction(interaction);
    })
    .catch(async err => {
      console.error('[Bot] Interaction handler error:', err);
      const response = { content: 'The command failed. Check the bot logs for details.', flags: MessageFlags.Ephemeral };
      try {
        if (interaction.deferred) await interaction.editReply({ content: response.content });
        else if (!interaction.replied) await interaction.reply(response);
      } catch (replyErr) {
        console.error('[Bot] Could not report interaction failure:', replyErr.message);
      }
    });
});

client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
  if (!oldMessage.guild) return;
  if (oldMessage.author?.bot) return;
  if (oldMessage.content === newMessage.content) return;
});

client.on(Events.MessageDelete, async (message) => {
  if (!message.guild) return;
  if (message.author?.bot) return;
});

function syncProjects() {
  for (const [id, cfg] of Object.entries(projects)) {
    stmts.upsertProject.run(id, cfg.name, cfg.channel_id);
  }
  console.log('[Bot] Synced', Object.keys(projects).length, 'projects to DB');
}

startServer(client);
client.login(process.env.DISCORD_TOKEN);
