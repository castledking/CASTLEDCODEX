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

test('live games are listed newest first', () => {
  hub.games.clear();
  hub.games.set('older', { gameId: 'older', updatedAt: 100, serverId: 's' });
  hub.games.set('newer', { gameId: 'newer', updatedAt: 200, serverId: 's' });

  assert.deepEqual(
    hub.liveGames().map((game) => game.gameId),
    ['newer', 'older'],
  );

  hub.games.clear();
});

test('a challenge is routed to whichever server holds the player', () => {
  const sent = [];
  hub.servers.clear();
  hub.servers.set('survival', {
    ws: { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) },
    label: 'Survival',
    players: new Map([['uuid-1', { uuid: 'uuid-1', name: 'Alice' }]]),
  });

  assert.equal(hub.sendChallenge('uuid-1', 'castledking', 'TEN'), true);
  assert.deepEqual(sent, [
    { type: 'WEB_CHALLENGE', uuid: 'uuid-1', challenger: 'castledking', timeMode: 'TEN' },
  ]);

  hub.servers.clear();
});

test('challenging someone nobody is hosting reports failure rather than silently dropping', () => {
  hub.servers.clear();

  assert.equal(hub.sendChallenge('nobody', 'castledking', 'TEN'), false);
});

test('a watcher is sent the current games and roster as soon as it connects', () => {
  const sent = [];
  hub.watchers.clear();
  hub.games.clear();
  hub.servers.clear();
  hub.games.set('g1', { gameId: 'g1', updatedAt: 1, serverId: 's', white: 'A', black: 'B' });

  // Stand in for the ws server handing over a connected socket.
  const fakeWss = {
    handlers: {},
    on(event, fn) { this.handlers[event] = fn; },
    connect(ws) { this.handlers.connection(ws); },
  };
  hub.attachWatchers(fakeWss);

  const ws = {
    readyState: 1,
    send: (raw) => sent.push(JSON.parse(raw)),
    on() {},
  };
  fakeWss.connect(ws);

  assert.equal(sent.length, 2, 'a new watcher gets both the games and the roster');
  assert.equal(sent[0].type, 'GAMES');
  assert.equal(sent[0].games[0].gameId, 'g1');
  assert.equal(sent[1].type, 'ROSTER');

  hub.watchers.clear();
  hub.games.clear();
});

test('a games update reaches every connected watcher', () => {
  const received = [];
  hub.watchers.clear();
  hub.games.clear();
  hub.watchers.add({ readyState: 1, send: (raw) => received.push(JSON.parse(raw)) });
  hub.watchers.add({ readyState: 3, send: () => { throw new Error('a closed socket must be skipped'); } });

  hub.broadcastGames();

  assert.equal(received.length, 1);
  assert.equal(received[0].type, 'GAMES');

  hub.watchers.clear();
});
