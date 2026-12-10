import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';
import { reconcileServerAgeRoles } from '../src/server-age-roles.js';

// One-shot server age role reconciliation: goes through every member and adds
// the appropriate role for how long they've been in the server, then exits.
// Requires DISCORD_TOKEN and GUILD_ID (GUILD_ID omitted => every guild the bot is in).
// The bot needs the Server Members intent and Manage Roles, and its role must
// sit above the server-age roles in the role list.
const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error('DISCORD_TOKEN must be set');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

client.once('ready', async () => {
  try {
    const stats = await reconcileServerAgeRoles(client, {
      guildId: process.env.GUILD_ID?.trim() || null,
    });
    console.log(JSON.stringify({
      tiers: stats.tiers,
      guildsScanned: stats.guildsScanned,
      membersScanned: stats.membersScanned,
      membersUpdated: stats.membersUpdated,
      rolesAdded: stats.rolesAdded,
      rolesRemoved: stats.rolesRemoved,
      skipped: stats.skipped,
      errors: stats.errors,
    }, null, 2));
    process.exitCode = stats.errors > 0 ? 1 : 0;
  } catch (err) {
    console.error('[ServerAgeRoles] Reconciliation failed:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch(err => {
  console.error('[ServerAgeRoles] Login failed:', err.message);
  process.exit(1);
});
