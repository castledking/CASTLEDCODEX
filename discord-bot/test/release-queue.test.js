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

test('Pandora Enhanced 4.1.0 broadcasts once; subsequent releases target pandora subscribers', () => {
  stmts.subscribe.run('pandora-fan');
  stmts.subscribeProject.run('pandora-fan', 'pandora');
  const first = {
    eventId: 'PandoraLauncher-Enhanced-v4.1.0',
    projectId: 'pandora',
    version: '4.1.0',
    title: 'Pandora Enhanced v4.1.0',
    description: '',
    releaseUrl: 'https://github.com/castledking/PandoraLauncher-Enhanced/releases/tag/v4.1.0',
    downloadUrl: 'https://github.com/castledking/PandoraLauncher-Enhanced/releases/latest',
    publishedAt: '2026-11-20T08:00:00Z',
  };
  assert.equal(enqueueRelease(first, projects.pandora.global_send_version).broadcast, true);
  assert.deepEqual(audience(first.eventId), ['other-project', 'pandora-fan', 'stall-fan']);
  const next = { ...first, eventId: 'PandoraLauncher-Enhanced-v4.1.1', version: '4.1.1', title: 'Pandora Enhanced v4.1.1' };
  assert.equal(enqueueRelease(next, projects.pandora.global_send_version).broadcast, false);
  assert.deepEqual(audience(next.eventId), ['pandora-fan']);
});

test('the first release of a project reaches everyone who follows any project, without configuration', () => {
  assert.equal(projects.sugartab.global_send_version, undefined);
  // Chose projects in the picker, which writes no global row.
  stmts.subscribeProject.run('picker-only', 'crowbar');
  // Deselected everything in the picker and was told that no more DMs come.
  stmts.subscribe.run('opted-out');
  const sugartab = version => ({
    ...release(version, `SugarTab-v${version}`), projectId: 'sugartab', title: `SugarTab ${version}`,
  });
  assert.equal(enqueueRelease(sugartab('1.0.0'), undefined).broadcast, true);
  assert.deepEqual(audience('SugarTab-v1.0.0'), ['other-project', 'pandora-fan', 'picker-only', 'stall-fan']);
  assert.equal(enqueueRelease({ ...sugartab('1.0.0'), eventId: 'again' }, undefined).duplicate, true);

  stmts.subscribeProject.run('stall-fan', 'sugartab');
  assert.equal(enqueueRelease(sugartab('1.0.1'), undefined).broadcast, false);
  assert.deepEqual(audience('SugarTab-v1.0.1'), ['stall-fan']);
});

test('a project pinned to a later version does not announce the first recorded one to everyone', () => {
  const karasu = version => ({ ...release(version, `Karasu-v${version}`), projectId: 'karasu' });
  assert.equal(enqueueRelease(karasu('0.9.0'), '1.0.0').broadcast, false);
  assert.equal(enqueueRelease(karasu('1.0.0'), '1.0.0').broadcast, true);
  assert.equal(enqueueRelease(karasu('1.0.1'), '1.0.0').broadcast, false);
});
