import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

import { attachResourceFile, resolveSpigotDownload, submitToSpigotmc } from '../src/spigot-release.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
const workflow = readFileSync(new URL('../../.github/workflows/plugin-release.yml', import.meta.url), 'utf8');
const resource = 'https://www.spigotmc.org/resources/126462';
const jarContents = 'allium-core-jar-fixture';

test('the Allium SpigotMC step mounts the staged core jar under its upload name', () => {
  assert.equal(config.Allium.spigot_upload, true);
  assert.equal(config.Stall.spigot_upload, undefined);
  assert.match(workflow, /primary_jar_override="\$assets_dir\/Allium-Paper-\$\{VERSION\}\.jar"/);
  assert.match(workflow, /PRIMARY_JAR: \$\{\{ steps\.build\.outputs\.primary_jar \}\}/);
  assert.match(workflow, /"\$PRIMARY_JAR:\/tmp\/Allium\.jar:ro" -e JAR_PATH=\/tmp\/Allium\.jar/);
});

const stallUrl = 'https://modrinth.com/plugin/stall';
const stallDownload = resolveSpigotDownload({
  repoName: 'Stall', repoConfig: config.Stall, version: '1.1.0', releaseTag: 'v1.1.0',
  repoOwner: 'castledking', jarPath: '/runner/Stall-Paper-1.1.0.jar',
});

test('Stall requires an external version even when a Paper JAR is staged', () => {
  assert.deepEqual(stallDownload, { url: stallUrl, requireVersion: true });
});

const gp3dUrl = 'https://modrinth.com/plugin/griefprevention-3d#download';
const gp3dDownload = resolveSpigotDownload({
  repoName: 'GriefPrevention3D', repoConfig: config.GriefPrevention3D, version: '20.0.0',
  releaseTag: 'v20.0.0', repoOwner: 'castledking', jarPath: '/runner/GriefPrevention3D.jar',
});

test('GP3D chooses an external URL and passes no JAR to the SpigotMC container', t => {
  assert.deepEqual(gp3dDownload, { url: gp3dUrl, requireVersion: true });
  const step = workflow.split(/^      - name: /m).find(part => part.startsWith('Publish to SpigotMC\n'));
  const script = step.split(/^        run: \|\n/m)[1].replace(/^          /gm, '')
    .replace('${{ steps.notes.outputs.dir }}', '/runner/notes');
  const dir = mkdtempSync(join(tmpdir(), 'spigot-step-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'docker'), '#!/bin/bash\nprintf "%s\\n" "$@" > docker-args\n', { mode: 0o755 });
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8', cwd: dir,
    env: { PATH: dir + ':' + process.env.PATH, REPO_NAME: 'GriefPrevention3D',
      PRIVATE_REPOSITORY: 'false', PRIMARY_JAR: '/runner/GriefPrevention3D.jar' },
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const args = readFileSync(join(dir, 'docker-args'), 'utf8');
  assert.match(args, /^castled-release-automation$/m);
  assert.doesNotMatch(args, /JAR_PATH|\.jar/);
});

async function setup(t) {
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  } catch (error) {
    if (!error.message.includes("Executable doesn't exist")) throw error;
    t.skip('Playwright Chromium is not installed');
    return null;
  }
  t.after(() => browser.close());
  const dir = mkdtempSync(join(tmpdir(), 'spigot-upload-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const jarPath = join(dir, 'Allium.jar');
  writeFileSync(jarPath, jarContents);
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  return { page, jarPath };
}

// Playwright only routes the first request in an HTTP redirect chain.
// Start a new navigation so the destination also stays in the local fixture.
function redirect(route, url) {
  return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(url)})</script>` });
}

for (const [title, resourceId, version, download, url] of [
  ['GP3D', '127137', '20.0.0', gp3dDownload, gp3dUrl],
  ['Stall', '139940', '1.1.0', stallDownload, stallUrl],
]) {
  test(`${title} submits the exact Modrinth link and keeps the file upload empty`, async t => {
    const fixture = await setup(t);
    if (!fixture) return;
    const { page } = fixture;
    const base = 'https://www.spigotmc.org/resources/' + resourceId;
    let body;
    await page.route(base + '/add-version', route => route.fulfill({
      contentType: 'text/html',
      body: `<form action="${base}/save-version" method="post">
        <input id="ctrl_version_string" name="version">
        <input id="ctrl_title" name="title">
        <input id="ctrl_resource_file_type_url" type="radio" name="resource_file_type" value="url">
        <input id="ctrl_resource_file_type_file" type="radio" name="resource_file_type" value="file" checked>
        <input name="download_url" value="https://example.com/old.jar">
        <input name="upload" type="file">
        <button type="submit">Save</button>
      </form>`,
    }));
    await page.route(base + '/save-version', async route => {
      body = route.request().postDataJSON();
      await redirect(route, base + '/');
    });
    await page.route(base + '/', route => route.fulfill({ body: 'Published' }));
    assert.equal(await submitToSpigotmc(page, resourceId, version, title, '', download, false), true);
    assert.deepEqual(body, { version, title, resource_file_type: 'url', download_url: url, upload: '' });
  });
}

test('GP3D refuses an update-only page that would leave the old download in place', async t => {
  const fixture = await setup(t);
  if (!fixture) return;
  const { page } = fixture;
  const base = 'https://www.spigotmc.org/resources/127137';
  await page.route(base + '/add-version', route => redirect(route, base + '/add-update'));
  await page.route(base + '/add-update', route => route.fulfill({ body: 'Update only' }));
  await assert.rejects(submitToSpigotmc(page, '127137', '20.0.0', 'GP3D', '', gp3dDownload, false), /cannot change the download URL/);
});

test('SpigotMC version upload submits bytes as Allium.jar', async t => {
  const setupResult = await setup(t);
  if (!setupResult) return;
  const { page, jarPath } = setupResult;
  let body;
  await page.route(resource + '/add-version', route => route.fulfill({
    contentType: 'text/html',
    body: `<form action="${resource}/save-version" method="post" enctype="multipart/form-data">
      <input id="ctrl_version_string" name="version">
      <input id="ctrl_title" name="title">
      <input id="ctrl_resource_file_type_url" type="radio" name="resource_file_type" value="url" checked>
      <input id="ctrl_resource_file_type_file" type="radio" name="resource_file_type" value="file">
      <div id="ctrl_resource_file_type_file_Disabler"><input type="file" name="upload"></div>
      <button type="submit">Save</button>
    </form>
    <script>
      document.forms[0].onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const file = new FormData(form).get('upload');
        sessionStorage.setItem('submittedBytes', await file.text());
        form.submit();
      };
    </script>`,
  }));
  await page.route(resource + '/save-version', async route => {
    body = route.request().postDataBuffer().toString();
    await redirect(route, resource + '/');
  });
  await page.route(resource + '/', route => route.fulfill({ body: 'Published' }));
  assert.equal(await submitToSpigotmc(page, '126462', '1.0.0', 'Allium', '', { jarPath }, false), true);
  assert.match(body, /name="resource_file_type"\r\n\r\nfile\r\n/);
  assert.match(body, /name="upload"; filename="Allium\.jar"/);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('submittedBytes')), jarContents);
});

test('the attachment overlay validates the server limit before sending any file', async t => {
  const setupResult = await setup(t);
  if (!setupResult) return;
  const { page, jarPath } = setupResult;
  await page.setContent(`
    <input id="ctrl_resource_file_type_file" type="radio">
    <div id="ctrl_resource_file_type_file_Disabler">
      <span data-maxfilesize="1"></span>
      <button data-href="/attachments/upload" onclick="this.dataset.clicked='true'">Upload a File</button>
    </div>`);
  await assert.rejects(attachResourceFile(page, jarPath, true), /exceeding SpigotMC's 1-byte upload limit/);
  assert.equal(await page.locator('button').getAttribute('data-clicked'), null);
});

test('the attachment overlay waits for the server to acknowledge the uploaded file', async t => {
  const setupResult = await setup(t);
  if (!setupResult) return;
  const { page, jarPath } = setupResult;
  await page.setContent(`
    <input id="ctrl_resource_file_type_file" type="radio">
    <div id="ctrl_resource_file_type_file_Disabler">
      <button data-href="/attachments/upload" onclick="document.querySelector('.xenOverlay').hidden=false">Upload a File</button>
    </div>
    <div class="xenOverlay" hidden>
      <form action="/attachments/do-upload">
        <input type="file" name="upload">
        <button type="submit">Upload</button>
      </form>
      <button class="close" onclick="this.parentElement.hidden=true">Done</button>
    </div>
    <div id="attached"></div>
    <script>
      document.forms[0].onsubmit = async event => {
        event.preventDefault();
        const file = new FormData(event.currentTarget).get('upload');
        document.querySelector('#attached').dataset.contents = await file.text();
        document.querySelector('#attached').textContent = file.name;
      };
    </script>`);
  await attachResourceFile(page, jarPath, false);
  assert.equal(await page.locator('#attached').getAttribute('data-contents'), jarContents);
  assert.equal(await page.locator('.xenOverlay').isVisible(), false);
});

test('a jar release rejects the update-only page', async t => {
  const setupResult = await setup(t);
  if (!setupResult) return;
  const { page, jarPath } = setupResult;
  await page.route(resource + '/add-version', route => redirect(route, resource + '/add-update'));
  await page.route(resource + '/add-update', route => route.fulfill({ body: 'Update only' }));
  await assert.rejects(submitToSpigotmc(page, '126462', '1.0.0', 'Allium', '', { jarPath }, false), /cannot publish a jar/);
  assert.equal(page.url(), resource + '/add-update');
});
