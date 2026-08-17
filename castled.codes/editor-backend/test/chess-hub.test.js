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

test('the token list is parsed from serverId:token pairs', () => {
  process.env.CHESS_HUB_TOKENS = 'survival:abc123, creative:def456 ,broken';

  const allowed = hub.allowedTokens();

  assert.equal(allowed.get('survival'), 'abc123');
  assert.equal(allowed.get('creative'), 'def456');
  assert.equal(allowed.size, 2, 'an entry with no colon is not a pair and is skipped');
});

test('an unset token list yields no tokens rather than allowing everything', () => {
  delete process.env.CHESS_HUB_TOKENS;

  assert.equal(hub.allowedTokens().size, 0);
});

test('server ids are matched case-insensitively', () => {
  process.env.CHESS_HUB_TOKENS = 'SurvivaL:abc123';

  assert.equal(hub.allowedTokens().get('survival'), 'abc123');
});

test('token comparison rejects mismatches without throwing on differing lengths', () => {
  assert.equal(hub.tokenMatches('abc123', 'abc123'), true);
  assert.equal(hub.tokenMatches('abc123', 'abc124'), false);
  assert.equal(hub.tokenMatches('abc123', 'short'), false, 'differing lengths must not throw');
  assert.equal(hub.tokenMatches('abc123', undefined), false);
  assert.equal(hub.tokenMatches(undefined, 'abc123'), false);
});

test('the roster names every player and the server they are on', () => {
  hub.servers.clear();
  hub.servers.set('survival', {
    ws: null,
    players: new Map([
      ['uuid-1', { uuid: 'uuid-1', name: 'Alice' }],
      ['uuid-2', { uuid: 'uuid-2', name: 'Bob' }],
    ]),
  });
  hub.servers.set('creative', {
    ws: null,
    players: new Map([['uuid-3', { uuid: 'uuid-3', name: 'Carol' }]]),
  });

  const frame = hub.rosterFrame();

  assert.equal(frame.type, 'ROSTER');
  assert.equal(frame.players.length, 3);
  assert.deepEqual(
    frame.players.find((p) => p.name === 'Carol'),
    { uuid: 'uuid-3', name: 'Carol', serverId: 'creative' },
  );

  hub.servers.clear();
});

test('an empty network produces an empty roster rather than failing', () => {
  hub.servers.clear();

  assert.deepEqual(hub.rosterFrame(), { type: 'ROSTER', players: [] });
});
