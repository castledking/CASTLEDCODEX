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

/**
 * How long a server's games outlive its connection.
 *
 * Links drop now and then — a proxy recycling the socket, a blip on the server's network — and
 * the server is back within seconds. Dropping its games at once closed the dashboard's board
 * mid-game and refused every move until the server next republished, which it only does on its
 * clock, so a web player whose turn it was could not get back in. Held games are marked offline
 * and replaced by the server's own republish when it returns; anything it no longer runs, such as
 * after a restart, is dropped once this runs out. Overridable so tests need not wait.
 */
function gameGraceMs() {
  return Number(process.env.CHESS_GAME_GRACE_MS) || 90_000;
}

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

/** How many proxies in front of the hub add themselves to X-Forwarded-For. Set by attach(). */
let trustedProxies = 0;

/**
 * Where a server's connection arrived from.
 *
 * Behind proxies the socket only shows the nearest one, so the address is read from
 * X-Forwarded-For — but counted back from the end by the number of proxies that are trusted,
 * not taken from the front. The front of the header is whatever the client sent, so a server
 * could otherwise claim any address it liked. This matches how the admin login resolves its
 * client address.
 *
 * Either way this is the address of the Minecraft server's own outbound connection — the machine
 * hosting it — never a player's home address, which the hub never sees at all.
 *
 * @param {import("http").IncomingMessage} req the upgrade request
 * @param {number} [hops] how many trusted proxies sit in front, defaulting to the attached setting
 */
function addressFor(req, hops = trustedProxies) {
  const peer = normalizeAddress((req.socket && req.socket.remoteAddress) || "");
  const header = req.headers["x-forwarded-for"];
  if (!hops || typeof header !== "string") return peer;

  const chain = header
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  chain.push(peer);
  return normalizeAddress(chain[Math.max(0, chain.length - 1 - hops)]);
}

/**
 * @param {unknown} value the port a server reported in its hello
 * @returns {number|null} the port, or null when missing or not a valid port
 */
function portFor(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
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
/**
 * The id a server is shown under wherever other parties can see it.
 *
 * A server's key is its credential — whoever presents it is that server — so it must never appear
 * in anything sent out. A hash still tells servers apart without being usable to connect as one.
 *
 * @param {string} serverId the server's key
 * @returns {string} a short, stable, non-reversible id
 */
function publicIdFor(serverId) {
  return crypto.createHash("sha256").update(serverId).digest("hex").slice(0, 12);
}

/**
 * @param {string} [forServerId] the server receiving the roster, whose own players are left out.
 *     It already knows who is on it, and leaving them out here means a plugin need not recognise
 *     its own entries, which it could once do only by comparing against its key.
 */
function rosterFrame(forServerId) {
  const players = [];

  for (const [serverId, server] of servers) {
    if (serverId === forServerId) continue;
    for (const player of server.players.values()) {
      players.push({
        uuid: player.uuid,
        name: player.name,
        serverId: publicIdFor(serverId),
        server: server.label,
      });
    }
  }
  return { type: "ROSTER", players };
}

function broadcastRoster() {
  for (const [serverId, server] of servers) {
    send(server.ws, rosterFrame(serverId));
  }

  const frame = rosterFrame();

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

/**
 * How long a server already holding a key has to answer a ping before a second connection with
 * that key is taken for a reconnect rather than a copy. Overridable so tests need not wait.
 */
function cloneProbeMs() {
  return Number(process.env.CHESS_CLONE_PROBE_MS) || 5000;
}

/** @returns {Promise<boolean>} whether the socket answers a ping within the timeout */
function answersPing(ws, timeoutMs) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== 1) {
      resolve(false);
      return;
    }

    let settled = false;
    let timer = null;
    const onPong = () => finish(true);
    const finish = (alive) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (typeof ws.removeListener === "function") ws.removeListener("pong", onPong);
      resolve(alive);
    };

    timer = setTimeout(() => finish(false), timeoutMs);
    ws.once("pong", onPong);
    try {
      ws.ping();
    } catch {
      finish(false);
    }
  });
}

/** Refuses a connection whose key another live server already holds. */
function rejectDuplicateKey(ws, serverId, holder) {
  const reason = "another server is already connected with this server key";
  console.warn(
    `[chess] ${serverId} refused a second connection from ${ws.chessRemoteAddr || "an unknown address"}; ` +
      `the key is already held from ${holder.ip || "an unknown address"}`,
  );
  send(ws, { type: "REJECTED", code: "DUPLICATE_KEY", reason });
  ws.close(1008, reason);
}

/**
 * Admits a server's hello, first deciding whether a second connection with an already-held key is
 * a reconnect or a copy.
 *
 * The rule used to be that the newest connection wins. That is right for a reconnect, but for two
 * servers whose settings.yml was copied from one to the other it never settles: each evicts the
 * other, the evicted one reconnects five seconds later and evicts it back, and the roster flips
 * between their player lists for as long as both run. So the holder is asked first. If it
 * answers, the newcomer is the copy and is refused with DUPLICATE_KEY — a current plugin then
 * mints a fresh key and rejoins, and an older one stops retrying instead of flapping. If it does
 * not answer, it was a half-open socket and the newcomer takes its place.
 *
 * @returns {Promise<void>} settled once the hello has been admitted or refused
 */
function handleHello(ws, serverId, message) {
  const holder = servers.get(serverId);

  if (!holder || holder.ws === ws || holder.ws.readyState !== 1) {
    acceptHello(ws, serverId, message);
    return Promise.resolve();
  }

  return answersPing(holder.ws, cloneProbeMs()).then((alive) => {
    if (ws.readyState !== 1) return; // The newcomer left while the holder was being asked.

    const current = servers.get(serverId);
    if (current === holder && alive) {
      rejectDuplicateKey(ws, serverId, holder);
      return;
    }
    if (current === holder) {
      console.log(`[chess] ${serverId} holder stopped answering; the new connection replaces it`);
      holder.ws.terminate();
    } else if (current && current.ws !== ws && current.ws.readyState === 1) {
      rejectDuplicateKey(ws, serverId, current); // Another connection claimed it meanwhile.
      return;
    }
    acceptHello(ws, serverId, message);
  });
}

function acceptHello(ws, serverId, message) {
  const players = new Map();
  for (const player of message.players || []) {
    if (player && player.uuid && player.name && players.size < MAX_PLAYERS_PER_SERVER) {
      players.set(player.uuid, { uuid: player.uuid, name: player.name });
    }
  }

  servers.set(serverId, {
    ws,
    players,
    label: labelFor(message),
    ip: ws.chessRemoteAddr || "",
    port: portFor(message.port),
  });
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
/**
 * Keeps a disconnected server's games listed, marked offline, for the grace period.
 *
 * A game the server republishes after reconnecting is rewritten without the mark, so only games
 * the server has stopped running are still marked when the period ends. Each game remembers when
 * it went offline, so an earlier outage's timer cannot cut a later outage's grace short.
 */
function holdGamesOf(serverId) {
  const since = Date.now();
  for (const game of games.values()) {
    if (game.serverId === serverId) game.offlineSince = since;
  }
  broadcastGames();

  const grace = gameGraceMs();
  const timer = setTimeout(() => {
    let dropped = false;
    for (const [gameId, game] of games) {
      if (game.serverId === serverId && game.offlineSince && Date.now() - game.offlineSince >= grace) {
        games.delete(gameId);
        dropped = true;
      }
    }
    if (dropped) broadcastGames();
  }, grace);
  if (typeof timer.unref === "function") timer.unref();
}

/** @returns {boolean} whether the game is being held while its server reconnects */
function isGameOffline(gameId) {
  const game = games.get(gameId);
  return Boolean(game && game.offlineSince);
}

/**
 * Forgets a server whose connection closed, if that connection was still the one holding its key.
 *
 * @param {import("ws").WebSocket} ws the connection that closed
 * @param {string} serverId its key
 * @param {number} [code] the close code, logged to tell a clean shutdown from a dropped link
 */
function handleServerClose(ws, serverId, code) {
  const server = servers.get(serverId);
  if (!server || server.ws !== ws) return;

  servers.delete(serverId);
  holdGamesOf(serverId);
  console.log(`[chess] ${serverId} disconnected (${code || "no close code"})`);
  broadcastRoster();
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
 * @returns {{ip: string, port: number|null, server: string}|null} the server's address, the game
 *     port it reported (null from plugins older than 1.0.8), and its label, or null
 */
function serverAddressForPlayer(uuid) {
  for (const server of servers.values()) {
    if (!server.players.has(uuid)) continue;
    return { ip: server.ip || "", port: server.port || null, server: server.label };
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

    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    ws.on("close", () => watchers.delete(ws));
    ws.on("error", () => watchers.delete(ws));
  });

  // The site sits behind Cloudflare, which closes a WebSocket that carries nothing for 100
  // seconds. A dashboard between games can go that long without a frame, so it was reconnecting
  // every few minutes; a ping keeps it open, and a watcher that stops answering is cleared out.
  const heartbeat = setInterval(() => {
    for (const watcher of watchers) {
      if (watcher.isAlive === false) {
        watcher.terminate();
        watchers.delete(watcher);
        continue;
      }
      watcher.isAlive = false;
      if (typeof watcher.ping === "function") watcher.ping();
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === "function") heartbeat.unref();
  wss.on("close", () => clearInterval(heartbeat));
}

/** @returns {Array} every live game, newest update first, for the dashboard */
function liveGames() {
  return [...games.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ offlineSince, ...game }) => ({
      ...game,
      serverId: publicIdFor(game.serverId),
      offline: Boolean(offlineSince),
    }));
}

/**
 * Routes a frame from a server connection.
 *
 * Only the connection currently holding a key may change what the hub knows about that server. A
 * copy waiting to be refused, or a socket that has been replaced, can still deliver frames; without
 * this check it would rewrite the live server's players and games in the meantime.
 *
 * @returns {Promise<void>|undefined} the pending admission for a hello, otherwise nothing
 */
function dispatch(ws, serverId, message) {
  if (message.type === "HELLO") {
    return handleHello(ws, serverId, message);
  }

  const holder = servers.get(serverId);
  if (!holder || holder.ws !== ws) return undefined;

  switch (message.type) {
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
  return undefined;
}

/**
 * Attaches the chess hub to an existing WebSocket server.
 *
 * @param {import("ws").Server} wss the WebSocket server to serve this path on
 * @param {{trustedProxies?: number}} [options] how many proxies in front of the hub append to
 *     X-Forwarded-For, so a server's real address can be told from one it made up
 */
function attach(wss, options = {}) {
  trustedProxies = Number.isInteger(options.trustedProxies) ? options.trustedProxies : 0;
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

      const pending = dispatch(ws, serverId, message);
      if (pending && typeof pending.catch === "function") {
        pending.catch((error) => console.warn(`[chess] ${serverId} hello failed: ${error.message}`));
      }
    });

    ws.on("close", (code) => handleServerClose(ws, serverId, code));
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
  dispatch,
  handleHello,
  broadcastGames,
  watchers,
  rosterFrame,
  publicIdFor,
  isUsableKey,
  addressFor,
  serverAddressForPlayer,
  sendChallenge,
  sendMove,
  isGameOffline,
  handleServerClose,
  liveGames,
  servers,
  games,
  MAX_PLAYERS_PER_SERVER,
  MAX_GAMES_PER_SERVER,
};
