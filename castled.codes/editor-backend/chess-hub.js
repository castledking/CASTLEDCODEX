/**
 * Chess cross-server hub.
 *
 * Minecraft servers running the Chess plugin dial out to this over a WebSocket and stay
 * connected. The hub keeps track of who is online where and tells every server about every other
 * server's players, so a player can see and challenge someone on a different server.
 *
 * Servers dial out rather than being dialled, so they need no inbound port and no shared proxy —
 * only the ability to reach this address. That is what makes it work between servers that have
 * nothing else in common.
 *
 * This deliberately holds no game state. The hub routes and tracks presence; a game's authority
 * lives on the server that started it, so a hub restart interrupts play but cannot corrupt it.
 */

const crypto = require("crypto");

const HEARTBEAT_MS = 30_000;

/** serverId -> { ws, token, players: Map<uuid, {uuid, name}> } */
const servers = new Map();

/**
 * Servers identify themselves with a key they generate on first start and keep in their own data
 * folder. The hub has never seen it before and does not need to: the key is the identity, so a
 * server can always prove it is the same one that connected last time, and no operator has to
 * copy a secret into a config.
 *
 * This makes the network open — anything that can reach this address can register as a server and
 * will receive the roster. That is the trade for zero configuration. What it cannot do is
 * impersonate a server that already exists, because that would need the other server's key.
 *
 * @param {string} key the key a connecting server presented
 * @returns {boolean} whether it is well formed enough to identify a server
 */
function isUsableKey(key) {
  return typeof key === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
}

/** Caps how many players one server may claim, so a bad actor cannot flood every roster. */
const MAX_PLAYERS_PER_SERVER = 500;

/** Caps live games per server for the same reason. */
const MAX_GAMES_PER_SERVER = 200;

/**
 * Live games, keyed by the game's own id. Held only so the dashboard can list what is being
 * played; the authority for any game is the server running it, and this is a copy that server
 * pushes. If the hub restarts, servers republish on reconnect.
 *
 * gameId -> { gameId, serverId, server, white, black, whiteMillis, blackMillis, turn, updatedAt }
 */
const games = new Map();

/**
 * Dashboard sockets watching for updates.
 *
 * A browser used to poll for the position, which meant an opponent's move took until the next
 * poll to appear however quickly the server reported it. The hub already learns of a move within
 * milliseconds, so it pushes instead and the browser sees it as soon as the hub does.
 */
const watchers = new Set();

function send(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

/** Turns the socket forms of an address into the plain one, so ::ffff:-wrapped IPv4 reads cleanly. */
function normalizeAddress(value) {
  if (!value) return "";
  if (value === "::1") return "127.0.0.1";
  return value.startsWith("::ffff:") ? value.slice(7) : value;
}

/**
 * Where a server's connection arrived from.
 *
 * Behind a proxy the socket only shows the proxy, so the forwarded header wins when there is
 * one. Either way this is the address of the Minecraft server's own outbound connection — the
 * machine hosting it — never a player's home address, which the hub never sees at all.
 */
function addressFor(req) {
  const header = req.headers["x-forwarded-for"];
  const forwarded = typeof header === "string" ? header.split(",")[0].trim() : "";
  return normalizeAddress(forwarded || (req.socket && req.socket.remoteAddress) || "");
}

function reject(ws, reason) {
  send(ws, { type: "REJECTED", reason });
  ws.close(1008, reason);
}

/**
 * Builds the roster of everyone on the network.
 *
 * Sent whole rather than as deltas: a server that misses a frame recovers on the next one,
 * whereas a missed delta would leave it permanently out of step.
 */
function rosterFrame() {
  const players = [];

  for (const [serverId, server] of servers) {
    for (const player of server.players.values()) {
      players.push({ uuid: player.uuid, name: player.name, serverId, server: server.label });
    }
  }
  return { type: "ROSTER", players };
}

function broadcastRoster() {
  const frame = rosterFrame();
  for (const server of servers.values()) {
    send(server.ws, frame);
  }

  const forWatchers = JSON.stringify({ type: "ROSTER", players: frame.players });
  for (const watcher of watchers) {
    if (watcher.readyState === 1) watcher.send(forWatchers);
  }
}

/** @returns {string} a human-readable server name, never trusted for identity */
function labelFor(message) {
  const label = typeof message.label === "string" ? message.label.trim() : "";
  return label.slice(0, 32) || "Server";
}

function handleHello(ws, serverId, message) {
  const existing = servers.get(serverId);

  // A reconnect after a half-open socket, or a second server misconfigured with the same id.
  // Either way the newest connection wins and the old one is closed, so the id stays unique.
  if (existing && existing.ws !== ws) {
    existing.ws.close(1000, "replaced by a newer connection");
  }

  const players = new Map();
  for (const player of message.players || []) {
    if (player && player.uuid && player.name && players.size < MAX_PLAYERS_PER_SERVER) {
      players.set(player.uuid, { uuid: player.uuid, name: player.name });
    }
  }

  servers.set(serverId, { ws, players, label: labelFor(message), ip: ws.chessRemoteAddr || "" });
  ws.chessServerId = serverId;

  console.log(`[chess] ${serverId} connected with ${players.size} player(s)`);
  broadcastRoster();
}

/**
 * Records or refreshes a game a server is running.
 *
 * The server is trusted only for its own games: the record is stamped with the serverId the key
 * resolved to, never one the message claims.
 */
function handleGame(serverId, message) {
  const server = servers.get(serverId);
  if (!server || typeof message.gameId !== "string") return;

  const mine = [...games.values()].filter((game) => game.serverId === serverId);
  if (!games.has(message.gameId) && mine.length >= MAX_GAMES_PER_SERVER) return;

  games.set(message.gameId, {
    gameId: message.gameId,
    serverId,
    server: server.label,
    white: String(message.white || "?").slice(0, 32),
    black: String(message.black || "?").slice(0, 32),
    whiteMillis: Number(message.whiteMillis) || 0,
    blackMillis: Number(message.blackMillis) || 0,
    turn: message.turn === "black" ? "black" : "white",
    fen: typeof message.fen === "string" ? message.fen : null,
    updatedAt: Date.now(),
  });

  broadcastGames();
}

function handleGameEnded(serverId, message) {
  const game = games.get(message.gameId);
  if (game && game.serverId === serverId) {
    games.delete(message.gameId);
    broadcastGames();
  }
}

/** Forgets every game a server was running, for when it disconnects. */
function dropGamesOf(serverId) {
  for (const [gameId, game] of games) {
    if (game.serverId === serverId) games.delete(gameId);
  }
  broadcastGames();
}

function handlePresence(serverId, message) {
  const server = servers.get(serverId);
  if (!server) return;

  for (const player of message.joined || []) {
    if (player && player.uuid && player.name && server.players.size < MAX_PLAYERS_PER_SERVER) {
      server.players.set(player.uuid, { uuid: player.uuid, name: player.name });
    }
  }
  for (const uuid of message.left || []) {
    server.players.delete(uuid);
  }

  broadcastRoster();
}

/**
 * Finds the server holding a player and returns where it dials in from.
 *
 * The address belongs to the server, not to any player on it: everyone on that machine shares
 * it. It is deliberately kept out of the roster frames, which go to every connected server —
 * a server has no business seeing another's address. Only the dashboard asks, and it
 * authenticates before it can.
 *
 * @param {string} uuid the player to look up
 * @returns {{ip: string, server: string}|null} the server's address and label, or null
 */
function serverAddressForPlayer(uuid) {
  for (const server of servers.values()) {
    if (!server.players.has(uuid)) continue;
    return { ip: server.ip || "", server: server.label };
  }
  return null;
}

/**
 * Asks the server a player is on to raise a duel request for them.
 *
 * @param {string} uuid the player to challenge
 * @param {string} challenger the name to show as the challenger
 * @param {string} timeMode the time control
 * @returns {boolean} whether a server was found holding that player
 */
function sendChallenge(uuid, challenger, timeMode) {
  for (const server of servers.values()) {
    if (!server.players.has(uuid)) continue;

    send(server.ws, {
      type: "WEB_CHALLENGE",
      uuid,
      challenger,
      timeMode,
    });
    return true;
  }
  return false;
}

/**
 * Relays a move from the dashboard to the server running that game.
 *
 * The move is not checked here. The hub has no rules and no board; the server that owns the game
 * validates it and simply ignores anything illegal, which is the only place that can be decided
 * correctly.
 *
 * @param {string} gameId the game to move in
 * @param {string} move the move in UCI notation
 * @returns {boolean} whether a server was found running that game
 */
function sendMove(gameId, move) {
  const game = games.get(gameId);
  if (!game) return false;

  const server = servers.get(game.serverId);
  if (!server) return false;

  send(server.ws, { type: "WEB_MOVE", gameId, move });
  return true;
}

/** Pushes the current games to every dashboard watching. */
function broadcastGames() {
  if (watchers.size === 0) return;

  const frame = JSON.stringify({ type: "GAMES", games: liveGames() });
  for (const watcher of watchers) {
    if (watcher.readyState === 1) watcher.send(frame);
  }
}

/**
 * Attaches the dashboard's watch socket.
 *
 * Authentication happens before this is called — the upgrade is only routed here once the admin
 * session has been checked, so anything arriving is already trusted.
 *
 * @param {import("ws").Server} wss the WebSocket server for dashboard watchers
 */
function attachWatchers(wss) {
  wss.on("connection", (ws) => {
    watchers.add(ws);
    console.log(`[chess] dashboard watcher connected (${watchers.size} watching)`);

    // Send the current picture at once rather than making the browser wait for the next change.
    ws.send(JSON.stringify({ type: "GAMES", games: liveGames() }));
    ws.send(JSON.stringify({ type: "ROSTER", players: rosterFrame().players }));

    ws.on("close", () => watchers.delete(ws));
    ws.on("error", () => watchers.delete(ws));
  });
}

/** @returns {Array} every live game, newest update first, for the dashboard */
function liveGames() {
  return [...games.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Attaches the chess hub to an existing WebSocket server.
 *
 * @param {import("ws").Server} wss the WebSocket server to serve this path on
 */
function attach(wss) {
  wss.on("connection", (ws, req) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname !== "/api/chess/ws") {
      return; // Another feature's socket; not ours to touch.
    }

    const key = url.searchParams.get("key");
    if (!isUsableKey(key)) {
      reject(ws, "missing or malformed server key");
      return;
    }

    // The key is the identity. A server's self-declared name is only a label; it cannot be used
    // to take over another server's slot, because that slot is keyed by the key.
    const serverId = key.toLowerCase();

    ws.chessRemoteAddr = addressFor(req);
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        console.warn(`[chess] ${serverId} sent unreadable JSON`);
        return;
      }

      switch (message.type) {
        case "HELLO":
          handleHello(ws, serverId, message);
          break;
        case "PRESENCE":
          handlePresence(serverId, message);
          break;
        case "GAME":
          handleGame(serverId, message);
          break;
        case "GAME_ENDED":
          handleGameEnded(serverId, message);
          break;
        default:
          console.warn(`[chess] ${serverId} sent unknown frame '${message.type}'`);
      }
    });

    ws.on("close", () => {
      const server = servers.get(serverId);
      if (server && server.ws === ws) {
        servers.delete(serverId);
        dropGamesOf(serverId);
        console.log(`[chess] ${serverId} disconnected`);
        broadcastRoster();
      }
    });
  });

  // Drop half-open sockets, otherwise a server that vanished without closing keeps its players
  // listed forever and they stay tab-completable long after they have gone.
  const heartbeat = setInterval(() => {
    for (const [serverId, server] of servers) {
      if (server.ws.isAlive === false) {
        console.log(`[chess] ${serverId} stopped responding; dropping it`);
        server.ws.terminate();
        continue;
      }
      server.ws.isAlive = false;
      server.ws.ping();
    }
  }, HEARTBEAT_MS);

  wss.on("close", () => clearInterval(heartbeat));
}

module.exports = {
  attach,
  attachWatchers,
  broadcastGames,
  watchers,
  rosterFrame,
  isUsableKey,
  addressFor,
  serverAddressForPlayer,
  sendChallenge,
  sendMove,
  liveGames,
  servers,
  games,
  MAX_PLAYERS_PER_SERVER,
  MAX_GAMES_PER_SERVER,
};
