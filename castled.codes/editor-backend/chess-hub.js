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
 * Tokens permitted to connect, from the environment as a comma-separated list of
 * `serverId:token` pairs. Absent means the hub is closed rather than open to all, because
 * defaulting an auth list to "everything" is how these become open relays.
 */
function allowedTokens() {
  const raw = process.env.CHESS_HUB_TOKENS || "";
  const allowed = new Map();

  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const separator = trimmed.indexOf(":");
    if (separator <= 0) continue;

    allowed.set(trimmed.slice(0, separator).toLowerCase(), trimmed.slice(separator + 1));
  }
  return allowed;
}

/**
 * Compares tokens without leaking their contents through timing.
 */
function tokenMatches(expected, given) {
  if (typeof expected !== "string" || typeof given !== "string") return false;

  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  if (a.length !== b.length) return false;

  return crypto.timingSafeEqual(a, b);
}

function send(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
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
      players.push({ uuid: player.uuid, name: player.name, serverId });
    }
  }
  return { type: "ROSTER", players };
}

function broadcastRoster() {
  const frame = rosterFrame();
  for (const server of servers.values()) {
    send(server.ws, frame);
  }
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
    if (player && player.uuid && player.name) {
      players.set(player.uuid, { uuid: player.uuid, name: player.name });
    }
  }

  servers.set(serverId, { ws, players });
  ws.chessServerId = serverId;

  console.log(`[chess] ${serverId} connected with ${players.size} player(s)`);
  broadcastRoster();
}

function handlePresence(serverId, message) {
  const server = servers.get(serverId);
  if (!server) return;

  for (const player of message.joined || []) {
    if (player && player.uuid && player.name) {
      server.players.set(player.uuid, { uuid: player.uuid, name: player.name });
    }
  }
  for (const uuid of message.left || []) {
    server.players.delete(uuid);
  }

  broadcastRoster();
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

    const token = url.searchParams.get("token");
    if (!token) {
      reject(ws, "missing token");
      return;
    }

    const allowed = allowedTokens();
    if (allowed.size === 0) {
      reject(ws, "the hub has no tokens configured");
      return;
    }

    // Find which server id this token belongs to. The server also names itself in HELLO, but the
    // token decides: otherwise any holder of one token could claim to be any server.
    let serverId = null;
    for (const [candidate, expected] of allowed) {
      if (tokenMatches(expected, token)) {
        serverId = candidate;
        break;
      }
    }

    if (!serverId) {
      reject(ws, "unrecognised token");
      return;
    }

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
        default:
          console.warn(`[chess] ${serverId} sent unknown frame '${message.type}'`);
      }
    });

    ws.on("close", () => {
      const server = servers.get(serverId);
      if (server && server.ws === ws) {
        servers.delete(serverId);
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

module.exports = { attach, rosterFrame, allowedTokens, tokenMatches, servers };
