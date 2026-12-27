import { EmbedBuilder } from 'discord.js';
import { stmts } from './db.js';
import { projects } from './config.js';
import { formatProjectVersion } from './downloads.js';
import { isInauguralRelease } from './release-queue.js';

let discordClient = null;
const MAX_RETRIES = 3;
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];

export function startDmWorker(client) {
  discordClient = client;
  console.log('[DMWorker] Starting Discord delivery loop (1s interval)');
  setInterval(processNextBatch, 1_000);
}

let batchRunning = false;
const DEFAULT_DM_COLOR = 0x5865F2;
const CHESS_DM_COLOR = 0x241F31;

async function processNextBatch() {
  if (!discordClient || batchRunning) return;
  batchRunning = true;

  try {
    const jobs = stmts.nextDeliveryJobs.all();
    if (!jobs.length) return;

    const testTarget = process.env.TEST_TARGET_USER;

    for (const job of jobs) {
      if (testTarget && job.user_id !== testTarget) {
        stmts.markJobFailed.run('skipped:test-target', job.attempts + 1, job.event_id, job.user_id);
        continue;
      }
      // Claim wins the row exclusively; 0 changes means another loop/process already took it.
      const claimed = stmts.claimJob.run(job.event_id, job.user_id);
      if (claimed.changes === 0) continue;
      await deliverDm(job);
    }
  } finally {
    batchRunning = false;
  }
}

export function buildReleaseDmMessage(release) {
  const projectConfig = projects[release.project_id];
  const projectName = projectConfig?.name ?? release.project_id;
  const avatarUrl = projectConfig?.avatar_url;
  const color = release.project_id === 'chess'
    ? CHESS_DM_COLOR
    : (projectConfig?.color ?? DEFAULT_DM_COLOR);
  const notesUrl = projectConfig?.notes_url?.replace('{version}', release.version) || release.release_url;

  const versionName = formatProjectVersion(projectConfig, release.version);
  const versionLink = notesUrl ? `[${versionName}](${notesUrl})` : versionName;
  const inaugural = isInauguralRelease(release.project_id, release.version, projectConfig?.global_send_version);

  const embed = new EmbedBuilder()
    .setColor(color)
    .setDescription(inaugural
      ? `New project: **${projectName}** has released! ${versionLink}`
      : `**${projectName}** has updated to ${versionLink}`)
    .setTimestamp(new Date(release.published_at));

  if (avatarUrl) embed.setThumbnail(avatarUrl);

  const components = [];
  if (release.release_url) {
    components.push({
      type: 1,
      components: [{
        type: 2,
        label: 'View Release',
        style: 5,
        url: release.release_url,
      }],
    });
  }
  components.push({
    type: 1,
    components: [
      {
        type: 2,
        custom_id: 'release:subscribe',
        label: 'Manage Subscriptions',
        style: 2,
      },
      {
        type: 2,
        custom_id: 'release:clear',
        label: 'Clear Notifications',
        style: 4,
        emoji: { name: '🗑️' },
      },
    ],
  });

  return { embeds: [embed], components };
}

export async function sendReleaseDm(client, userId, release) {
  const user = await client.users.fetch(userId, { force: false });
  await user.send(buildReleaseDmMessage(release));
}

async function deliverDm(job) {
  try {
    await sendReleaseDm(discordClient, job.user_id, job);
    stmts.markJobSent.run(job.event_id, job.user_id);
    console.log(`[DMWorker] Sent to ${job.user_id} for ${job.project_id} v${job.version}`);
  } catch (err) {
    const attempt = job.attempts + 1;
    if (err.code === 50007 || err.code === 'CannotDMUser') {
      stmts.markJobFailed.run(err.code ?? err.message, attempt, job.event_id, job.user_id);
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
