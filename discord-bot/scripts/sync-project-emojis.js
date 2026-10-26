import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { REST, Routes } from 'discord.js';

// Application-owned emojis use the existing project icons and don't need guild emoji permissions.
// Rerunning reuses names and IDs rather than creating duplicate icons.
const configPath = new URL('../projects.json', import.meta.url);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const token = process.env.DISCORD_TOKEN;
const applicationId = process.env.CLIENT_ID;
if (!token || !applicationId) throw new Error('DISCORD_TOKEN and CLIENT_ID must be set');
const rest = new REST({ version: '10' }).setToken(token);
const { items } = await rest.get(Routes.applicationEmojis(applicationId));
const existing = new Map(items.map(emoji => [emoji.name, emoji]));

for (const [id, project] of Object.entries(config.projects)) {
  if (project.emoji?.name && !project.emoji.id) {
    console.log(`${project.name}: ${project.emoji.name}`);
    continue;
  }
  const name = `project_${id}`.slice(0, 32);
  let emoji = existing.get(name);
  if (!emoji) {
    const response = await fetch(project.emoji_image_url || project.avatar_url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`${project.name}: icon returned HTTP ${response.status}`);
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'].includes(mime)) {
      throw new Error(`${project.name}: unsupported icon type ${mime}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 256 * 1024) throw new Error(`${project.name}: icon exceeds Discord's 256 KiB limit`);
    emoji = await rest.post(Routes.applicationEmojis(applicationId), {
      body: { name, image: `data:${mime};base64,${bytes.toString('base64')}` },
    });
  }
  project.emoji = { id: emoji.id, name: emoji.name };
  // Save each success, so an interrupted run keeps its progress.
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`${project.name}: ${emoji.name} (${emoji.id})`);
}
