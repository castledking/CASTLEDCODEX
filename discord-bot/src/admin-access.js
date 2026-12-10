import { PermissionFlagsBits } from 'discord.js';

export const ADMIN_ROLE_ID = process.env.ADMIN_ROLE_ID?.trim() || '1399830738957893792';

export function canUseAdminCommands(interaction) {
  if (!interaction.guildId && !interaction.guild) return false;

  const permissions = interaction.memberPermissions ?? interaction.member?.permissions;
  if (permissions?.has?.(PermissionFlagsBits.Administrator)) return true;

  const roles = interaction.member?.roles;
  return Array.isArray(roles)
    ? roles.includes(ADMIN_ROLE_ID)
    : Boolean(roles?.cache?.has(ADMIN_ROLE_ID));
}
