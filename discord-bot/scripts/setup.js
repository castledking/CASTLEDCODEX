import 'dotenv/config';
import { REST, Routes } from 'discord.js';

const commands = [
  {
    name: 'release',
    description: 'Test the release notification system',
    default_member_permissions: '32', // Administrator
    options: [
      {
        name: 'project',
        description: 'Project ID',
        type: 3, // STRING
        required: true,
      },
      {
        name: 'version',
        description: 'Version string',
        type: 3,
        required: true,
      },
    ],
  },
];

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
    console.log('Slash commands registered successfully.');
  } catch (err) {
    console.error('Failed to register commands:', err);
    process.exit(1);
  }
}

setup();
