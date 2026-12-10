export const DM_MEMBERSHIP_REQUIRED = 'I couldn’t verify your CASTLED CODEX membership. Make sure you’re in the server and try again.';

export async function getBotDmMember(interaction) {
  const guildId = process.env.GUILD_ID?.trim();
  if (!guildId) return null;

  const guild = await interaction.client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return null;
  return guild.members.fetch({ user: interaction.user.id, force: true }).catch(() => null);
}
