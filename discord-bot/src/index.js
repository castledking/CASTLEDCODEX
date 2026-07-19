import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';
import { startServer, syncRoleSubscribers } from './server.js';
import { handleInteraction } from './interactions.js';
import { startDmWorker } from './dm-worker.js';
import { updateGlobalMessage } from './release-message.js';

const SUBSCRIBE_ROLE_ID = '1400394882727673906';

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

export { SUBSCRIBE_ROLE_ID };

client.once('ready', async () => {
  console.log(`[Bot] Logged in as ${client.user.tag} (${client.user.id})`);
  syncProjects();
  startDmWorker(client);

  try {
    await updateGlobalMessage(client);
  } catch (err) {
    console.error('[Bot] Failed to create/update global message on startup:', err.message);
  }

  syncRoleSubscribers(client, null).catch(err => {
    console.error('[Bot] Failed to sync role subscribers on startup:', err.message);
  });
});

client.on('interactionCreate', (interaction) => {
  handleInteraction(interaction).catch(err => {
    console.error('[Bot] Interaction handler error:', err);
  });
});

function syncProjects() {
  for (const [id, cfg] of Object.entries(projects)) {
    stmts.upsertProject.run(id, cfg.name, cfg.channel_id);
  }
  console.log('[Bot] Synced', Object.keys(projects).length, 'projects to DB');
}

startServer(client);
client.login(process.env.DISCORD_TOKEN);
