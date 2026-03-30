/**
 * Discord bot: /verify <platform> [user], /licenses, /unverify (admin), /list-verified (admin).
 * No /license-code. License data in data/authorized_licenses.json.
 */

import 'dotenv/config';
import { Client, Events, GatewayIntentBits, REST, Routes, SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from 'discord.js';
import * as verification from './verification.js';
import * as licenses from './licenses.js';
import { getResource } from './spiget.js';
import { parseSpigotProfileLink } from './spigot-profile.js';
import { startApiServer } from './api-server.js';

const BOT_TOKEN = process.env.BOT_TOKEN?.trim();
const CLIENT_ID = process.env.CLIENT_ID?.trim();
const VERIFIED_ROLE_ID = process.env.VERIFIED_ROLE_ID?.trim();
const ADMIN_ROLE_ID = process.env.ADMIN_ROLE_ID?.trim();
const PREMIUM_ROLE_ID = process.env.PREMIUM_ROLE_ID?.trim() || '1399832155005390859';
const VIP_ROLE_ID = process.env.VIP_ROLE_ID?.trim() || '1399830738957893792';
// Comma-separated channel IDs where only VIP_ROLE_ID members can chat
const RESTRICTED_CHANNELS = (process.env.RESTRICTED_CHANNELS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

// Same as sync script: RESOURCE_IDS or DEFAULT_RESOURCE_ID, comma-separated
const RESOURCE_IDS = (process.env.RESOURCE_IDS || process.env.DEFAULT_RESOURCE_ID || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const PLATFORMS = ['SpigotMC', 'BuiltByBit', 'Polymart'];
const MODAL_VERIFY_SPIGOT = 'verify_spigot';
// Non-admins can only run /verify in this channel
const VERIFY_CHANNEL_ID = process.env.VERIFY_CHANNEL_ID?.trim() || '1468690171259256884';

if (!BOT_TOKEN || !CLIENT_ID) {
  console.error('Set BOT_TOKEN and CLIENT_ID in .env');
  process.exit(1);
}

const client = new Client({ 
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] 
});

function hasAdmin(member) {
  if (!ADMIN_ROLE_ID) return member.permissions.has('Administrator');
  return member.roles.cache.has(ADMIN_ROLE_ID);
}

function hasVipRole(member) {
  if (!VIP_ROLE_ID) return false;
  return member.roles.cache.has(VIP_ROLE_ID);
}

function maskKey(key) {
  if (!key || key.length < 8) return '****';
  return key.slice(0, 4) + '…' + key.slice(-4);
}

function getDiscordTag(user) {
  if (!user) return null;
  const d = user.discriminator;
  return d && d !== '0' ? `${user.username}#${d}` : user.username;
}

client.once(Events.ClientReady, () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on(Events.MessageCreate, async (message) => {
  // Skip if no restricted channels configured, or message is in DMs, or user is admin
  if (RESTRICTED_CHANNELS.length === 0) {
    console.log('[ChatFilter] No restricted channels configured');
    return;
  }
  if (!message.guild) return;
  if (message.author.bot) return;
  
  // Check if the channel is restricted
  if (!RESTRICTED_CHANNELS.includes(message.channelId)) return;
  
  // Check if user has VIP role or admin
  const member = message.member;
  if (!member) return;
  
  if (hasAdmin(member) || hasVipRole(member)) return;
  
  console.log(`[ChatFilter] Blocked message from ${message.author.tag} in channel ${message.channelId} - missing VIP role`);
  
  // User doesn't have the required role - delete their message and reply ephemerally
  try {
    await message.delete();
    await message.reply({
      content: "You can't chat in this channel",
      flags: MessageFlags.Ephemeral
    });
  } catch (e) {
    console.error('[ChatFilter] Error handling restricted channel message:', e);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  // Modal submit: verify SpigotMC (customId = verify_spigot:<targetDiscordId>)
  if (interaction.isModalSubmit() && interaction.customId?.startsWith(MODAL_VERIFY_SPIGOT + ':')) {
    const isAdminModal = hasAdmin(interaction.member);
    if (!isAdminModal && interaction.channelId !== VERIFY_CHANNEL_ID) {
      await interaction.reply({ content: 'You can only use verify in the designated channel.', ephemeral: true });
      return;
    }
    const targetDiscordId = interaction.customId.slice((MODAL_VERIFY_SPIGOT + ':').length);
    const profileLink = interaction.fields.getTextInputValue('profile_link')?.trim();
    if (!profileLink) {
      await interaction.reply({ content: 'No profile link provided.', ephemeral: true });
      return;
    }
    const spigotId = parseSpigotProfileLink(profileLink);
    if (!spigotId) {
      await interaction.reply({ content: 'Invalid SpigotMC profile link. Use a URL like https://www.spigotmc.org/members/username.12345/', ephemeral: true });
      return;
    }
    const isAdmin = isAdminModal;
    const targetUserId = targetDiscordId && isAdmin ? targetDiscordId : interaction.user.id;
    const targetUser = targetUserId === interaction.user.id ? interaction.user : await client.users.fetch(targetUserId).catch(() => null);
    if (targetUserId !== interaction.user.id && !targetUser) {
      await interaction.reply({ content: 'Could not find that user.', ephemeral: true });
      return;
    }
    if (RESOURCE_IDS.length === 0) {
      await interaction.reply({ content: 'No resource IDs configured (RESOURCE_IDS or DEFAULT_RESOURCE_ID in .env).', ephemeral: true });
      return;
    }
    let verifiedFor = [];
    for (const rid of RESOURCE_IDS) {
      const ok = await verification.isVerifiedBySpigotId(rid, spigotId) || await verification.isVerifiedByDiscord(rid, getDiscordTag(targetUser));
      if (ok) verifiedFor.push(rid);
    }
    // Try to scrape Discord username from the provided profile link (best-effort)
    let scrapedDiscord = await verification.scrapeDiscordFromProfileLink(profileLink).catch(() => null);
    // Sanitize scraped username: allow characters common in Discord names (no discriminator)
    if (scrapedDiscord && !/^[A-Za-z0-9][A-Za-z0-9_.-]{1,31}$/.test(String(scrapedDiscord).trim())) {
      scrapedDiscord = null;
    }
    // If the profile exists in the authorized licenses store (editor-backend file), link it here.
    // Prefer the Discord account username we have from the interaction (no discriminator)
    const discordToStore = (targetUser && targetUser.username) ? targetUser.username : scrapedDiscord;
    const linkedKey = await licenses.linkDiscordToProfile(profileLink, discordToStore, targetUserId).catch(() => null);
    if (linkedKey) console.log(`Linked profile ${profileLink} -> key ${linkedKey}`);
    // If we successfully linked the profile into the license store, consider the user verified
    // (authorized_licenses.json is the source-of-truth for allowed purchasers).
    if (linkedKey) {
      verifiedFor = [...RESOURCE_IDS];
    }
    if (!linkedKey) {
      await interaction.reply({
        content: 'That profile URL is not yet present in our license store. If you purchased the plugin, wait a few minutes for the VPS to sync or open a support ticket for manual verification.',
        ephemeral: true,
      });
      return;
    }
    if (isAdmin && targetUserId !== interaction.user.id && verifiedFor.length === 0) {
      for (const rid of RESOURCE_IDS) {
        await verification.addVerifiedSpigot(rid, profileLink);
      }
      verifiedFor = [...RESOURCE_IDS];
    }
    if (verifiedFor.length === 0) {
      await interaction.reply({
        content: "You're not verified for any of our resources. Add your Discord to your Spigot profile and ask the author to run the sync script, or ask an admin to verify you.",
        ephemeral: true,
      });
      return;
    }
    // Use existing linked key if present, otherwise create/get one for the user
    const key = linkedKey || await licenses.getOrCreateLicenseForUser(targetUserId);
    if (targetUser) {
      try {
        let guild = interaction.guild;
        if (!guild && interaction.guildId) {
          try {
            guild = await client.guilds.fetch(interaction.guildId);
          } catch (e) {
            console.error('Failed to fetch guild for role assignment:', e);
          }
        }
        if (!guild) {
          console.log('No guild available on interaction to assign roles. guildId=', interaction.guildId);
        } else {
          let member = null;
          try {
            member = await guild.members.fetch(targetUserId);
          } catch (e) {
            console.error('Failed to fetch member for role assignment:', e);
          }
          if (!member) {
            console.log('Member not found in guild for role assignment:', targetUserId);
          } else {
            if (VERIFIED_ROLE_ID) {
              try {
                await member.roles.add(VERIFIED_ROLE_ID);
                console.log(`Added verified role ${VERIFIED_ROLE_ID} to user ${targetUserId}`);
              } catch (e) {
                console.error('Failed to add VERIFIED_ROLE_ID:', e);
              }
            }
            if (PREMIUM_ROLE_ID) {
              try {
                await member.roles.add(PREMIUM_ROLE_ID);
                console.log(`Added premium role ${PREMIUM_ROLE_ID} to user ${targetUserId}`);
              } catch (e) {
                console.error('Failed to add PREMIUM_ROLE_ID:', e);
              }
            }
          }
        }
      } catch (e) {
        console.error('Error during role assignment flow:', e);
      }
    }
    await interaction.reply({
      content: 'You have successfully verified your Discord user — you can now run /licenses to view and manage your keys.',
      ephemeral: true,
    });
    return;
  }

  if (interaction.isButton() && interaction.customId?.startsWith('license_reset_')) {
    const key = interaction.customId.replace('license_reset_', '');
    const license = await licenses.getLicenseByDiscordUser(interaction.user.id);
    if (!license || license.key !== key) {
      await interaction.reply({ content: 'This license is not yours.', ephemeral: true });
      return;
    }
    await licenses.resetIps(key);
    await interaction.update({ content: 'IPs reset. You can register new servers on next plugin start.', components: [] });
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  const commandName = interaction.commandName;

  if (commandName === 'licenses') {
    const license = await licenses.getLicenseByDiscordUser(interaction.user.id);
    if (!license) {
      await interaction.reply({ content: 'You don’t have a license yet Use `/verify SpigotMC` (or another platform) to get one, or wait for MC License to sync if you bought on Spigot.', ephemeral: true });
      return;
    }
    const info = await licenses.getLicenseInfo(license.key);
    const used = (info?.ips?.length) ?? 0;
    const max = info?.maxIps ?? 2;
    const ipsLine = (info?.ips?.length) ? info.ips.join(', ') : 'none';
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`license_reset_${license.key}`).setLabel('Reset IPs').setStyle(ButtonStyle.Secondary)
    );
    await interaction.reply({
      content: `**Your license**\nKey: ||${license.key}||\nIPs: ${used}/${max}\nRegistered: ${ipsLine}\n\nUse **Reset IPs** to clear and re-register servers.`,
      components: [row],
      ephemeral: true,
    });
    return;
  }

  if (commandName === 'verify') {
    const platform = interaction.options.getString('platform');
    const targetUserOption = interaction.options.getUser('user');
    const isAdminVerify = hasAdmin(interaction.member);
    // If user is verifying themselves and they already have the premium role, short-circuit.
    if (!targetUserOption) {
      try {
        let member = interaction.member;
        if (!member && interaction.guildId) {
          member = await client.guilds.fetch(interaction.guildId).then(g => g.members.fetch(interaction.user.id)).catch(() => null);
        }
        if (member && PREMIUM_ROLE_ID && member.roles && member.roles.cache && member.roles.cache.has(PREMIUM_ROLE_ID)) {
          await interaction.reply({ content: 'You are already verified and have the premium role — run /licenses to view and manage your licenses.', ephemeral: true });
          return;
        }
      } catch (e) {
        // ignore errors and continue to verification flow
      }
    }
    if (!isAdminVerify && interaction.channelId !== VERIFY_CHANNEL_ID) {
      await interaction.reply({ content: 'You can only use /verify in the designated channel.', ephemeral: true });
      return;
    }
    if (!PLATFORMS.includes(platform)) {
      await interaction.reply({ content: `Platform must be one of: ${PLATFORMS.join(', ')}.`, ephemeral: true });
      return;
    }
    if (platform !== 'SpigotMC') {
      await interaction.reply({ content: 'Only SpigotMC is supported for now. BuiltByBit and Polymart coming later.', ephemeral: true });
      return;
    }
    if (targetUserOption && !isAdminVerify) {
      await interaction.reply({ content: 'Only admins can verify another user. Omit the user to verify yourself.', ephemeral: true });
      return;
    }
    const targetDiscordId = targetUserOption ? targetUserOption.id : interaction.user.id;
    const modal = new ModalBuilder()
      .setCustomId(`${MODAL_VERIFY_SPIGOT}:${targetDiscordId}`)
      .setTitle('SpigotMC profile')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('profile_link')
            .setLabel('Your SpigotMC profile URL')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('https://www.spigotmc.org/members/username.12345/')
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return;
  }

  if (commandName === 'unverify' && hasAdmin(interaction.member)) {
    const platform = interaction.options.getString('platform');
    const targetUser = interaction.options.getUser('user');
    if (!targetUser) {
      await interaction.reply({ content: 'User is required for /unverify.', ephemeral: true });
      return;
    }
    if (platform !== 'SpigotMC') {
      await interaction.reply({ content: 'Only SpigotMC is supported for now.', ephemeral: true });
      return;
    }
    const tag = getDiscordTag(targetUser);
    let removed = 0;
    for (const rid of RESOURCE_IDS) {
      const ok = await verification.removeVerified(rid, tag);
      if (ok) removed++;
    }
    await interaction.reply({ content: removed ? `Removed \`${tag}\` from verification for ${removed} resource(s).` : `No verification entries found for ${tag}.`, ephemeral: true });
    return;
  }

  if (commandName === 'list-verified' && hasAdmin(interaction.member)) {
    const resourceId = interaction.options.getString('resource_id');
    if (!resourceId) {
      await interaction.reply({ content: 'Need resource_id.', ephemeral: true });
      return;
    }
    const { discord, spigot } = await verification.listVerified(resourceId);
    const d = discord.length ? `Discord: ${discord.join(', ')}` : '';
    const s = spigot.length ? `Spigot IDs: ${spigot.join(', ')}` : '';
    await interaction.reply({ content: [d, s].filter(Boolean).join('\n') || 'No one verified.', ephemeral: true });
    return;
  }
});

async function registerCommands() {
  const rest = new REST().setToken(BOT_TOKEN);
  const verifyCmd = new SlashCommandBuilder()
    .setName('verify')
    .setDescription('Verify your purchase (SpigotMC, etc.)')
    .addStringOption(o => o.setName('platform').setDescription('Platform').setRequired(true).addChoices(
      { name: 'SpigotMC', value: 'SpigotMC' },
      { name: 'BuiltByBit', value: 'BuiltByBit' },
      { name: 'Polymart', value: 'Polymart' }
    ))
    .addUserOption(o => o.setName('user').setDescription('(Admin only) Verify this user').setRequired(false));
  const unverifyCmd = new SlashCommandBuilder()
    .setName('unverify')
    .setDescription('(Admin) Remove a user from verified list')
    .addStringOption(o => o.setName('platform').setDescription('Platform').setRequired(true).addChoices(
      { name: 'SpigotMC', value: 'SpigotMC' },
      { name: 'BuiltByBit', value: 'BuiltByBit' },
      { name: 'Polymart', value: 'Polymart' }
    ))
    .addUserOption(o => o.setName('user').setDescription('User to unverify').setRequired(true));
  const commands = [
    verifyCmd,
    new SlashCommandBuilder().setName('licenses').setDescription('View your license (from VPS); reset IPs if you own it, or see empty if none yet'),
    unverifyCmd,
    new SlashCommandBuilder().setName('list-verified').setDescription('(Admin) List verified for a resource').addStringOption(o => o.setName('resource_id').setDescription('Resource ID').setRequired(true)),
  ].map(c => c.toJSON());
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  console.log('Slash commands registered (verify, licenses, unverify, list-verified).');
}

async function main() {
  await registerCommands();
  startApiServer();
  await client.login(BOT_TOKEN);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
