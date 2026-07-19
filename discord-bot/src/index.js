import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';
import { startServer } from './server.js';
import { handleInteraction } from './interactions.js';
import { startDmWorker } from './dm-worker.js';

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once('ready', () => {
  console.log(`[Bot] Logged in as ${client.user.tag} (${client.user.id})`);
  syncProjects();
  startDmWorker(client);
});

client.on('interactionCreate', (interaction) => {
  handleInteraction(interaction).catch(err => {
    console.error('[Bot] Interaction handler error:', err);
  });
});

function syncProjects() {
  for (const [id, cfg] of Object.entries(projects)) {
    stmts.upsertProject.run(id, cfg.name, cfg.channel_id, cfg.message_id || null);
  }
  console.log('[Bot] Synced', Object.keys(projects).length, 'projects to DB');
}

startServer(client);
client.login(process.env.DISCORD_TOKEN);
