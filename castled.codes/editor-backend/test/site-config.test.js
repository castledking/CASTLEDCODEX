const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

let backend;
let baseUrl;
let tmpDir;

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "site-config-test-"));
  const port = 32000 + Math.floor(Math.random() * 1000);
  baseUrl = `http://127.0.0.1:${port}`;
  backend = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      REDIS_URL: "redis://127.0.0.1:1",
      SITE_CONFIG_PATH: path.join(tmpDir, "site-config.json"),
      ADMIN_LOGIN_EMAIL: "admin@example.com",
      ADMIN_LOGIN_PASSWORD: "test-password-123",
      ADMIN_ALLOWED_IPS: "127.0.0.1",
      ADMIN_SESSION_SECRET: "test-session-secret",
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

test.after(() => {
  backend?.kill();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("admin can save random backgroundEffect and public config returns it", async () => {
  const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.com", password: "test-password-123" }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const saveRes = await fetch(`${baseUrl}/api/admin/site-config`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify({ backgroundEffect: "random", backgroundQuality: "high" }),
  });
  assert.equal(saveRes.status, 200);
  assert.deepEqual(await saveRes.json(), {
    ok: true,
    backgroundEffect: "random",
    backgroundQuality: "high",
  });

  const getRes = await fetch(`${baseUrl}/api/site-config`);
  assert.equal(getRes.status, 200);
  assert.deepEqual(await getRes.json(), {
    backgroundEffect: "random",
    backgroundQuality: "high",
  });

  const invalidRes = await fetch(`${baseUrl}/api/admin/site-config`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify({ backgroundEffect: "not-a-real-effect", backgroundQuality: "high" }),
  });
  assert.equal(invalidRes.status, 400);
});
