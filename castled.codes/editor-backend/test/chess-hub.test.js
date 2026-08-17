import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const hub = require('../chess-hub.js');

/**
 * Covers the chess hub's token handling and roster building.
 *
 * The roster is what every server's tab completion reads, so a fault here shows up as players
 * who cannot be seen or, worse, one server's token letting it impersonate another.
 */

test('a well-formed server key is accepted and anything else is refused', () => {
  assert.equal(hub.isUsableKey('3f2504e0-4f89-11d3-9a0c-0305e82c3301'), true);
  assert.equal(hub.isUsableKey('3F2504E0-4F89-11D3-9A0C-0305E82C3301'), true, 'case insensitive');

  assert.equal(hub.isUsableKey(''), false);
  assert.equal(hub.isUsableKey('not-a-key'), false);
  assert.equal(hub.isUsableKey(undefined), false);
  assert.equal(hub.isUsableKey(null), false);
  assert.equal(hub.isUsableKey(12345), false);
  assert.equal(
    hub.isUsableKey('3f2504e0-4f89-11d3-9a0c-0305e82c3301x'),
    false,
    'trailing junk must not slip through',
  );
});

test('the roster names every player and the server they are on', () => {
  hub.servers.clear();
  hub.servers.set('survival', {
    ws: null,
    label: 'Survival',
    players: new Map([
      ['uuid-1', { uuid: 'uuid-1', name: 'Alice' }],
      ['uuid-2', { uuid: 'uuid-2', name: 'Bob' }],
    ]),
  });
  hub.servers.set('creative', {
    ws: null,
    label: 'Creative',
    players: new Map([['uuid-3', { uuid: 'uuid-3', name: 'Carol' }]]),
  });

  const frame = hub.rosterFrame();

  assert.equal(frame.type, 'ROSTER');
  assert.equal(frame.players.length, 3);
  assert.deepEqual(
    frame.players.find((p) => p.name === 'Carol'),
    { uuid: 'uuid-3', name: 'Carol', serverId: 'creative', server: 'Creative' },
  );

  hub.servers.clear();
});

test('an empty network produces an empty roster rather than failing', () => {
  hub.servers.clear();

  assert.deepEqual(hub.rosterFrame(), { type: 'ROSTER', players: [] });
});
