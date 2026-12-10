import { MessageFlags } from 'discord.js';
import { canUseAdminCommands } from './admin-access.js';
import { db, stmts } from './db.js';
import { projects } from './config.js';
import { SUBSCRIBE_ROLE_ID } from './constants.js';
import { sendReleaseDm } from './dm-worker.js';
import { formatProjectVersion } from './downloads.js';

const ALL_PROJECTS = 'all';

function projectIdsFor(selection) {
  if (selection === ALL_PROJECTS) return Object.keys(projects);
  return projects[selection] ? [selection] : [];
}

function projectNames(projectIds) {
  return projectIds.map(id => projects[id]?.name ?? id).join(', ');
}

async function updateSubscriberRole(interaction, userId, subscribed) {
  const guild = interaction.guild ?? await interaction.client.guilds.fetch(process.env.GUILD_ID);
  if (!guild) return 'The subscription was saved, but the configured guild was unavailable.';

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return 'The subscription was saved, but that user is not in the configured guild.';

  try {
    if (subscribed) await member.roles.add(SUBSCRIBE_ROLE_ID);
    else await member.roles.remove(SUBSCRIBE_ROLE_ID);
    return '';
  } catch (err) {
    return `The subscription was saved, but the Updates role could not be changed: ${err.message}`;
  }
}

async function listSubscriptions(interaction) {
  const rows = stmts.getSubscriptionsByUser.all();
  if (!rows.length) {
    await interaction.editReply('No project subscriptions are currently saved.');
    return;
  }

  const lines = rows.map(row => {
    const ids = row.project_ids ? row.project_ids.split(',') : [];
    return `<@${row.user_id}> (\`${row.user_id}\`) — ${projectNames(ids)}`;
  });

  const chunks = [];
  let chunk = '**Subscribed users**\n';
  for (const line of lines) {
    if (`${chunk}${line}\n`.length > 1900) {
      chunks.push(chunk.trimEnd());
      chunk = '';
    }
    chunk += `${line}\n`;
  }
  if (chunk) chunks.push(chunk.trimEnd());

  await interaction.editReply({ content: chunks[0], allowedMentions: { parse: [] } });
  for (const content of chunks.slice(1)) {
    await interaction.followUp({
      content,
      allowedMentions: { parse: [] },
      flags: MessageFlags.Ephemeral,
    });
  }
}

async function mutateSubscriptions(interaction, action) {
  const user = interaction.options.getUser('user', true);
  const selection = interaction.options.getString('project', true);
  const projectIds = projectIdsFor(selection);
  if (!projectIds.length) {
    await interaction.editReply(`Unknown project: ${selection}`);
    return;
  }

  if (action === 'add') {
    db.transaction(() => {
      stmts.subscribe.run(user.id);
      for (const projectId of projectIds) stmts.subscribeProject.run(user.id, projectId);
    })();
  } else {
    db.transaction(() => {
      if (selection === ALL_PROJECTS) stmts.unsubscribeAllProjects.run(user.id);
      else for (const projectId of projectIds) stmts.unsubscribeProject.run(user.id, projectId);
      if (!stmts.hasAnySubscription.get(user.id)) stmts.unsubscribe.run(user.id);
    })();
  }

  const subscribed = Boolean(stmts.hasAnySubscription.get(user.id));
  const roleWarning = await updateSubscriberRole(interaction, user.id, subscribed);
  const verb = action === 'add' ? 'Subscribed' : 'Unsubscribed';
  const relation = action === 'add' ? 'to' : 'from';
  const target = selection === ALL_PROJECTS ? 'all projects' : projectNames(projectIds);
  await interaction.editReply(
    `${verb} ${user} ${relation} **${target}**.${roleWarning ? `\n${roleWarning}` : ''}`,
  );
}

async function testSubscriptions(interaction) {
  const user = interaction.options.getUser('user', true);
  const selection = interaction.options.getString('project', true);
  const projectIds = projectIdsFor(selection);
  if (!projectIds.length) {
    await interaction.editReply(`Unknown project: ${selection}`);
    return;
  }

  const sent = [];
  const missing = [];
  for (const projectId of projectIds) {
    const release = stmts.latestRelease.get(projectId);
    if (!release) {
      missing.push(projects[projectId]?.name ?? projectId);
      continue;
    }
    await sendReleaseDm(interaction.client, user.id, release);
    sent.push(`${projects[projectId]?.name ?? projectId} ${formatProjectVersion(projects[projectId], release.version)}`);
  }

  const messages = [];
  if (sent.length) messages.push(`Sent ${user} test notification${sent.length === 1 ? '' : 's'} for **${sent.join(', ')}**.`);
  if (missing.length) messages.push(`No saved release exists for: **${missing.join(', ')}**.`);
  await interaction.editReply(messages.join('\n') || 'No test notifications were sent.');
}

export async function handleSubsCommand(interaction) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'subs') return false;

  if (!canUseAdminCommands(interaction)) {
    await interaction.reply({
      content: 'Only administrators can use this command.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const action = interaction.options.getSubcommand();

  if (action === 'list') await listSubscriptions(interaction);
  else if (action === 'add' || action === 'remove') await mutateSubscriptions(interaction, action);
  else if (action === 'test') await testSubscriptions(interaction);
  else await interaction.editReply(`Unsupported subcommand: ${action}`);

  return true;
}

