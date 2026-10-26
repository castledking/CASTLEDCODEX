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
  assert.deepEqual(await response.json(), { valid: true, trusted: false, basePath: "", rootPath: "" });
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
