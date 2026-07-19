import { EmbedBuilder } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';

let discordClient = null;
const MAX_RETRIES = 3;
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000]; // 1m, 5m, 15m

export function startDmWorker(client) {
  discordClient = client;
  console.log('[DMWorker] Starting delivery loop (1s interval)');
  setInterval(processNextBatch, 1_000);
}

async function processNextBatch() {
  if (!discordClient) return;

  const jobs = stmts.nextDeliveryJobs.all();
  if (!jobs.length) return;

  for (const job of jobs) {
    stmts.claimJob.run(job.event_id, job.user_id);
    await deliverDm(job);
  }
}

async function deliverDm(job) {
  const projectConfig = projects[job.project_id];
  const embed = new EmbedBuilder()
    .setTitle(`New Release: ${job.title}`)
    .setDescription(`**${job.title}** v${job.version} has been released.`)
    .setColor(projectConfig?.color ?? 0x5865F2)
    .setTimestamp(new Date(job.published_at));

  if (job.release_url) embed.setURL(job.release_url);
  if (job.download_url) {
    embed.addFields({ name: 'Download', value: `[Click here](${job.download_url})` });
  }

  const components = [];
  if (job.release_url) {
    components.push({
      type: 1, // ActionRow
      components: [{
        type: 2, // Button
        label: 'View on GitHub',
        style: 5, // Link
        url: job.release_url,
      }],
    });
  }

  try {
    const user = await discordClient.users.fetch(job.user_id, { force: false });
    await user.send({ embeds: [embed], components });
    stmts.markJobSent.run(job.event_id, job.user_id);
    console.log(`[DMWorker] Sent to ${job.user_id} for ${job.project_id} v${job.version}`);
  } catch (err) {
    const attempt = job.attempts + 1;
    if (err.code === 50007) {
      // Cannot send messages to this user — don't retry
      stmts.markJobFailed.run(err.code, attempt, job.event_id, job.user_id);
      console.warn(`[DMWorker] User ${job.user_id} has DMs disabled, marking failed`);
      return;
    }
    if (attempt >= MAX_RETRIES) {
      stmts.markJobFailed.run(err.message.slice(0, 500), attempt, job.event_id, job.user_id);
      console.error(`[DMWorker] Giving up on ${job.user_id} after ${attempt} attempts:`, err.message);
      return;
    }
    const delayMin = Math.ceil(RETRY_DELAYS_MS[attempt - 1] / 60_000);
    stmts.markJobRetry.run(delayMin, err.message.slice(0, 500), attempt, job.event_id, job.user_id);
    console.warn(`[DMWorker] Retry ${attempt}/${MAX_RETRIES} for ${job.user_id} in ${delayMin}m:`, err.message);
  }
}
