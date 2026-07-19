import { readJson, writeJson, now } from '../db.js';
import { newLeaseToken } from '../ids.js';
import { FULFILLMENT, assertFulfillmentTransition } from '../states.js';
import { config } from '../config.js';
import { log } from '../logger.js';

const LEASE_MIN = 15;
const LEASE_MAX = 600;

/**
 * Atomically claim up to `batchSize` queued jobs for a server.
 * Claims are optimistic per row: an UPDATE guarded by the previous status and
 * lease wins or loses atomically, so two servers (or two polls) can never
 * claim the same job twice.
 */
export async function claimJobs(db, { serverId, batchSize = 10, leaseSeconds = 60 }) {
  const lease = Math.min(Math.max(Number(leaseSeconds) || 60, LEASE_MIN), LEASE_MAX);
  const limit = Math.min(Math.max(Number(batchSize) || 10, 1), 25);
  const ts = now();

  const candidates = await db('fulfillment_jobs')
    .where('server_id', serverId)
    .where('available_at', '<=', ts)
    .where(function () {
      this.where('status', FULFILLMENT.QUEUED)
        .orWhere(function () {
          // expired lease -> reclaimable
          this.whereIn('status', [FULFILLMENT.CLAIMED, FULFILLMENT.RUNNING])
            .where('lease_expires_at', '<', ts);
        });
    })
    .orderBy('created_at', 'asc')
    .limit(limit);

  const claimed = [];
  for (const job of candidates) {
    const leaseToken = newLeaseToken();
    const leaseExpires = new Date(Date.now() + lease * 1000).toISOString();
    const updated = await db('fulfillment_jobs')
      .where({ id: job.id, status: job.status })
      .where(function () {
        if (job.lease_token) this.where('lease_token', job.lease_token);
        else this.whereNull('lease_token');
      })
      .update({
        status: FULFILLMENT.CLAIMED,
        lease_owner: serverId,
        lease_token: leaseToken,
        lease_expires_at: leaseExpires,
        attempt_count: job.attempt_count + 1,
        claimed_at: ts,
        updated_at: ts,
      });
    if (updated !== 1) continue; // lost the race

    const order = await db('orders').where({ id: job.order_id }).first();
    await db('orders').where({ id: job.order_id }).update({ fulfillment_status: FULFILLMENT.CLAIMED, updated_at: ts });
    await db('fulfillment_attempts').insert({
      job_id: job.id,
      server_id: serverId,
      attempt_number: job.attempt_count + 1,
      commands: job.commands,
      started_at: ts,
    });

    claimed.push({
      jobId: job.id,
      leaseToken,
      leaseExpiresAt: leaseExpires,
      orderReference: order?.reference,
      username: job.username,
      playerRequirement: job.player_requirement,
      attempt: job.attempt_count + 1,
      commands: readJson(job.commands, []),
    });
  }

  if (claimed.length) log.info('jobs.claimed', { serverId, count: claimed.length });
  return claimed;
}

async function loadLeasedJob(db, jobId, leaseToken, serverId) {
  if (typeof leaseToken !== 'string' || leaseToken.length < 16) return null;
  const job = await db('fulfillment_jobs').where({ id: jobId }).first();
  if (!job) return null;
  if (job.lease_token !== leaseToken || job.lease_owner !== serverId) return null;
  return job;
}

export async function heartbeatJob(db, { jobId, leaseToken, serverId, leaseSeconds = 60 }) {
  const job = await loadLeasedJob(db, jobId, leaseToken, serverId);
  if (!job) return null;
  if (![FULFILLMENT.CLAIMED, FULFILLMENT.RUNNING].includes(job.status)) return null;
  const lease = Math.min(Math.max(Number(leaseSeconds) || 60, LEASE_MIN), LEASE_MAX);
  const leaseExpires = new Date(Date.now() + lease * 1000).toISOString();
  await db('fulfillment_jobs').where({ id: job.id }).update({
    status: FULFILLMENT.RUNNING,
    lease_expires_at: leaseExpires,
    updated_at: now(),
  });
  return { leaseExpiresAt: leaseExpires };
}

/**
 * Complete a job. Duplicate completion reports are safe: the first one wins,
 * later ones are acknowledged without changing state.
 */
export async function completeJob(db, { jobId, leaseToken, serverId, results = [] }) {
  return db.transaction(async (trx) => {
    const job = await loadLeasedJob(trx, jobId, leaseToken, serverId);
    if (!job) {
      const done = await trx('fulfillment_jobs').where({ id: jobId }).first();
      if (done && [FULFILLMENT.SUCCEEDED, FULFILLMENT.PARTIALLY_SUCCEEDED].includes(done.status)) {
        return { ok: true, duplicate: true };
      }
      return null;
    }
    if ([FULFILLMENT.SUCCEEDED, FULFILLMENT.PARTIALLY_SUCCEEDED].includes(job.status)) {
      return { ok: true, duplicate: true };
    }

    const list = Array.isArray(results) ? results.slice(0, 50) : [];
    const failedCount = list.filter((r) => r && r.ok === false).length;
    const status = failedCount === 0
      ? FULFILLMENT.SUCCEEDED
      : (failedCount === list.length ? FULFILLMENT.FAILED : FULFILLMENT.PARTIALLY_SUCCEEDED);

    assertFulfillmentTransition(job.status, status);
    const ts = now();

    await trx('fulfillment_jobs').where({ id: job.id }).update({
      status,
      lease_token: null,
      lease_owner: null,
      lease_expires_at: null,
      last_error: failedCount ? `${failedCount}/${list.length} commands failed` : null,
      completed_at: ts,
      updated_at: ts,
    });
    await trx('fulfillment_attempts')
      .where({ job_id: job.id, attempt_number: job.attempt_count })
      .update({
        results: writeJson(sanitizeResults(list)),
        completed_at: ts,
      });

    const orderUpdate = { fulfillment_status: status, updated_at: ts };
    if (status === FULFILLMENT.SUCCEEDED) {
      orderUpdate.fulfilled_at = ts;
      if (job.kind === 'reversal') {
        orderUpdate.fulfillment_status = FULFILLMENT.REVERSED;
        orderUpdate.refund_status = 'REVERSED';
      }
    } else {
      orderUpdate.needs_review = true;
    }
    await trx('orders').where({ id: job.order_id }).update(orderUpdate);

    log.info('job.completed', { jobId: job.id, orderId: job.order_id, status, failedCount });
    return { ok: true, status };
  });
}

/**
 * Report a job failure. `code: "player_offline"` on ONLINE_REQUIRED jobs
 * reschedules instead of failing; other failures retry with backoff up to
 * maxAttempts, then land in REQUIRES_REVIEW.
 */
export async function failJob(db, { jobId, leaseToken, serverId, code = 'error', message = '' }) {
  return db.transaction(async (trx) => {
    const job = await loadLeasedJob(trx, jobId, leaseToken, serverId);
    if (!job) return null;
    if (![FULFILLMENT.CLAIMED, FULFILLMENT.RUNNING].includes(job.status)) return { ok: true, duplicate: true };

    const ts = now();
    const cleanMessage = String(message || '').slice(0, 500);

    await trx('fulfillment_attempts')
      .where({ job_id: job.id, attempt_number: job.attempt_count })
      .update({ results: writeJson([{ ok: false, code, message: cleanMessage }]), completed_at: ts });

    if (code === 'player_offline' && job.player_requirement === 'ONLINE_REQUIRED') {
      if (job.expires_at && job.expires_at < ts) {
        await trx('fulfillment_jobs').where({ id: job.id }).update({
          status: FULFILLMENT.REQUIRES_REVIEW,
          lease_token: null, lease_owner: null, lease_expires_at: null,
          last_error: 'Player never came online before job expiry',
          updated_at: ts,
        });
        await trx('orders').where({ id: job.order_id }).update({
          fulfillment_status: FULFILLMENT.REQUIRES_REVIEW, needs_review: true, updated_at: ts,
        });
        return { ok: true, status: FULFILLMENT.REQUIRES_REVIEW };
      }
      // waiting for the player is not an attempt against the retry budget
      await trx('fulfillment_jobs').where({ id: job.id }).update({
        status: FULFILLMENT.QUEUED,
        attempt_count: Math.max(0, job.attempt_count - 1),
        lease_token: null, lease_owner: null, lease_expires_at: null,
        last_error: 'Waiting for player to come online',
        available_at: new Date(Date.now() + config.fulfillment.onlineRetrySeconds * 1000).toISOString(),
        updated_at: ts,
      });
      await trx('orders').where({ id: job.order_id }).update({ fulfillment_status: FULFILLMENT.QUEUED, updated_at: ts });
      return { ok: true, status: FULFILLMENT.QUEUED, waitingForPlayer: true };
    }

    if (job.attempt_count >= config.fulfillment.maxAttempts) {
      await trx('fulfillment_jobs').where({ id: job.id }).update({
        status: FULFILLMENT.REQUIRES_REVIEW,
        lease_token: null, lease_owner: null, lease_expires_at: null,
        last_error: cleanMessage || code,
        updated_at: ts,
      });
      await trx('orders').where({ id: job.order_id }).update({
        fulfillment_status: FULFILLMENT.REQUIRES_REVIEW, needs_review: true, updated_at: ts,
      });
      log.error('job.exhausted', { jobId: job.id, orderId: job.order_id, code });
      return { ok: true, status: FULFILLMENT.REQUIRES_REVIEW };
    }

    const backoffSeconds = Math.min(3600, 30 * 2 ** (job.attempt_count - 1));
    await trx('fulfillment_jobs').where({ id: job.id }).update({
      status: FULFILLMENT.QUEUED,
      lease_token: null, lease_owner: null, lease_expires_at: null,
      last_error: cleanMessage || code,
      available_at: new Date(Date.now() + backoffSeconds * 1000).toISOString(),
      updated_at: ts,
    });
    await trx('orders').where({ id: job.order_id }).update({ fulfillment_status: FULFILLMENT.QUEUED, updated_at: ts });
    log.warn('job.retry_scheduled', { jobId: job.id, orderId: job.order_id, code, backoffSeconds });
    return { ok: true, status: FULFILLMENT.QUEUED };
  });
}

function sanitizeResults(list) {
  return list.map((r) => ({
    ok: r?.ok === true,
    command: typeof r?.command === 'string' ? r.command.slice(0, 300) : undefined,
    code: typeof r?.code === 'string' ? r.code.slice(0, 60) : undefined,
    message: typeof r?.message === 'string' ? r.message.slice(0, 300) : undefined,
  }));
}

/** Count of paid orders whose jobs have been queued for too long (admin health). */
export async function staleJobStats(db, staleMinutes = 15) {
  const cutoff = new Date(Date.now() - staleMinutes * 60_000).toISOString();
  const row = await db('fulfillment_jobs')
    .where('status', FULFILLMENT.QUEUED)
    .where('created_at', '<', cutoff)
    .where('available_at', '<=', now())
    .count({ c: '*' })
    .first();
  return { staleQueued: Number(row.c) };
}
