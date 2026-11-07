const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");
const WebSocket = require("ws");

let backend;
let baseUrl;

test.before(async () => {
  const port = 31000 + Math.floor(Math.random() * 1000);
  baseUrl = `http://127.0.0.1:${port}`;
  backend = spawn(process.execPath, ["server.js"], {
    cwd: __dirname + "/..",
    env: {
      ...process.env,
      PORT: String(port),
      REDIS_URL: "redis://127.0.0.1:1",
      WS_HEARTBEAT_INTERVAL_MS: "50",
      WS_RECONNECT_GRACE_MS: "500",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  backend.stdout.on("data", (chunk) => { output += chunk; });
  const deadline = Date.now() + 5000;
  while (!output.includes("Editor backend listening") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(output, /Editor backend listening/);
});

test.after(() => backend?.kill());

test("server branding and a specific open file are forwarded with session info", async () => {
  const token = "branding-session";
  const branding = { name: "Survival Test", icon: "data:image/png;base64,iVBORw0KGgo=" };
  const ws = await connect(token, () => ({ trusted: true, basePath: "Allium", rootPath: "/server/plugins", capabilities: ["binary-files", "session-control"], branding, openPath: "Allium/config.yml", pending: 3 }));
  try {
    const data = await (await fetch(`${baseUrl}/api/editor/session?token=${token}`)).json();
    assert.deepEqual(data.branding, branding);
    assert.equal(data.openPath, "Allium/config.yml");
    assert.equal(data.pending, 3);
  } finally { ws.close(); }
});

test("branding never forwards remote or executable icon URLs", async () => {
  const token = "branding-invalid-icon";
  const ws = await connect(token, () => ({ branding: { name: "Server", icon: "javascript:alert(1)" } }));
  try {
    const data = await (await fetch(`${baseUrl}/api/editor/session?token=${token}`)).json();
    assert.deepEqual(data.branding, { name: "Server", icon: null });
  } finally { ws.close(); }
});

test("browser closure reaches the plugin and revoked tokens cannot read or reconnect", async () => {
  const token = "browser-close-session";
  const calls = [];
  const ws = await connect(token, (request) => {
    calls.push(request.type);
    if (request.type === "SESSION_INFO") return { capabilities: ["session-control"] };
    if (request.type === "CLOSE_SESSION") return { success: true };
    return "should not be read";
  });
  const closed = once(ws, "close");
  const response = await fetch(`${baseUrl}/api/editor/session/close?token=${token}`, { method: "POST" });
  assert.deepEqual(await response.json(), { success: true, closed: true });
  assert.equal((await closed)[0], 4000);
  assert.deepEqual(calls, ["SESSION_INFO", "CLOSE_SESSION"]);
  assert.deepEqual(await (await fetch(`${baseUrl}/api/editor/session?token=${token}`)).json(), { valid: false, closed: true, expired: false });
  const read = await fetch(`${baseUrl}/api/editor/file?token=${token}&path=config.yml`);
  assert.equal(read.status, 410);
  assert.equal((await read.json()).closed, true);
  const replacement = new WebSocket(baseUrl.replace("http", "ws") + `/api/editor/ws?token=${token}`);
  assert.equal((await once(replacement, "close"))[0], 4000);
  assert.deepEqual(calls, ["SESSION_INFO", "CLOSE_SESSION"]);
  assert.equal((await fetch(`${baseUrl}/api/editor/session/close?token=${token}`, { method: "POST" })).status, 200, "closing again is safe");
});

test("in-game closure and expiry are distinguishable from a reconnect gap", async () => {
  for (const [code, closed] of [[4000, true], [4001, false]]) {
    const token = "ingame-end-" + code;
    const ws = await connect(token);
    const ended = once(ws, "close");
    ws.close(code, closed ? "Session closed" : "Session expired");
    await ended;
    const response = await fetch(`${baseUrl}/api/editor/session?token=${token}`);
    assert.deepEqual(await response.json(), { valid: false, closed, expired: !closed });
  }
});

test("a stale socket closing deliberately cannot revoke its replacement", async () => {
  const token = "stale-closed-socket";
  const old = await connect(token);
  const current = await connect(token);
  const ended = once(old, "close");
  old.close(4000, "Session closed");
  await ended;
  assert.equal((await (await fetch(`${baseUrl}/api/editor/session?token=${token}`)).json()).valid, true);
  current.close();
});

test("older plugins are asked to upgrade without sending an unsupported close request", async () => {
  const token = "legacy-close-session";
  const calls = [];
  const ws = await connect(token, request => { calls.push(request.type); return { capabilities: [] }; });
  assert.equal((await fetch(`${baseUrl}/api/editor/session/close?token=${token}`, { method: "POST" })).status, 409);
  assert.deepEqual(calls, ["SESSION_INFO"]);
  ws.close();
});

test("older plugins with queued changes are not falsely reported as fully closed", async () => {
  const token = "legacy-pending-close";
  const ws = await connect(token, () => ({ capabilities: [], pending: 2 }));
  try {
    const response = await fetch(`${baseUrl}/api/editor/session/close?token=${token}`, { method: "POST" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /queued changes/);
    assert.equal((await (await fetch(`${baseUrl}/api/editor/session?token=${token}`)).json()).valid, true);
  } finally { ws.close(); }
});

async function connect(token, responder) {
  const ws = new WebSocket(baseUrl.replace("http", "ws") + `/api/editor/ws?token=${token}`);
  await once(ws, "open");
  ws.on("message", (raw) => {
    const request = JSON.parse(raw);
    const payload = responder
      ? responder(request)
      : { basePath: "", rootPath: "", trusted: false };
    ws.send(JSON.stringify({ type: "RESPONSE", reqId: request.reqId, payload }));
  });
  return ws;
}

test("heartbeat keeps an idle plugin tunnel usable", async () => {
  const token = "heartbeat-session";
  const ws = await connect(token);
  await new Promise((resolve) => setTimeout(resolve, 180));
  const response = await fetch(`${baseUrl}/api/editor/session?token=${token}`);
  assert.deepEqual(await response.json(), { valid: true, trusted: false, basePath: "", rootPath: "", capabilities: [] });
  ws.close();
});

test("closing a replaced socket does not invalidate the reconnected session", async () => {
  const token = "reconnected-session";
  const oldSocket = await connect(token);
  const newSocket = await connect(token);
  oldSocket.close();
  await once(oldSocket, "close");
  const response = await fetch(`${baseUrl}/api/editor/session?token=${token}`);
  assert.equal((await response.json()).valid, true);
  newSocket.close();
});

test("a browser request survives a brief reconnect gap", async () => {
  const token = "brief-gap-session";
  const oldSocket = await connect(token);
  oldSocket.close();
  await once(oldSocket, "close");

  const pendingResponse = fetch(`${baseUrl}/api/editor/files?token=${token}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const newSocket = await connect(token);
  const response = await pendingResponse;

  assert.equal(response.status, 200);
  newSocket.close();
});

test("disk state reads bypass session-staged content", async () => {
  const token = "disk-state-session";
  let request;
  const ws = await connect(token, (incoming) => {
    request = incoming;
    return "fresh from disk";
  });

  const response = await fetch(`${baseUrl}/api/editor/file-state?token=${token}&path=plugins/Test/config.yml`);

  assert.deepEqual(await response.json(), { exists: true, content: "fresh from disk" });
  assert.equal(request.type, "READ_FILE");
  assert.deepEqual(request.payload, { path: "plugins/Test/config.yml", diskOnly: true });
  ws.close();
});

test("folder creation is forwarded to the plugin", async () => {
  const token = "create-folder-session";
  let request;
  const ws = await connect(token, (incoming) => {
    request = incoming;
    return { success: true, path: incoming.payload.path };
  });

  const response = await fetch(`${baseUrl}/api/editor/folder?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "plugins/Test/new-folder" }),
  });

  assert.deepEqual(await response.json(), { success: true, path: "plugins/Test/new-folder" });
  assert.equal(request.type, "CREATE_FOLDER");
  assert.deepEqual(request.payload, { path: "plugins/Test/new-folder" });
  ws.close();
});

test("find in files is forwarded to the plugin", async () => {
  const token = "find-files-session";
  let request;
  const ws = await connect(token, (incoming) => {
    request = incoming;
    return {
      success: true,
      dir: incoming.payload.dir,
      files: [{ path: "plugins/Allium/harvest/crops/potato.yml", count: 2, hits: [] }],
      count: 2,
      fileCount: 1,
    };
  });

  const response = await fetch(`${baseUrl}/api/editor/find?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dir: "plugins/Allium", query: "requires-water", caseSensitive: false }),
  });

  assert.equal(request.type, "FIND_IN_FILES");
  assert.deepEqual(request.payload, { dir: "plugins/Allium", query: "requires-water", caseSensitive: false });
  const payload = await response.json();
  assert.equal(payload.success, true);
  assert.equal(payload.count, 2);
  assert.equal(payload.files[0].path, "plugins/Allium/harvest/crops/potato.yml");
  ws.close();
});

test("replace ops are forwarded to the plugin", async () => {
  const token = "replace-session";
  const requests = [];
  const ws = await connect(token, (incoming) => {
    requests.push(incoming);
    return { success: true, count: 3, path: incoming.payload.path };
  });

  const replaceAll = await fetch(`${baseUrl}/api/editor/replace-all?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "plugins/Allium/harvest/crops/potato.yml", query: "requires-water: true", replaceWith: "requires-water: false" }),
  });
  assert.equal(requests[0].type, "REPLACE_ALL_IN_FILE");
  assert.deepEqual(requests[0].payload, {
    path: "plugins/Allium/harvest/crops/potato.yml",
    query: "requires-water: true",
    replaceWith: "requires-water: false",
  });
  assert.deepEqual(await replaceAll.json(), { success: true, count: 3, path: "plugins/Allium/harvest/crops/potato.yml" });

  const replaceOne = await fetch(`${baseUrl}/api/editor/replace-one?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "plugins/Allium/harvest/crops/potato.yml", line: 4, start: 6, end: 21, expect: "requires-water", replaceWith: "auto-water" }),
  });
  assert.equal(requests[1].type, "REPLACE_ONE_IN_FILE");
  assert.deepEqual(requests[1].payload, {
    path: "plugins/Allium/harvest/crops/potato.yml",
    line: 4,
    start: 6,
    end: 21,
    expect: "requires-water",
    replaceWith: "auto-water",
  });
  const onePayload = await replaceOne.json();
  assert.equal(onePayload.success, true);
  assert.equal(onePayload.count, 3);
  ws.close();
});

test("find without a query is rejected before reaching the plugin", async () => {
  const token = "find-empty-session";
  let sawRequest = false;
  const ws = await connect(token, () => {
    sawRequest = true;
    return { success: true };
  });

  const response = await fetch(`${baseUrl}/api/editor/find?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dir: "plugins" }),
  });

  assert.equal(response.status, 400);
  const payload = await response.json();
  assert.equal(payload.success, false);
  assert.equal(sawRequest, false);
  ws.close();
});

test("session info passes plugin capabilities through to the browser", async () => {
  const token = "capabilities-session";
  const ws = await connect(token, () => ({ basePath: "", rootPath: "/srv", trusted: true, capabilities: ["binary-files", 7] }));
  const response = await fetch(`${baseUrl}/api/editor/session?token=${token}`);
  assert.deepEqual((await response.json()).capabilities, ["binary-files"]);
  ws.close();
});

test("file bytes are returned exactly, with staged and missing files told apart", async () => {
  const token = "file-bytes-session";
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]);
  const requests = [];
  const ws = await connect(token, (incoming) => {
    requests.push(incoming);
    if (incoming.payload.path === "missing.png") return { success: true, exists: false };
    return { success: true, exists: true, staged: !incoming.payload.diskOnly, data: png.toString("base64") };
  });

  const staged = await fetch(`${baseUrl}/api/editor/file-bytes?token=${token}&path=plugins/Pack/stone.png`);
  assert.equal(staged.status, 200);
  assert.equal(staged.headers.get("x-editor-staged"), "1");
  assert.deepEqual(Buffer.from(await staged.arrayBuffer()), png);
  assert.equal(requests[0].type, "READ_FILE_BYTES");
  assert.deepEqual(requests[0].payload, { path: "plugins/Pack/stone.png", diskOnly: false });

  const disk = await fetch(`${baseUrl}/api/editor/file-bytes?token=${token}&path=plugins/Pack/stone.png&diskOnly=1`);
  assert.equal(disk.headers.get("x-editor-staged"), null);
  assert.equal(requests[1].payload.diskOnly, true);

  const missing = await fetch(`${baseUrl}/api/editor/file-bytes?token=${token}&path=missing.png`);
  assert.equal(missing.status, 404);
  ws.close();
});

test("large file bytes are streamed from plugin-side chunks", async () => {
  const token = "file-bytes-chunked-session";
  const content = Buffer.alloc(700000);
  for (let i = 0; i < content.length; i++) content[i] = (i * 31) % 256;
  const encoded = content.toString("base64");
  const chunkChars = 400000;
  const total = Math.ceil(encoded.length / chunkChars);
  const ws = await connect(token, (incoming) => {
    if (incoming.type === "READ_FILE_BYTES") return { success: true, exists: true, data: null, dataRef: { id: "ref-1", total } };
    const { seq } = incoming.payload;
    return { id: "ref-1", seq, chunk: encoded.slice(seq * chunkChars, (seq + 1) * chunkChars) };
  });
  const response = await fetch(`${baseUrl}/api/editor/file-bytes?token=${token}&path=big.png`);
  assert.equal(response.status, 200);
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(content));
  ws.close();
});

test("binary edits are written with WRITE_FILE_BYTES when the plugin supports it", async () => {
  const token = "binary-apply-session";
  const requests = [];
  const ws = await connect(token, (incoming) => {
    requests.push(incoming);
    if (incoming.type === "SESSION_INFO") return { basePath: "", rootPath: "", trusted: true, capabilities: ["binary-files"] };
    return { success: true };
  });
  const response = await fetch(`${baseUrl}/api/editor/apply?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ edits: [
      { path: "plugins/Pack/a.yml", content: "a: 1\n" },
      { path: "plugins/Pack/stone.png", data: "iVBORw0KGgo=", encoding: "base64" },
    ] }),
  });
  assert.deepEqual(await response.json(), { success: true, message: "Saved successfully." });
  const writes = requests.filter((r) => r.type !== "SESSION_INFO");
  assert.equal(writes[0].type, "WRITE_FILE");
  assert.equal(writes[1].type, "WRITE_FILE_BYTES");
  assert.deepEqual(writes[1].payload, { path: "plugins/Pack/stone.png", data: "iVBORw0KGgo=" });
  ws.close();
});

test("binary edits are refused rather than sent to a plugin that cannot take them", async () => {
  const token = "binary-apply-old-plugin";
  const types = [];
  const ws = await connect(token, (incoming) => {
    types.push(incoming.type);
    return incoming.type === "SESSION_INFO" ? { basePath: "", rootPath: "", trusted: true } : { success: true };
  });
  const response = await fetch(`${baseUrl}/api/editor/apply?token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ edits: [{ path: "stone.png", data: "AAAA", encoding: "base64" }] }),
  });
  const payload = await response.json();
  assert.equal(payload.success, false);
  assert.match(payload.message, /too old/);
  assert.deepEqual(types, ["SESSION_INFO"]);
  ws.close();
});
