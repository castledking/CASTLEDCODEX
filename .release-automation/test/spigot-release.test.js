import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

import { attachResourceFile, submitToSpigotmc } from '../src/spigot-release.js';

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

async function setup(t) {
  let browser;
  try {
    browser = await chromium.launch();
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
    await route.fulfill({ status: 303, headers: { location: resource + '/' } });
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
  await page.route(resource + '/add-version', route => route.fulfill({
    status: 302,
    headers: { location: resource + '/add-update' },
  }));
  await page.route(resource + '/add-update', route => route.fulfill({ body: 'Update only' }));
  await assert.rejects(submitToSpigotmc(page, '126462', '1.0.0', 'Allium', '', { jarPath }, false), /cannot publish a jar/);
  assert.equal(page.url(), resource + '/add-update');
});
