/**
 * ServerManager editor backend — Live Tunnel via WebSocket.
 * Plugin connects via WS; browser uses REST API which is proxied to the plugin.
 */
const express = require("express");
const cors = require("cors");
const redis = require("redis");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");
const chessHub = require("./chess-hub");
const http = require("http");
const crypto = require("crypto");
const net = require("net");

const PORT = process.env.PORT || 3000;
const LICENSE_BOT_SECRET = process.env.LICENSE_BOT_SECRET || "";
const AUTHORIZED_LICENSES_PATH = path.resolve(process.env.AUTHORIZED_LICENSES_PATH || path.join(__dirname, "data", "authorized_licenses.json"));
const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const SESSION_TTL_SEC = parseInt(process.env.SESSION_TTL_SEC || "7200", 10); // 2h
const WS_HEARTBEAT_INTERVAL_MS = parseInt(process.env.WS_HEARTBEAT_INTERVAL_MS || "30000", 10);
const WS_RECONNECT_GRACE_MS = parseInt(process.env.WS_RECONNECT_GRACE_MS || "10000", 10);
const ADMIN_LOGIN_EMAIL = (process.env.ADMIN_LOGIN_EMAIL || "").trim().toLowerCase();
const ADMIN_LOGIN_PASSWORD = process.env.ADMIN_LOGIN_PASSWORD || "";
const ADMIN_PASSWORD_HASH = (process.env.ADMIN_PASSWORD_HASH || "").trim();
const ADMIN_ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS || "")
  .split(",")
  .map((entry) => parseAllowedAdminIp(entry.trim()))
  .filter(Boolean);
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "";
const ADMIN_SESSION_COOKIE = process.env.ADMIN_SESSION_COOKIE || "castled_admin_session";
const ADMIN_SESSION_MAX_AGE_SEC = parseInt(process.env.ADMIN_SESSION_MAX_AGE_SEC || "43200", 10); // 12h
const TRUST_PROXY = parseTrustProxy(process.env.TRUST_PROXY || "");

const app = express();
app.set("trust proxy", TRUST_PROXY);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "50mb" }));
app.use(express.text({ type: "text/*", limit: "10mb" }));

let client = null;

// ——— WebSocket Server (attached to HTTP server)
const server = http.createServer(app);
// Two socket endpoints share this HTTP server, so both are created with noServer and the
// upgrade is routed by path below. Giving each one a `path` instead does not work: every
// WebSocket.Server attached to the same HTTP server receives every upgrade, and the one whose
// path does not match destroys the socket before the right one can take it.
const wss = new WebSocket.Server({ noServer: true });

// The chess cross-server hub gets its own path and its own module. It shares only the HTTP
// server: it holds no editor state and the editor holds none of its.
const chessWss = new WebSocket.Server({ noServer: true });
chessHub.attach(chessWss, { trustedProxies: typeof TRUST_PROXY === "number" ? TRUST_PROXY : 0 });

// Dashboard watchers get their own socket. It carries no key: it is gated by the same admin
// session as the rest of the dashboard, checked during the upgrade below.
const chessWatchWss = new WebSocket.Server({ noServer: true });
chessHub.attachWatchers(chessWatchWss);

server.on("upgrade", (req, socket, head) => {
  let pathname;
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    socket.destroy();
    return;
  }

  // The dashboard's watch socket is admin-only. Checking here rather than after the upgrade
  // means an unauthenticated client never gets a WebSocket at all.
  if (pathname === "/api/chess/watch") {
    if (!buildAdminState(req).body.authenticated) {
      console.warn(`[chess] watch socket denied (${getClientIp(req)})`);
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    chessWatchWss.handleUpgrade(req, socket, head, (ws) =>
      chessWatchWss.emit("connection", ws, req),
    );
    return;
  }

  const target =
    pathname === "/api/editor/ws" ? wss : pathname === "/api/chess/ws" ? chessWss : null;

  if (!target) {
    socket.destroy();
    return;
  }

  target.handleUpgrade(req, socket, head, (ws) => target.emit("connection", ws, req));
});

// Active plugin connections: token -> { ws, pendingRequests }
const plugins = new Map();
// Deliberately ended tokens must not reconnect like a dropped network tunnel.
const endedSessions = new Map();
const ENDED_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
function sessionEnd(token) {
  const ended = endedSessions.get(token);
  if (ended && Date.now() - ended.at > ENDED_SESSION_TTL_MS) {
    endedSessions.delete(token);
    return null;
  }
  return ended;
}

function endSession(token, closed = true) {
  endedSessions.set(token, { closed, at: Date.now() });
  const plugin = plugins.get(token);
  plugins.delete(token);
  hostInfoCache.delete(token);
  for (const [id, request] of pendingRequests) {
    if (request.token !== token) continue;
    clearTimeout(request.timeout);
    pendingRequests.delete(id);
    request.reject(new Error(closed ? "Session closed" : "Session expired"));
  }
  if (plugin?.ws.readyState === WebSocket.OPEN) plugin.ws.close(closed ? 4000 : 4001, closed ? "Session closed" : "Session expired");
}

app.use("/api/editor", (req, res, next) => {
  const ended = sessionEnd(req.query.token);
  if (!ended || req.path === "/session" || req.path === "/session/close") return next();
  res.status(410).json({ success: false, closed: ended.closed, expired: !ended.closed, error: ended.closed ? "Session closed" : "Session expired" });
});

// Pending request callbacks: reqId -> { resolve, reject, timeout }
const pendingRequests = new Map();

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://localhost");
  const token = url.searchParams.get("token");

  if (!token) {
    ws.close(1008, "Missing token");
    return;
  }
  const ended = sessionEnd(token);
  if (ended) {
    ws.close(ended.closed ? 4000 : 4001, ended.closed ? "Session closed" : "Session expired");
    return;
  }

  console.log(`Plugin connected for session: ${token}`);
  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });
  
  // Store connection
  plugins.set(token, { ws });

  ws.on("message", (message) => {
    try {
      const data = JSON.parse(message);
      if (data.type === "RESPONSE" && data.reqId) {
        const callback = pendingRequests.get(data.reqId);
        if (callback) {
          clearTimeout(callback.timeout);
          pendingRequests.delete(data.reqId);
          if (data.error) callback.reject(new Error(data.error));
          else callback.resolve(data.payload);
        }
      }
    } catch (e) {
      console.error("Error handling WS message:", e);
    }
  });

  ws.on("close", (code) => {
    console.log(`Plugin disconnected: ${token}`);
    // A reconnect may already have replaced this socket. Never let the stale
    // socket's delayed close event remove the new tunnel.
    if (plugins.get(token)?.ws === ws) {
      if (code === 4000 || code === 4001) {
        endSession(token, code === 4000);
        return;
      }
      plugins.delete(token);
      hostInfoCache.delete(token);
    }
  });
});

// Keep otherwise-idle tunnels alive through reverse proxies/NAT, and promptly
// discard half-open sockets so the plugin can reconnect the same token.
const heartbeat = setInterval(() => {
  for (const token of endedSessions.keys()) sessionEnd(token);
  for (const { ws } of plugins.values()) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, WS_HEARTBEAT_INTERVAL_MS);
heartbeat.unref();

function getConnectedPlugin(token) {
  const plugin = plugins.get(token);
  return plugin?.ws?.readyState === WebSocket.OPEN ? plugin : null;
}

async function waitForPlugin(token, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (sessionEnd(token)) throw new Error("Session ended");
    const plugin = getConnectedPlugin(token);
    if (plugin) return plugin;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error("Plugin not connected");
}

// Helper to send request to plugin and wait for response. Brief disconnects are
// hidden from the browser while the plugin reconnects with the same token.
async function sendToPlugin(token, type, payload, timeoutMs = 10000) {
  if (sessionEnd(token)) throw new Error("Session ended");
  const plugin = getConnectedPlugin(token) || await waitForPlugin(token, WS_RECONNECT_GRACE_MS);
  return new Promise((resolve, reject) => {

    const reqId = Math.random().toString(36).substring(2, 15);
    const timeout = setTimeout(() => {
      pendingRequests.delete(reqId);
      reject(new Error("Plugin request timed out"));
    }, timeoutMs);

    pendingRequests.set(reqId, { resolve, reject, timeout, token });

    plugin.ws.send(JSON.stringify({ type, reqId, payload }));
  });
}

// Downloads can hold an entire multipath tar.gz. The plugin needs time to build
// that archive and base64 it before the response header even exists.
const DOWNLOAD_BUILD_TIMEOUT_MS = 20 * 60 * 1000;

function sanitizeFilename(name) {
  return String(name || "").replace(/[\r\n"\\]/g, "").trim() || "download.bin";
}

// Large payloads arrive as a manifest plus lazily fetched base64 chunks, so the
// browser gets real streamed bytes and the backend never holds the whole blob.
async function streamDataRef(token, dataRef, res) {
  const { id, total } = dataRef;
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  for (let seq = 0; seq < total; seq++) {
    const chunkResp = await sendToPlugin(token, "DATA_CHUNK_REQ", { id, seq }, 30000);
    const chunk = chunkResp && chunkResp.chunk;
    if (!chunk) {
      res.destroy();
      throw new Error(`Download chunk ${seq}/${total} missing`);
    }
    const ok = res.write(Buffer.from(chunk, "base64"));
    if (!ok) await new Promise((resolve) => res.once("drain", resolve));
  }
  res.end();
}

async function sendDownloadStream(token, payload, res) {
  if (!payload.dataRef || payload.dataRef.id == null) return false;
  res.setHeader("Content-Type", payload.archive ? "application/gzip" : "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${sanitizeFilename(payload.filename)}"`);
  await streamDataRef(token, payload.dataRef, res);
  return true;
}

function parseTrustProxy(value) {
  const trimmed = (value || "").trim();
  if (!trimmed || trimmed.toLowerCase() === "false") return false;
  if (trimmed.toLowerCase() === "true") return 1;
  const num = Number(trimmed);
  if (Number.isInteger(num) && num >= 0) return num;
  return trimmed;
}

function normalizeIp(value) {
  if (!value) return "";
  if (value === "::1") return "127.0.0.1";
  return value.startsWith("::ffff:") ? value.slice(7) : value;
}

function expandIpv6(value) {
  if (!value) return "";
  const [head, tail = ""] = value.toLowerCase().split("::");
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts = tail ? tail.split(":").filter(Boolean) : [];
  const missing = 8 - (headParts.length + tailParts.length);
  if (missing < 0) return "";
  return [...headParts, ...Array(missing).fill("0"), ...tailParts]
    .map((part) => part.padStart(4, "0"))
    .join(":");
}

function ipToBigInt(value) {
  const normalized = normalizeIp(value);
  const version = net.isIP(normalized);
  if (version === 4) {
    return normalized.split(".").reduce((acc, octet) => (acc << 8n) + BigInt(Number(octet)), 0n);
  }
  if (version === 6) {
    const expanded = expandIpv6(normalized);
    if (!expanded) return null;
    return expanded.split(":").reduce((acc, chunk) => (acc << 16n) + BigInt(parseInt(chunk, 16)), 0n);
  }
  return null;
}

function parseAllowedAdminIp(entry) {
  const raw = normalizeIp(entry);
  if (!raw) return null;

  const slashIdx = raw.indexOf("/");
  if (slashIdx === -1) {
    const version = net.isIP(raw);
    if (!version) return null;
    return { type: "single", version, value: raw };
  }

  const ip = raw.slice(0, slashIdx);
  const prefix = Number.parseInt(raw.slice(slashIdx + 1), 10);
  const version = net.isIP(ip);
  const maxBits = version === 4 ? 32 : version === 6 ? 128 : 0;
  if (!version || !Number.isInteger(prefix) || prefix < 0 || prefix > maxBits) return null;

  const ipValue = ipToBigInt(ip);
  if (ipValue === null) return null;

  const hostBits = BigInt(maxBits - prefix);
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << hostBits;
  return {
    type: "cidr",
    version,
    network: ipValue & mask,
    mask,
  };
}

function getClientIp(req) {
  // Express routes carry req.ip, resolved against the trusted-proxy config by the router.
  // Raw WebSocket upgrades never pass through that router, so they arrive without req.ip and
  // used to resolve to the immediate peer — the reverse proxy — whose address then failed the
  // admin-IP gate and silently kept the dashboard's push socket offline forever. Resolve it
  // here the same way the router would so both paths see the same client.
  if (req.ip) return normalizeIp(req.ip);

  if (typeof TRUST_PROXY === "number") {
    const header = req.headers["x-forwarded-for"];
    if (typeof header === "string") {
      const chain = header
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      // The socket peer is the innermost hop; counting back through the trusted ones lands
      // on what the admin actually connected from.
      chain.push(normalizeIp((req.socket && req.socket.remoteAddress) || ""));
      return normalizeIp(chain[Math.max(0, chain.length - 1 - TRUST_PROXY)]);
    }
  }

  return normalizeIp((req.socket && req.socket.remoteAddress) || "");
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  return header.split(";").reduce((acc, part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) return acc;
    acc[key] = decodeURIComponent(value);
    return acc;
  }, {});
}

function serializeCookie(name, value, maxAgeSec) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];

  if (process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }

  return parts.join("; ");
}

function clearCookie(res, name) {
  res.setHeader("Set-Cookie", serializeCookie(name, "", 0));
}

function isAdminConfigured() {
  return Boolean(
    ADMIN_LOGIN_EMAIL &&
    (ADMIN_LOGIN_PASSWORD || ADMIN_PASSWORD_HASH) &&
    ADMIN_ALLOWED_IPS.length &&
    ADMIN_SESSION_SECRET
  );
}

function isAllowedAdminIp(ip) {
  const normalized = normalizeIp(ip);
  const version = net.isIP(normalized);
  if (!version) return false;

  const ipValue = ipToBigInt(normalized);
  if (ipValue === null) return false;

  return ADMIN_ALLOWED_IPS.some((entry) => {
    if (entry.version !== version) return false;
    if (entry.type === "single") return entry.value === normalized;
    return (ipValue & entry.mask) === entry.network;
  });
}

function verifyPassword(password) {
  if (ADMIN_PASSWORD_HASH) {
    const parts = ADMIN_PASSWORD_HASH.split(":");
    if (parts.length !== 3 || parts[0] !== "scrypt") return false;
    const salt = parts[1];
    const storedHash = parts[2];
    const derivedHash = crypto.scryptSync(password, salt, 64).toString("hex");
    const storedBuffer = Buffer.from(storedHash, "hex");
    const derivedBuffer = Buffer.from(derivedHash, "hex");
    if (storedBuffer.length !== derivedBuffer.length) return false;
    return crypto.timingSafeEqual(storedBuffer, derivedBuffer);
  }

  if (!ADMIN_LOGIN_PASSWORD) return false;
  const expectedBuffer = Buffer.from(ADMIN_LOGIN_PASSWORD);
  const receivedBuffer = Buffer.from(password || "");
  if (expectedBuffer.length !== receivedBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

function signAdminSession(payload) {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", ADMIN_SESSION_SECRET)
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${signature}`;
}

function readAdminSession(req) {
  if (!ADMIN_SESSION_SECRET) return null;
  const cookies = parseCookies(req);
  const raw = cookies[ADMIN_SESSION_COOKIE];
  if (!raw) return null;

  const parts = raw.split(".");
  if (parts.length !== 2) return null;

  const expectedSignature = crypto
    .createHmac("sha256", ADMIN_SESSION_SECRET)
    .update(parts[0])
    .digest("base64url");

  const expectedBuffer = Buffer.from(expectedSignature);
  const receivedBuffer = Buffer.from(parts[1]);
  if (expectedBuffer.length !== receivedBuffer.length) return null;
  if (!crypto.timingSafeEqual(expectedBuffer, receivedBuffer)) return null;

  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload || typeof payload !== "object") return null;
    if (!payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (error) {
    return null;
  }
}

function buildAdminState(req) {
  if (!isAdminConfigured()) {
    return {
      status: 503,
      body: {
        configured: false,
        authenticated: false,
        message: "Admin auth is not configured.",
      },
    };
  }

  const ip = getClientIp(req);
  if (!isAllowedAdminIp(ip)) {
    return {
      status: 403,
      body: {
        configured: true,
        authenticated: false,
        denied: true,
        message: "You aren't allowed to be here.",
      },
    };
  }

  const session = readAdminSession(req);
  if (!session || session.ip !== ip || session.email !== ADMIN_LOGIN_EMAIL) {
    return {
      status: 200,
      body: {
        configured: true,
        authenticated: false,
      },
    };
  }

  return {
    status: 200,
    body: {
      configured: true,
      authenticated: true,
      email: ADMIN_LOGIN_EMAIL,
      ip,
    },
  };
}

// ——— Session creation (plugin requests a token, then connects via WS)
app.post("/api/editor/session", async (req, res) => {
  // Plugin simply requests a token. Metadata can be stored in Redis if needed.
  // For now, we just generate a token. The plugin will connect shortly.
  const token = crypto.randomBytes(8).toString("hex");
  // We could store "expected" session in Redis, but we'll trust the WS connection with the token.
  res.json({ token });
});

// ——— Session info (browser)
app.get("/api/editor/session", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ valid: false });
  const ended = sessionEnd(token);
  if (ended) return res.json({ valid: false, closed: ended.closed, expired: !ended.closed });
  
  // Check if plugin is connected
  if (getConnectedPlugin(token)) {
    let basePath = "";
    let rootPath = "";
    let trusted = false;
    let capabilities = [];
    let branding;
    let openPath;
    let pending = 0;
    try {
      const resp = await sendToPlugin(token, "SESSION_INFO", {});
      basePath = (resp && resp.basePath) || "";
      rootPath = (resp && resp.rootPath) || "";
      // Untrusted sessions queue their changes for /sm applyedits, so the editor
      // needs to know in order to show the trust banner.
      trusted = !!(resp && resp.trusted);
      // Features newer plugins add (e.g. "binary-files"); older ones send none.
      capabilities = capabilitiesOf(resp);
      if (resp?.branding && typeof resp.branding.name === "string") {
        const icon = resp.branding.icon;
        branding = {
          name: resp.branding.name.slice(0, 100),
          icon: typeof icon === "string" && icon.length <= 700000 && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(icon) ? icon : null
        };
      }
      if (typeof resp?.openPath === "string") openPath = resp.openPath;
      pending = Number.isInteger(resp?.pending) ? resp.pending : 0;
    } catch (e) {
      // Plugin connected but didn't answer; fall back to empty base path.
      console.error("Session info error:", e.message);
    }
    // Keep the legacy response unchanged when a plugin does not send these fields.
    const response = { valid: true, trusted, basePath, rootPath, capabilities };
    if (branding) response.branding = branding;
    if (openPath) response.openPath = openPath;
    if (pending) response.pending = pending;
    const endedNow = sessionEnd(token);
    if (endedNow) return res.json({ valid: false, closed: endedNow.closed, expired: !endedNow.closed });
    res.json(response);
  } else {
    res.json({ valid: false });
  }
});

app.post("/api/editor/session/close", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  if (sessionEnd(token)) return res.json({ success: true, closed: true });
  if (!getConnectedPlugin(token)) return res.status(409).json({ success: false, error: "Server disconnected. Try closing the session again shortly." });
  try {
    const host = await sendToPlugin(token, "SESSION_INFO", {});
    if (capabilitiesOf(host).includes("session-control")) {
      const result = await sendToPlugin(token, "CLOSE_SESSION", {});
      if (result?.success !== true) return res.status(502).json({ success: false, error: "Server did not confirm closing the session" });
    } else {
      return res.status(409).json({ success: false, error: "Update the ServerManager plugin to close sessions here. This version cannot revoke the server's token or discard its queued changes." });
    }
    // The server has removed the token and discarded queued changes. Refuse
    // future traffic and reconnects for that token on this side as well.
    endSession(token);
    res.json({ success: true, closed: true });
  } catch (error) {
    if (sessionEnd(token)?.closed) return res.json({ success: true, closed: true });
    res.status(502).json({ success: false, error: error.message });
  }
});

// ——— List folder (browser -> plugin)
app.get("/api/editor/files", async (req, res) => {
  const token = req.query.token;
  const path = (req.query.path || "").trim();
  if (!token) return res.status(400).json({ error: "Missing token" });

  try {
    const response = await sendToPlugin(token, "LIST_FILES", { path });
    // response.payload should be { folders: [], files: [] }
    res.json(response || { folders: [], files: [] });
  } catch (e) {
    console.error("List files error:", e.message);
    res.status(502).json({ folders: [], files: [], error: e.message });
  }
});

// ——— Get file content (browser -> plugin)
app.get("/api/editor/file", async (req, res) => {
  const token = req.query.token;
  const path = (req.query.path || "").trim();
  if (!token || !path) return res.status(400).send("Missing token or path");

  try {
    const response = await sendToPlugin(token, "READ_FILE", { path });
    // response.payload should be content string
    if (response === null) return res.status(404).send("File not found");
    res.type("text/plain").send(typeof response === "string" ? response : String(response));
  } catch (e) {
    console.error("Read file error:", e.message);
    res.status(502).send("Error reading file: " + e.message);
  }
});

// Current disk state, deliberately bypassing content staged by this editor
// session. Used for external-change refresh and optimistic concurrency checks.
app.get("/api/editor/file-state", async (req, res) => {
  const token = req.query.token;
  const path = (req.query.path || "").trim();
  if (!token || !path) return res.status(400).json({ error: "Missing token or path" });

  try {
    const content = await sendToPlugin(token, "READ_FILE", { path, diskOnly: true });
    res.json({ exists: content !== null, content: content === null ? null : String(content) });
  } catch (e) {
    console.error("Read file state error:", e.message);
    res.status(502).json({ error: "Error reading file state: " + e.message });
  }
});

// Exact file bytes (PNG textures). Plain reads like this one are not announced in
// chat, unlike /download. Requires a plugin advertising "binary-files".
app.get("/api/editor/file-bytes", async (req, res) => {
  const token = req.query.token;
  const path = (req.query.path || "").trim();
  if (!token || !path) return res.status(400).json({ error: "Missing token or path" });
  const diskOnly = req.query.diskOnly === "1" || req.query.diskOnly === "true";

  try {
    const response = await sendToPlugin(token, "READ_FILE_BYTES", { path, diskOnly }, 30000);
    if (!response || response.success === false) {
      return res.status(502).json({ error: (response && response.error) || "Read failed" });
    }
    if (!response.exists) return res.status(404).json({ exists: false });
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    // The author's version that is still waiting on /sm applyedits.
    if (response.staged) res.setHeader("X-Editor-Staged", "1");
    if (response.dataRef && response.dataRef.id != null) {
      await streamDataRef(token, response.dataRef, res);
      return;
    }
    res.end(Buffer.from(response.data || "", "base64"));
  } catch (e) {
    console.error("Read file bytes error:", e.message);
    if (res.headersSent) { res.destroy(); return; }
    res.status(502).json({ error: "Error reading file: " + e.message });
  }
});

// ——— Apply edits (browser -> plugin)
app.post("/api/editor/apply", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.json({ success: false, message: "Missing token" });

  const edits = req.body && req.body.edits;
  if (!Array.isArray(edits) || edits.length === 0) {
    return res.json({ success: false, message: "No valid edits" });
  }

  try {
    // Protocol: WRITE_FILE expects { path, content }. One request per edit so the
    // plugin can audit each file separately.
    const staged = [];
    const failed = [];
    const binary = edits.some((edit) => edit && edit.encoding === "base64");
    if (binary && !(await getHostInfo(token)).capabilities.includes("binary-files")) {
      return res.json({ success: false, message: "Save failed: this server's ServerManager is too old to save images through apply. Update the plugin." });
    }

    for (const edit of edits) {
      if (!edit.path) continue;
      // Diffing and atomically replacing a large config can legitimately take
      // longer than ordinary metadata requests. Keep this budget local to writes.
      const result = edit.encoding === "base64"
        ? await sendToPlugin(token, "WRITE_FILE_BYTES", { path: edit.path, data: edit.data || "" }, 60000)
        : await sendToPlugin(token, "WRITE_FILE", { path: edit.path, content: edit.content || "" }, 30000);
      // An untrusted session queues the write for in-game approval instead of applying it.
      if (result && result.staged) staged.push({ path: edit.path, message: result.message });
      else if (result && result.success === false) failed.push({ path: edit.path, error: result.error || "Write failed" });
    }

    if (failed.length > 0) {
      return res.json({
        success: false,
        message: "Save failed: " + failed.map((f) => `${f.path} (${f.error})`).join(", "),
        failed
      });
    }

    if (staged.length > 0) {
      return res.json({
        success: true,
        staged: true,
        message: staged[0].message || "Queued for in-game approval.",
        pending: staged.map((s) => s.path)
      });
    }

    res.json({ success: true, message: "Saved successfully." });
  } catch (e) {
    console.error("Apply edits error:", e.message);
    res.status(502).json({ success: false, message: "Save failed: " + e.message });
  }
});

// ——— File operations (browser -> plugin)
app.post("/api/editor/rename", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { path, newPath, overwrite } = req.body || {};
  if (!path || !newPath) return res.status(400).json({ success: false, error: "Missing path or newPath" });
  try {
    const response = await sendToPlugin(token, "RENAME_FILE", { path, newPath, overwrite: !!overwrite });
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/folder", async (req, res) => {
  const token = req.query.token;
  const path = (req.body?.path || "").trim();
  if (!token || !path) return res.status(400).json({ success: false, error: "Missing token or path" });
  try {
    const response = await sendToPlugin(token, "CREATE_FOLDER", { path });
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

// ——— Delete, with remediation for locked files ————————————————————————
//
// Windows refuses to unlink a file while another process holds a handle to it, and a
// running Minecraft server keeps every loaded plugin JAR open for the lifetime of the
// process. So "delete this plugin" can never succeed mid-session on Windows, no matter
// what the plugin-side code does. OneDrive adds transient locks of its own while it
// syncs a file, and those *do* clear on their own.
//
// This all runs against the existing plugin protocol so no plugin update is required:
// retry for the transient case, then offer to rename the file out of the way, which is
// the outcome the admin actually wants (the server stops loading it next boot).

const DELETE_ATTEMPTS = 3;
const DELETE_RETRY_BASE_MS = 400;
const DISABLED_SUFFIX = ".disabled";

// SESSION_INFO is stable for the life of a tunnel, so remember what kind of host we
// are talking to instead of asking again on every failure.
const hostInfoCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function capabilitiesOf(resp) {
  return Array.isArray(resp && resp.capabilities) ? resp.capabilities.filter((c) => typeof c === "string") : [];
}

async function getHostInfo(token) {
  if (hostInfoCache.has(token)) return hostInfoCache.get(token);
  let rootPath = "";
  let capabilities = [];
  let answered = false;
  try {
    const resp = await sendToPlugin(token, "SESSION_INFO", {});
    rootPath = (resp && resp.rootPath) || "";
    capabilities = capabilitiesOf(resp);
    answered = true;
  } catch (e) {
    // Diagnostics only; a missing answer just means a less specific hint.
  }
  const info = {
    rootPath,
    capabilities,
    windows: /^[A-Za-z]:/.test(rootPath),
    oneDrive: /onedrive/i.test(rootPath)
  };
  // Do not remember a timeout as "no capabilities" for the rest of the tunnel's life.
  if (answered) hostInfoCache.set(token, info);
  return info;
}

function isNotFound(message) {
  return /not found/i.test(String(message || ""));
}

function isPluginJar(p) {
  return /\.jar$/i.test(p) && /(^|\/)plugins\//i.test("/" + p);
}

function isPapiExpansion(p) {
  return /placeholderapi\/expansions\//i.test("/" + p);
}

/** A human explanation of why a delete did not go through. */
function explainDeleteFailure(p, host) {
  const reasons = [];
  if (isPluginJar(p)) {
    reasons.push("the server is running and keeps loaded plugin JARs open");
  }
  if (host.windows) {
    reasons.push("Windows will not delete or rename a file that another process has open");
  }
  if (host.oneDrive) {
    reasons.push("OneDrive can also hold the file while it syncs");
  }
  if (reasons.length === 0) {
    reasons.push("the file is locked or permission was denied");
  }
  return reasons.join("; ") + ".";
}

/**
 * Concrete things the admin can do. A JAR held open by the running JVM cannot be
 * removed or renamed from here at all — on Windows that is enforced by the OS, so the
 * only honest advice is to take the lock away first.
 */
function deleteNextSteps(p, host) {
  const steps = [];
  if (isPapiExpansion(p)) {
    steps.push("Run /papi unregister <expansion> (or /papi reload) — PlaceholderAPI may release the file without a restart.");
  }
  if (isPluginJar(p)) {
    steps.push("Stop the server, delete the file, then start it again. This always works.");
  }
  if (host.oneDrive) {
    steps.push("Pause OneDrive syncing (tray icon → Pause) and try again — OneDrive holds files briefly while uploading.");
  }
  if (host.windows) {
    steps.push("If it still refuses while the server is stopped, check the file is not marked read-only.");
  }
  if (steps.length === 0) {
    steps.push("Check file permissions and that no other process has the file open.");
  }
  return steps;
}

/**
 * Deletes each path, retrying the ones that fail. Returns the paths that never went
 * away along with the plugin's last error for each.
 */
async function deleteWithRetry(token, paths) {
  let remaining = paths.slice();
  const lastError = new Map();
  let deleted = 0;

  for (let attempt = 0; attempt < DELETE_ATTEMPTS && remaining.length > 0; attempt++) {
    if (attempt > 0) await sleep(DELETE_RETRY_BASE_MS * attempt);

    const response = await sendToPlugin(token, "DELETE_FILES", { paths: remaining });
    deleted += (response && Number(response.deleted)) || 0;

    const errors = (response && response.errors) || [];
    const failedPaths = [];
    for (const entry of errors) {
      if (!entry || !entry.path) continue;
      lastError.set(entry.path, entry.error || "Delete failed");
      // A missing file is already in the desired state; retrying cannot help.
      if (!isNotFound(entry.error)) failedPaths.push(entry.path);
    }
    remaining = failedPaths;
  }

  return { deleted, remaining, lastError };
}

async function pathExists(token, p) {
  const slash = p.lastIndexOf("/");
  const dir = slash === -1 ? "" : p.slice(0, slash);
  const name = slash === -1 ? p : p.slice(slash + 1);
  try {
    const listing = await sendToPlugin(token, "LIST_FILES", { path: dir });
    const files = (listing && listing.files) || [];
    const folders = (listing && listing.folders) || [];
    return files.includes(name) || folders.includes(name);
  } catch (e) {
    return false;
  }
}

/**
 * Renames a file out of the way so the server stops loading it. Returns the new path,
 * or null when the file is locked hard enough that even a rename is refused.
 */
async function disableByRename(token, p) {
  let target = p + DISABLED_SUFFIX;
  if (await pathExists(token, target)) {
    target = `${p}.${Date.now()}${DISABLED_SUFFIX}`;
  }
  try {
    const response = await sendToPlugin(token, "RENAME_FILE", { path: p, newPath: target, overwrite: false });
    if (response && response.success) return target;
    return null;
  } catch (e) {
    return null;
  }
}

app.post("/api/editor/delete", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const paths = req.body && req.body.paths;
  if (!Array.isArray(paths) || paths.length === 0) return res.status(400).json({ success: false, error: "No paths" });

  // "disable" is the follow-up the browser sends after we report a locked file.
  const disableInstead = req.body && req.body.mode === "disable";

  try {
    const host = await getHostInfo(token);

    if (disableInstead) {
      const disabled = [];
      const failed = [];
      for (const p of paths) {
        const target = await disableByRename(token, p);
        if (target) disabled.push({ path: p, to: target });
        else failed.push({ path: p, error: "Rename refused", hint: explainDeleteFailure(p, host) });
      }
      return res.json({
        success: disabled.length > 0,
        disabled,
        failed,
        nextSteps: failed.length === 0 ? [] : deleteNextSteps(failed[0].path, host),
        error: failed.length === 0 ? undefined :
          `Could not rename ${failed.map((f) => f.path).join(", ")} either — ${failed[0].hint}`
      });
    }

    const { deleted, remaining, lastError } = await deleteWithRetry(token, paths);

    if (remaining.length === 0) {
      // Anything reported as "not found" was already gone, so the request is satisfied.
      return res.json({ success: true, deleted, errors: [] });
    }

    const failed = remaining.map((p) => ({
      path: p,
      error: lastError.get(p) || "Delete failed",
      hint: explainDeleteFailure(p, host)
    }));
    const names = remaining.join(", ");

    res.json({
      success: false,
      deleted,
      errors: failed,
      failed,
      // Renaming works when the lock is OneDrive's or the JAR is not loaded. When the
      // running JVM holds it, Windows refuses the rename too — hence nextSteps.
      canDisable: remaining,
      nextSteps: deleteNextSteps(remaining[0], host),
      error: `Could not delete ${names} — ${failed[0].hint}`
    });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/duplicate", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const paths = req.body && req.body.paths;
  if (!Array.isArray(paths) || paths.length === 0) return res.status(400).json({ success: false, error: "No paths" });
  try {
    const response = await sendToPlugin(token, "DUPLICATE_FILES", { paths });
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/archive", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { paths, destination } = req.body || {};
  if (!Array.isArray(paths) || paths.length === 0) return res.status(400).json({ success: false, error: "No paths" });
  try {
    const response = await sendToPlugin(token, "ARCHIVE_FILES", {
      paths,
      destination: destination || (paths[0].includes("/") ? paths[0].slice(0, paths[0].lastIndexOf("/")) + "/archive.tar.gz" : "archive.tar.gz")
    });
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/unarchive", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { path } = req.body || {};
  if (!path) return res.status(400).json({ success: false, error: "Missing path" });
  try {
    const response = await sendToPlugin(token, "UNARCHIVE_FILE", { path });
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/download", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const paths = req.body && req.body.paths;
  if (!Array.isArray(paths) || paths.length === 0) return res.status(400).json({ success: false, error: "No paths" });
  try {
    const response = await sendToPlugin(token, "DOWNLOAD_FILES", { paths }, DOWNLOAD_BUILD_TIMEOUT_MS);
    if (!response || response.success === false) {
      return res.json(response || { success: false, error: "Download failed" });
    }
    // New plugins: manifest + streamed chunks. Old plugins: one base64 JSON blob.
    const streamed = await sendDownloadStream(token, response, res);
    if (!streamed) res.json(response);
  } catch (e) {
    console.error("Download failed:", e.message);
    if (res.headersSent) { res.destroy(); return; }
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/upload", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { dir, files } = req.body || {};
  if (!Array.isArray(files) || files.length === 0) return res.status(400).json({ success: false, error: "No files" });
  try {
    const response = await sendToPlugin(token, "UPLOAD_FILES", { dir: dir || "", files });
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

// Directory-wide find (walks the tree plugin-side) and its replaces. Replaces go
// through the audit pipeline like any save, so untrusted sessions stage them.
app.post("/api/editor/find", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { dir, query, caseSensitive } = req.body || {};
  if (!query) return res.status(400).json({ success: false, error: "No query" });
  try {
    const response = await sendToPlugin(token, "FIND_IN_FILES", {
      dir: dir || "",
      query,
      caseSensitive: !!caseSensitive
    }, 120000);
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/replace-all", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { path, query, replaceWith } = req.body || {};
  if (!path || query == null || replaceWith == null) {
    return res.status(400).json({ success: false, error: "Missing path, query or replaceWith" });
  }
  try {
    const response = await sendToPlugin(token, "REPLACE_ALL_IN_FILE", { path, query, replaceWith }, 60000);
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});

app.post("/api/editor/replace-one", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, error: "Missing token" });
  const { path, line, start, end, expect, replaceWith } = req.body || {};
  if (!path || !Number.isInteger(line) || !Number.isInteger(start) || !Number.isInteger(end)) {
    return res.status(400).json({ success: false, error: "Missing path or match location" });
  }
  try {
    const response = await sendToPlugin(token, "REPLACE_ONE_IN_FILE", { path, line, start, end, expect: expect || "", replaceWith: replaceWith || "" }, 60000);
    res.json(response || { success: false, error: "No response from plugin" });
  } catch (e) {
    res.status(502).json({ success: false, error: e.message });
  }
});


// ——— Chess dashboard API (owner only, behind the same admin session as the rest)
function requireAdmin(req, res) {
  const state = buildAdminState(req);
  if (!state.body.authenticated) {
    res.status(state.status === 200 ? 401 : state.status).json({ error: "Not signed in" });
    return false;
  }
  return true;
}

app.get("/api/chess/games", (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ games: chessHub.liveGames() });
});

app.get("/api/chess/players", (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ players: chessHub.rosterFrame().players });
});

// The address a player's server dials the hub from — the Minecraft server's own IP, not the
// player's. Resolved per request rather than pushed with the roster so addresses are only
// ever sent to an admin who asked for one.
app.get("/api/chess/player-ip", (req, res) => {
  if (!requireAdmin(req, res)) return;

  const uuid = String((req.query && req.query.uuid) || "");
  if (!uuid) {
    return res.status(400).json({ error: "Missing uuid" });
  }

  const found = chessHub.serverAddressForPlayer(uuid);
  if (!found || !found.ip) {
    return res.status(404).json({ error: "That player is no longer on the network" });
  }
  res.json({ ip: found.ip, port: found.port, server: found.server });
});

app.post("/api/chess/move", (req, res) => {
  if (!requireAdmin(req, res)) return;

  const { gameId, move } = req.body || {};
  if (!gameId || !move) {
    return res.status(400).json({ error: "Missing gameId or move" });
  }

  // Relayed as-is: legality belongs to the server running the game, not here.
  if (!chessHub.sendMove(String(gameId), String(move))) {
    // A held game's server is reconnecting: the move is fine, it just has nowhere to go yet.
    if (chessHub.isGameOffline(String(gameId))) {
      return res.status(503).json({ error: "Their server is reconnecting", retry: true });
    }
    return res.status(404).json({ error: "That game is no longer running" });
  }
  res.json({ sent: true });
});

app.post("/api/chess/challenge", (req, res) => {
  if (!requireAdmin(req, res)) return;

  const { uuid, timeMode, challenger } = req.body || {};
  if (!uuid) {
    return res.status(400).json({ error: "Missing uuid" });
  }

  // The challenger label is shown verbatim in game, so it is bounded here rather than trusted.
  const label = String(challenger || "castled.codes").slice(0, 48);
  const delivered = chessHub.sendChallenge(uuid, label, String(timeMode || "TEN"));

  if (!delivered) {
    return res.status(404).json({ error: "That player is no longer on the network" });
  }
  res.json({ sent: true });
});

app.get("/api/admin/session", (req, res) => {
  const state = buildAdminState(req);
  if (!state.body.authenticated) {
    clearCookie(res, ADMIN_SESSION_COOKIE);
  }
  res.status(state.status).json(state.body);
});

app.post("/api/admin/login", (req, res) => {
  if (!isAdminConfigured()) {
    return res.status(503).json({
      configured: false,
      authenticated: false,
      message: "Admin auth is not configured.",
    });
  }

  const ip = getClientIp(req);
  if (!isAllowedAdminIp(ip)) {
    clearCookie(res, ADMIN_SESSION_COOKIE);
    return res.status(403).json({
      configured: true,
      authenticated: false,
      denied: true,
      message: "You aren't allowed to be here.",
    });
  }

  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const emailMatches = email === ADMIN_LOGIN_EMAIL;
  const passwordMatches = verifyPassword(password);

  if (!emailMatches || !passwordMatches) {
    clearCookie(res, ADMIN_SESSION_COOKIE);
    return res.status(401).json({
      configured: true,
      authenticated: false,
      message: "Invalid email or password.",
    });
  }

  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_SESSION_MAX_AGE_SEC;
  const token = signAdminSession({
    email: ADMIN_LOGIN_EMAIL,
    ip,
    exp: expiresAt,
  });

  res.setHeader("Set-Cookie", serializeCookie(ADMIN_SESSION_COOKIE, token, ADMIN_SESSION_MAX_AGE_SEC));
  res.json({
    configured: true,
    authenticated: true,
    email: ADMIN_LOGIN_EMAIL,
    message: "Signed in successfully.",
  });
});

app.post("/api/admin/logout", (req, res) => {
  clearCookie(res, ADMIN_SESSION_COOKIE);
  res.json({ ok: true });
});

// ——— Site configuration: the admin picks the public homepage background here.
const SITE_CONFIG_PATH = path.resolve(
  process.env.SITE_CONFIG_PATH || path.join(__dirname, "data", "site-config.json"),
);
// Keep this list in sync with the effect ids js/background-effect.js knows how to draw.
const SITE_BACKGROUND_EFFECTS = [
  "matrixrain",
  "enchantmenttable",
  "nebulawaves",
  "nebulaparticles",
  "nebulagrid",
  "nebulavoxels",
  "nebulalightning",
  "liquidchrome",
  "retrogrid",
];
const SITE_BACKGROUND_RANDOM = "random";
const SITE_BACKGROUND_QUALITIES = ["low", "medium", "high"];

function isValidBackgroundEffect(effect) {
  return effect === SITE_BACKGROUND_RANDOM || SITE_BACKGROUND_EFFECTS.includes(effect);
}

function readSiteConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(SITE_CONFIG_PATH, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function writeSiteConfig(config) {
  fs.mkdirSync(path.dirname(SITE_CONFIG_PATH), { recursive: true });
  fs.writeFileSync(SITE_CONFIG_PATH, JSON.stringify(config, null, 2) + "\n");
}

app.get("/api/site-config", (req, res) => {
  const config = readSiteConfig();
  res.json({
    backgroundEffect: isValidBackgroundEffect(config.backgroundEffect)
      ? config.backgroundEffect
      : null,
    backgroundQuality: SITE_BACKGROUND_QUALITIES.includes(config.backgroundQuality)
      ? config.backgroundQuality
      : null,
  });
});

app.post("/api/admin/site-config", (req, res) => {
  if (!requireAdmin(req, res)) return;
  const effect = String(req.body?.backgroundEffect ?? "");
  const quality = String(req.body?.backgroundQuality ?? "");
  if (effect && !isValidBackgroundEffect(effect)) {
    return res.status(400).json({ error: "Unknown background effect." });
  }
  if (quality && !SITE_BACKGROUND_QUALITIES.includes(quality)) {
    return res.status(400).json({ error: "Unknown background quality." });
  }
  const config = readSiteConfig();
  if (effect) config.backgroundEffect = effect;
  else delete config.backgroundEffect;
  if (quality) config.backgroundQuality = quality;
  else delete config.backgroundQuality;
  try {
    writeSiteConfig(config);
  } catch (error) {
    console.error("[site-config] write failed:", error);
    return res.status(500).json({ error: "Could not save the background choice." });
  }
  res.json({ ok: true, backgroundEffect: effect || null, backgroundQuality: quality || null });
});

// ——— License API (unchanged)
function readAuthorizedLicenses() {
  try {
    const dir = path.dirname(AUTHORIZED_LICENSES_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(AUTHORIZED_LICENSES_PATH)) return [];
    const raw = fs.readFileSync(AUTHORIZED_LICENSES_PATH, "utf8");
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}

function writeAuthorizedLicenses(list) {
  const dir = path.dirname(AUTHORIZED_LICENSES_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(AUTHORIZED_LICENSES_PATH, JSON.stringify(list, null, 2), "utf8");
}

function parseSpigotUserIdFromToken(token) {
  if (!token || !token.startsWith("USER-")) return null;
  const afterUser = token.slice(5);
  const idx = afterUser.indexOf("-NONCE-");
  return idx > 0 ? afterUser.slice(0, idx).trim() : null;
}

function entryMatchesSpigotUserId(entry, spigotUserId) {
  if (entry.spigotUserId === spigotUserId) return true;
  const fromToken = parseSpigotUserIdFromToken(entry.spigotToken);
  return fromToken != null && fromToken === spigotUserId;
}

function entryAllowsValidation(entry) {
  return entry && entry.syncedOnly !== true;
}

function upsertMarketplaceSyncedLicense(data) {
  const key = (data.key || "").trim();
  const platform = (data.platform || "").trim();
  const user = (data.user || "").trim();
  if (!key || !platform || !user) {
    return { ok: false, status: 400, body: { error: "Missing key, platform, or user" } };
  }

  const list = readAuthorizedLicenses();
  const now = new Date().toISOString();
  const index = list.findIndex((entry) =>
    (entry.key && entry.key === key) ||
    ((entry.platform || "") === platform && (entry.user || "") === user)
  );

  if (index >= 0) {
    const existing = list[index] || {};
    list[index] = {
      ...existing,
      key,
      platform,
      user,
      source: existing.source || "marketplace-sync",
      syncedOnly: existing.syncedOnly === undefined ? true : existing.syncedOnly,
      updatedAt: now,
      createdAt: existing.createdAt || now,
    };
  } else {
    list.push({
      key,
      platform,
      user,
      source: "marketplace-sync",
      syncedOnly: true,
      createdAt: now,
      updatedAt: now,
    });
  }

  writeAuthorizedLicenses(list);
  return { ok: true, status: index >= 0 ? 200 : 201, body: { ok: true, synced: true, key, platform, user } };
}

// Plugin: validate by Spigot user ID (stable per purchaser) or config key. ?spigotUserId=... or ?key=...
// Backward compat: ?spigot=USER-123-NONCE-xxx still works (we parse userId from it).
app.get("/api/license/validate", (req, res) => {
  const spigotUserIdParam = (req.query.spigotUserId || "").trim();
  const key = (req.query.key || "").trim();
  const spigotTokenParam = (req.query.spigot || "").trim();
  const spigotUserId = spigotUserIdParam || parseSpigotUserIdFromToken(spigotTokenParam);
  if (!spigotUserId && !key) return res.json({ valid: false, reason: "Missing spigotUserId or key" });
  const list = readAuthorizedLicenses();
  const found = spigotUserId
    ? list.some((e) => entryAllowsValidation(e) && entryMatchesSpigotUserId(e, spigotUserId))
    : list.some((e) => entryAllowsValidation(e) && (e.key || e.spigotToken) === key);
  res.json({ valid: !!found, reason: found ? undefined : "Not authorized" });
});

// Plugin: sync non-Spigot marketplace metadata for bot visibility. Stored as metadata-only; not used by /api/license/validate.
app.post("/api/license/sync-marketplace", (req, res) => {
  const result = upsertMarketplaceSyncedLicense(req.body || {});
  res.status(result.status).json(result.body);
});

// Discord bot: list licenses (requires Authorization: Bearer <LICENSE_BOT_SECRET>)
app.get("/api/licenses", (req, res) => {
  const auth = req.get("Authorization") || "";
  if (!LICENSE_BOT_SECRET || auth !== `Bearer ${LICENSE_BOT_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const list = readAuthorizedLicenses();
  res.json({ licenses: list });
});

// Discord bot: add Spigot user (after /verify). Body: { spigotUserId } or { spigotToken } (we parse userId). One entry per Spigot user.
app.post("/api/license", (req, res) => {
  const auth = req.get("Authorization") || "";
  if (!LICENSE_BOT_SECRET || auth !== `Bearer ${LICENSE_BOT_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  let spigotUserId = (req.body?.spigotUserId ?? "").toString().trim();
  const spigotToken = (req.body?.spigotToken ?? req.body?.key ?? "").toString().trim();
  if (!spigotUserId && spigotToken) spigotUserId = parseSpigotUserIdFromToken(spigotToken) || "";
  if (!spigotUserId) return res.status(400).json({ error: "Missing spigotUserId or spigotToken" });
  const discordId = req.body?.discordId != null ? String(req.body.discordId) : "";
  const spigotProfileUrl = req.body?.spigotProfileUrl != null ? String(req.body.spigotProfileUrl) : "";
  const list = readAuthorizedLicenses();
  if (list.some((e) => e.spigotUserId === spigotUserId || entryMatchesSpigotUserId(e, spigotUserId))) {
    return res.status(409).json({ error: "Already authorized" });
  }
  const entry = {
    spigotUserId,
    discordId,
    spigotProfileUrl,
    createdAt: new Date().toISOString(),
  };
  list.push(entry);
  writeAuthorizedLicenses(list);
  res.status(201).json({ ok: true, spigotUserId: entry.spigotUserId });
});

// Send 500 on uncaught route errors so client gets a response instead of "no bytes"
app.use((err, req, res, next) => {
  console.error("Editor backend error", err);
  if (!res.headersSent) res.status(500).json({ error: err.message || "Internal error" });
});

async function main() {
  try {
    client = redis.createClient({
      url: REDIS_URL,
      socket: {
        reconnectStrategy: false,
      },
    });
    client.on("error", (err) => console.error("Redis error", err));
    await client.connect();
  } catch (e) {
    client = null;
    console.warn("Redis connect failed, continuing without Redis:", e.message);
  }

  server.listen(PORT, () => {
    console.log(`Editor backend listening on port ${PORT} (Redis TTL ${SESSION_TTL_SEC}s)`);
  });
}

main();
