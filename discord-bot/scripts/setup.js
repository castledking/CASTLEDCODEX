import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { commands } from '../src/command-definitions.js';

async function setup() {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID;
  if (!token || !clientId) {
    console.error('DISCORD_TOKEN and CLIENT_ID must be set in .env');
    process.exit(1);
  }

  const rest = new REST({ version: '10' }).setToken(token);

  console.log('Registering slash commands...');
  try {
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    if (process.env.GUILD_ID) {
      // Give the configured server an immediate update to /follow as well.
      const { name, description, options } = commands.find(command => command.name === 'follow');
      await rest.post(Routes.applicationGuildCommands(clientId, process.env.GUILD_ID), {
        body: { name, description, options },
      });
    }
    console.log('Slash commands registered successfully.');
  } catch (err) {
    console.error('Failed to register commands:', err);
    process.exit(1);
  }
}

setup();
