import { Colors, EmbedBuilder } from 'discord.js';
import { TICKET_TRANSCRIPTS_CHANNEL_ID } from './constants.js';

export function getRolePromotion(tiers, heldRoleIds, target) {
  const previousIndex = tiers.findLastIndex(tier => heldRoleIds.has(tier.roleId));
  const targetIndex = tiers.indexOf(target);
  if (targetIndex <= Math.max(0, previousIndex)) return null;
  return { previous: tiers[previousIndex] ?? null, target };
}

async function postTranscript(member, { previous, target }, { track, xp }) {
  const channel = await member.guild.channels.fetch(TICKET_TRANSCRIPTS_CHANNEL_ID);
  if (!channel?.isTextBased() || channel.guildId !== member.guild.id) {
    throw new Error('The transcript channel is unavailable in this server.');
  }

  const embed = new EmbedBuilder()
    .setTitle(`📄 Role Promotion · ${track}`)
    .setColor(Colors.Blue)
    .addFields(
      { name: '👤 Member', value: `<@${member.id}> (\`${member.id}\`)` },
      { name: 'Previous rank', value: previous ? `<@&${previous.roleId}>` : 'No previous rank', inline: true },
      { name: 'New rank', value: `<@&${target.roleId}>`, inline: true },
    )
    .setTimestamp();
  if (xp != null) embed.addFields({ name: 'Total XP', value: xp.toLocaleString('en-US'), inline: true });

  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

async function dmActivityPromotion(member, { target }, xp) {
  const rank = target.emoji ? `${target.emoji} ${target.name}` : target.name;
  const embed = new EmbedBuilder()
    .setTitle('Community Activity level up!')
    .setColor(Colors.Green)
    .setDescription(`You reached **${rank}** in **${member.guild.name}**.`)
    .addFields({ name: 'Total XP', value: xp.toLocaleString('en-US') });
  await member.user.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

export async function reportRolePromotion(member, promotion, { track, xp, dm = false, logger = console }) {
  if (!promotion || !member.guild) return;

  const transcript = postTranscript(member, promotion, { track, xp }).catch(err => {
    logger?.warn?.(`[RolePromotions] Could not log ${track} promotion for ${member.id}: ${err.message}`);
  });
  const notification = dm ? dmActivityPromotion(member, promotion, xp).catch(err => {
    logger?.warn?.(`[RolePromotions] Could not DM ${member.id}: ${err.message}`);
  }) : null;
  await Promise.all([transcript, notification]);
}
