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
    { uuid: 'uuid-3', name: 'Carol', serverId: hub.publicIdFor('creative'), server: 'Creative' },
  );

  hub.servers.clear();
});

test('no server key ever leaves the hub in a roster or game list', () => {
  const key = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
  hub.servers.clear();
  hub.games.clear();
  hub.servers.set(key, {
    ws: null,
    label: 'Survival',
    players: new Map([['uuid-1', { uuid: 'uuid-1', name: 'Alice' }]]),
  });
  hub.games.set('g1', { gameId: 'g1', updatedAt: 1, serverId: key });

  // The key is the credential a server connects with; any server seeing another's could take its
  // place on the network.
  assert.equal(JSON.stringify(hub.rosterFrame()).includes(key), false);
  assert.equal(JSON.stringify(hub.liveGames()).includes(key), false);
  assert.equal(hub.games.get('g1').serverId, key, 'the hub still routes by the real key');

  hub.servers.clear();
  hub.games.clear();
});

test('each server is sent a roster without its own players', () => {
  hub.servers.clear();
  for (const id of ['survival', 'creative']) {
    hub.servers.set(id, {
      ws: null,
      label: id,
      players: new Map([[`uuid-${id}`, { uuid: `uuid-${id}`, name: id }]]),
    });
  }

  assert.deepEqual(hub.rosterFrame('survival').players.map((p) => p.name), ['creative']);
  assert.equal(hub.rosterFrame().players.length, 2, 'the dashboard still sees everyone');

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

test('a player resolves to the address their server dials in from', () => {
  hub.servers.clear();
  hub.servers.set('survival', {
    ws: null,
    label: 'Survival',
    ip: '203.0.113.7',
    players: new Map([['uuid-1', { uuid: 'uuid-1', name: 'Alice' }]]),
  });

  assert.deepEqual(hub.serverAddressForPlayer('uuid-1'), { ip: '203.0.113.7', port: null, server: 'Survival' });
  assert.equal(hub.serverAddressForPlayer('nobody'), null);

  hub.servers.clear();
});

test('the roster never carries server addresses', () => {
  hub.servers.clear();
  hub.servers.set('survival', {
    ws: null,
    label: 'Survival',
    ip: '203.0.113.7',
    players: new Map([['uuid-1', { uuid: 'uuid-1', name: 'Alice' }]]),
  });

  // Roster frames go to every connected server, so an address riding along would leak one
  // server's dial-in point to all the others.
  assert.deepEqual(hub.rosterFrame().players, [
    { uuid: 'uuid-1', name: 'Alice', serverId: hub.publicIdFor('survival'), server: 'Survival' },
  ]);

  hub.servers.clear();
});

test('a connection address is read back through the trusted proxies and unwraps IPv4-mapped forms', () => {
  const base = { socket: { remoteAddress: '172.17.0.1' } };

  assert.equal(hub.addressFor({ ...base, headers: {} }, 2), '172.17.0.1');
  assert.equal(
    hub.addressFor({ ...base, headers: { 'x-forwarded-for': '203.0.113.7, 104.23.160.51' } }, 2),
    '203.0.113.7',
    'Cloudflare then nginx: the address before both is the server',
  );
  assert.equal(
    hub.addressFor({ ...base, headers: { 'x-forwarded-for': '203.0.113.7' } }, 0),
    '172.17.0.1',
    'with no trusted proxies the header is ignored',
  );
  assert.equal(
    hub.addressFor({ ...base, socket: { remoteAddress: '::ffff:203.0.113.7' }, headers: {} }),
    '203.0.113.7',
  );
  assert.equal(hub.addressFor({ ...base, socket: { remoteAddress: '::1' }, headers: {} }), '127.0.0.1');
});

test('a server cannot choose its own address by sending X-Forwarded-For', () => {
  const req = {
    socket: { remoteAddress: '172.17.0.1' },
    // The first entry is what the server sent; Cloudflare appended the real address after it.
    headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.7, 104.23.160.51' },
  };

  assert.equal(hub.addressFor(req, 2), '203.0.113.7');
});

test('the address lookup includes the game port a server reports', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  hub.servers.clear();

  await hub.dispatch(fakeServerSocket(), SHARED_KEY, {
    type: 'HELLO', label: 'Minechester', port: 25569, players: TWO_PLAYERS,
  });
  assert.deepEqual(hub.serverAddressForPlayer('u1'), { ip: '203.0.113.7', port: 25569, server: 'Minechester' });

  hub.servers.clear();
  await hub.dispatch(fakeServerSocket(), SHARED_KEY, { type: 'HELLO', label: 'Old', players: TWO_PLAYERS });
  assert.equal(hub.serverAddressForPlayer('u1').port, null, 'an older plugin sends no port');

  for (const bad of [0, 70000, '25565', 25565.5]) {
    hub.servers.clear();
    await hub.dispatch(fakeServerSocket(), SHARED_KEY, { type: 'HELLO', label: 'x', port: bad, players: TWO_PLAYERS });
    assert.equal(hub.serverAddressForPlayer('u1').port, null, `rejects ${JSON.stringify(bad)}`);
  }

  hub.servers.clear();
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

/** A stand-in server socket; `answers` decides whether it replies to a ping. */
function fakeServerSocket({ answers = true, addr = '203.0.113.7' } = {}) {
  const listeners = {};
  return {
    readyState: 1,
    chessRemoteAddr: addr,
    frames: [],
    closed: null,
    terminated: false,
    send(raw) { this.frames.push(JSON.parse(raw)); },
    close(code, reason) { this.closed = { code, reason }; this.readyState = 3; },
    terminate() { this.terminated = true; this.readyState = 3; },
    once(event, fn) { listeners[event] = fn; },
    removeListener(event) { delete listeners[event]; },
    ping() { if (answers) setImmediate(() => listeners.pong && listeners.pong()); },
  };
}

const SHARED_KEY = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const TWO_PLAYERS = [{ uuid: 'u1', name: 'Alice' }, { uuid: 'u2', name: 'Bob' }];

test('a second live server with the same key is refused instead of evicting the first', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  hub.servers.clear();
  hub.watchers.clear();

  const original = fakeServerSocket();
  await hub.dispatch(original, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });

  const copy = fakeServerSocket({ addr: '198.51.100.9' });
  await hub.dispatch(copy, SHARED_KEY, { type: 'HELLO', label: 'Copy', players: [] });

  // Before, each evicted the other every few seconds and the roster flipped between them.
  assert.equal(original.closed, null, 'the server already holding the key keeps its connection');
  assert.equal(hub.servers.get(SHARED_KEY).ws, original);
  assert.equal(hub.servers.get(SHARED_KEY).players.size, 2, 'the roster keeps the live players');

  assert.equal(copy.closed.code, 1008);
  assert.equal(copy.frames.find((frame) => frame.type === 'REJECTED').code, 'DUPLICATE_KEY');

  hub.servers.clear();
});

test('a holder that no longer answers is replaced by the reconnecting server', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  hub.servers.clear();

  const halfOpen = fakeServerSocket({ answers: false });
  await hub.dispatch(halfOpen, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });

  const reconnect = fakeServerSocket();
  await hub.dispatch(reconnect, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });

  assert.equal(halfOpen.terminated, true, 'the silent socket is dropped');
  assert.equal(hub.servers.get(SHARED_KEY).ws, reconnect);
  assert.equal(reconnect.closed, null, 'a genuine reconnect is admitted, not refused');

  hub.servers.clear();
});

test('frames from a connection that does not hold the key are ignored', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  hub.servers.clear();

  const holder = fakeServerSocket();
  await hub.dispatch(holder, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });

  const stranger = fakeServerSocket({ addr: '198.51.100.9' });
  hub.dispatch(stranger, SHARED_KEY, {
    type: 'PRESENCE',
    joined: [{ uuid: 'u9', name: 'Mallory' }],
    left: ['u1'],
  });

  const players = hub.servers.get(SHARED_KEY).players;
  assert.equal(players.has('u1'), true, 'a stranger cannot remove the live server’s players');
  assert.equal(players.has('u9'), false, 'nor add its own');

  hub.servers.clear();
});

const GAME_FRAME = {
  type: 'GAME', gameId: 'g-web', white: 'castledking', black: 'Alice',
  whiteMillis: 60000, blackMillis: 60000, turn: 'white', fen: '8/8/8/8/8/8/8/8 w - - 0 1',
};

test('a dropped link keeps its games, marked offline, until the server republishes them', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  process.env.CHESS_GAME_GRACE_MS = '10000';
  hub.servers.clear();
  hub.games.clear();

  const first = fakeServerSocket();
  await hub.dispatch(first, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });
  hub.dispatch(first, SHARED_KEY, GAME_FRAME);

  hub.handleServerClose(first, SHARED_KEY, 1006);

  // Before, the game vanished here: the dashboard shut the board and every move was refused.
  assert.equal(hub.games.has('g-web'), true, 'the game outlives the link');
  assert.equal(hub.liveGames()[0].offline, true, 'and the dashboard is told it is waiting');
  assert.equal(hub.isGameOffline('g-web'), true);
  assert.equal(hub.sendMove('g-web', 'e2e4'), false, 'a move has nowhere to go yet');

  const back = fakeServerSocket();
  await hub.dispatch(back, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });
  hub.dispatch(back, SHARED_KEY, GAME_FRAME);

  assert.equal(hub.isGameOffline('g-web'), false, 'the republish brings it back online');
  assert.equal(hub.sendMove('g-web', 'e2e4'), true);
  assert.deepEqual(back.frames.at(-1), { type: 'WEB_MOVE', gameId: 'g-web', move: 'e2e4' });

  hub.servers.clear();
  hub.games.clear();
  delete process.env.CHESS_GAME_GRACE_MS;
});

test('a held game the server does not bring back is dropped when the grace runs out', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  process.env.CHESS_GAME_GRACE_MS = '30';
  hub.servers.clear();
  hub.games.clear();

  const link = fakeServerSocket();
  await hub.dispatch(link, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });
  hub.dispatch(link, SHARED_KEY, GAME_FRAME);
  hub.handleServerClose(link, SHARED_KEY, 1001);

  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.equal(hub.games.has('g-web'), false, 'a restarted server no longer runs it');

  hub.servers.clear();
  delete process.env.CHESS_GAME_GRACE_MS;
});

test('a close from a connection that no longer holds the key changes nothing', async () => {
  process.env.CHESS_CLONE_PROBE_MS = '50';
  hub.servers.clear();
  hub.games.clear();

  const holder = fakeServerSocket();
  await hub.dispatch(holder, SHARED_KEY, { type: 'HELLO', label: 'Survival', players: TWO_PLAYERS });
  hub.dispatch(holder, SHARED_KEY, GAME_FRAME);

  hub.handleServerClose(fakeServerSocket(), SHARED_KEY, 1006);

  assert.equal(hub.servers.get(SHARED_KEY).ws, holder);
  assert.equal(hub.isGameOffline('g-web'), false);

  hub.servers.clear();
  hub.games.clear();
});
