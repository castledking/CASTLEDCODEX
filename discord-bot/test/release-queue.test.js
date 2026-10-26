import assert from 'node:assert/strict';
import test from 'node:test';
import { projects } from '../src/config.js';

// This test must never open the running bot's database or send Discord messages.
process.env.DATABASE_PATH = ':memory:';
const { db, stmts } = await import('../src/db.js');
const { enqueueRelease } = await import('../src/release-queue.js');
const release = (version, eventId = `Stall-v${version}`) => ({
  eventId, projectId: 'stall', version, title: `Stall ${version}`, description: '',
  releaseUrl: 'https://github.com/castledking/Stall/releases', downloadUrl: '',
  publishedAt: '2026-10-26T00:00:00Z',
});
const audience = eventId => db.prepare('SELECT user_id FROM delivery_jobs WHERE event_id = ? ORDER BY user_id')
  .all(eventId).map(row => row.user_id);

test('Stall 1.0.1 reaches all updates subscribers once; subsequent releases use Stall selections', () => {
  stmts.subscribe.run('other-project');
  stmts.subscribe.run('stall-fan');
  stmts.subscribeProject.run('other-project', 'chess');
  stmts.subscribeProject.run('stall-fan', 'stall');
  const initial = release('1.0.1');
  assert.equal(enqueueRelease(initial, projects.stall.global_send_version).broadcast, true);
  assert.deepEqual(audience(initial.eventId), ['other-project', 'stall-fan']);
  assert.equal(enqueueRelease(initial, projects.stall.global_send_version).duplicate, true);
  assert.equal(enqueueRelease(release('1.0.1', 'retry-event'), projects.stall.global_send_version).duplicate, true);
  assert.deepEqual(audience('retry-event'), []);
  const later = release('1.0.2');
  assert.equal(enqueueRelease(later, projects.stall.global_send_version).broadcast, false);
  assert.deepEqual(audience(later.eventId), ['stall-fan']);
  assert.deepEqual(stmts.getUserSubscriptions.all('other-project').map(row => row.project_id), ['chess']);
});

test('a queue failure rolls back the release so retry can deliver it', () => {
  db.exec("CREATE TRIGGER fail_queue BEFORE INSERT ON delivery_jobs BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.throws(() => enqueueRelease(release('1.0.3')), /test failure/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM releases WHERE version = ?').get('1.0.3').n, 0);
  db.exec('DROP TRIGGER fail_queue');
  assert.equal(enqueueRelease(release('1.0.3')).accepted, true);
  assert.deepEqual(audience('Stall-v1.0.3'), ['stall-fan']);
});
