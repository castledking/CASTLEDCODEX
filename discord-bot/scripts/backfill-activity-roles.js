import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';
import { backfillActivityFromHistory } from '../src/activity-roles.js';

// One-shot: count every member's eligible historical messages across all
// readable guild text channels, seed XP (~20 XP/message, 60s cooldown +
// duplicate rules applied), and assign highest-tier activity roles.
// Requires DISCORD_TOKEN + GUILD_ID; bot needs Manage Roles (role above
// activity roles) + Read Message History + View Channel in the channels.
//
// Run locally:   npm run backfill-activity-roles
// Run in Docker: docker compose exec release-bot node scripts/backfill-activity-roles.js
// Pass DRY_RUN=1 to print what would change without writing XP or roles.
const token = process.env.DISCORD_TOKEN;
if (!token) { console.error('DISCORD_TOKEN must be set'); process.exit(1); }

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

client.once('ready', async () => {
  try {
    const stats = await backfillActivityFromHistory(client, {
      guildId: process.env.GUILD_ID?.trim() || null,
      dryRun: process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true',
    });
    console.log(JSON.stringify({
      guildId: stats.guildId, channelsScanned: stats.channelsScanned, messagesScanned: stats.messagesScanned,
      eligibleMessages: stats.eligibleMessages, membersUpdated: stats.membersUpdated, xpGranted: stats.xpGranted,
      rolesAdded: stats.rolesAdded, rolesRemoved: stats.rolesRemoved, errors: stats.errors,
    }, null, 2));
    process.exitCode = stats.errors > 0 ? 1 : 0;
  } catch (err) {
    console.error('[ActivityRoles] Backfill failed:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch(err => { console.error('[ActivityRoles] Login failed:', err.message); process.exit(1); });
