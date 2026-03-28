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
const http = require("http");

const PORT = process.env.PORT || 3000;
const LICENSE_BOT_SECRET = process.env.LICENSE_BOT_SECRET || "";
const AUTHORIZED_LICENSES_PATH = path.resolve(process.env.AUTHORIZED_LICENSES_PATH || path.join(__dirname, "data", "authorized_licenses.json"));
const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const SESSION_TTL_SEC = parseInt(process.env.SESSION_TTL_SEC || "7200", 10); // 2h

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "50mb" }));
app.use(express.text({ type: "text/*", limit: "10mb" }));

let client = null;

// ——— WebSocket Server (attached to HTTP server)
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: "/api/editor/ws" });

// Active plugin connections: token -> { ws, pendingRequests }
const plugins = new Map();

// Pending request callbacks: reqId -> { resolve, reject, timeout }
const pendingRequests = new Map();

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://localhost");
  const token = url.searchParams.get("token");

  if (!token) {
    ws.close(1008, "Missing token");
    return;
  }

  console.log(`Plugin connected for session: ${token}`);
  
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

  ws.on("close", () => {
    console.log(`Plugin disconnected: ${token}`);
    plugins.delete(token);
  });
});

// Helper to send request to plugin and wait for response
function sendToPlugin(token, type, payload, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const plugin = plugins.get(token);
    if (!plugin || !plugin.ws || plugin.ws.readyState !== WebSocket.OPEN) {
      return reject(new Error("Plugin not connected"));
    }

    const reqId = Math.random().toString(36).substring(2, 15);
    const timeout = setTimeout(() => {
      pendingRequests.delete(reqId);
      reject(new Error("Plugin request timed out"));
    }, timeoutMs);

    pendingRequests.set(reqId, { resolve, reject, timeout });

    plugin.ws.send(JSON.stringify({ type, reqId, payload }));
  });
}

// ——— Session creation (plugin requests a token, then connects via WS)
app.post("/api/editor/session", async (req, res) => {
  // Plugin simply requests a token. Metadata can be stored in Redis if needed.
  // For now, we just generate a token. The plugin will connect shortly.
  const token = require("crypto").randomBytes(8).toString("hex");
  // We could store "expected" session in Redis, but we'll trust the WS connection with the token.
  res.json({ token });
});

// ——— Session info (browser)
app.get("/api/editor/session", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ valid: false });
  
  // Check if plugin is connected
  if (plugins.has(token)) {
    // We could ask plugin for base path, but let's assume valid
    res.json({ valid: true, trusted: true, basePath: "" });
  } else {
    res.json({ valid: false });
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

// ——— Apply edits (browser -> plugin)
app.post("/api/editor/apply", async (req, res) => {
  const token = req.query.token;
  if (!token) return res.status(400).json({ success: false, message: "Missing token" });

  const edits = req.body && req.body.edits;
  if (!Array.isArray(edits) || edits.length === 0) {
    return res.json({ success: false, message: "No valid edits" });
  }

  try {
    // Send each edit or batch? Let's send batch.
    // Protocol: WRITE_FILE expects { path, content }
    // If multiple edits, we can send multiple requests or a batch request.
    // Let's implement batch on plugin side or just loop here.
    // Looping here is easier for now to reuse WRITE_FILE type.
    
    for (const edit of edits) {
      if (edit.path) {
        await sendToPlugin(token, "WRITE_FILE", { path: edit.path, content: edit.content || "" });
      }
    }
    
    res.json({ success: true, message: "Saved successfully." });
  } catch (e) {
    console.error("Apply edits error:", e.message);
    res.status(502).json({ success: false, message: "Save failed: " + e.message });
  }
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
    client = redis.createClient({ url: REDIS_URL });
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
