import { chromium } from 'playwright';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { markdownToBbcode } from './converter.js';
import { releaseToModrinth } from './modrinth.js';

const BASE_URL = 'https://www.spigotmc.org';
const SCREENSHOTS_DIR = '/tmp/spigot-screenshots';
const RELEASE_NOTES_DIR = '/tmp/release-notes';

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

function die(...args) {
  console.error(`[${new Date().toISOString()}] FATAL:`, ...args);
  process.exit(1);
}

function env(key, fallback = undefined) {
  const val = process.env[key];
  if (val === undefined || val === '') {
    if (fallback !== undefined) return fallback;
    die(`Missing required env var: ${key}`);
  }
  return val;
}

function parseResourceIds(raw) {
  const map = {};
  for (const pair of raw.split(',')) {
    const [repo, id] = pair.trim().split(':');
    if (repo && id) map[repo.trim()] = id.trim();
  }
  return map;
}

function loadRepoConfig(repoName) {
  const configPath = new URL('spigot-resource-ids.json', import.meta.url);
  const config = JSON.parse(readFileSync(configPath, 'utf-8'));
  return config[repoName] || null;
}

async function screenshot(page, name) {
  if (!existsSync(SCREENSHOTS_DIR)) mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SCREENSHOTS_DIR}/${name}.png`, fullPage: true });
  log(`Screenshot saved: ${SCREENSHOTS_DIR}/${name}.png`);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function normalizeCookie(cookie) {
  const normalized = { ...cookie };
  const validSameSites = ['Strict', 'Lax', 'None'];
  if (
    !normalized.sameSite ||
    typeof normalized.sameSite !== 'string' ||
    !validSameSites.includes(normalized.sameSite)
  ) {
    delete normalized.sameSite;
  }
  if (normalized.expires === null) {
    delete normalized.expires;
  }
  return normalized;
}

async function loadCookies(page, cookiesB64) {
  try {
    const raw = JSON.parse(Buffer.from(cookiesB64, 'base64').toString());
    const cookies = raw.map(normalizeCookie);
    for (const cookie of cookies) {
      try {
        await page.context().addCookies([cookie]);
      } catch (err) {
        log('Bad cookie:', JSON.stringify(cookie, null, 2));
        throw err;
      }
    }
    log(`Loaded ${cookies.length} cookies`);
    return true;
  } catch (e) {
    log('Failed to load cookies:', e.message);
    return false;
  }
}

async function verifyAuth(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  log('Page title after cookie load:', await page.title());
  log('Page URL:', page.url());
  const logoutCount = await page.locator('a[href*="logout"]').count();
  log('Logout links found:', logoutCount);
  return logoutCount > 0;
}

async function login(page, username, password) {
  log('Logging in...');
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });

  const loginTab = page.locator('a:has-text("Log in"), .loginTab, a[href*="/login"]').first();
  if (await loginTab.isVisible().catch(() => false)) {
    await loginTab.click();
    await sleep(500);
  }

  const radio = page.locator('#ctrl_registered');
  if (await radio.isVisible().catch(() => false)) {
    await radio.check();
    await sleep(500);
  }

  const loginForm = page.locator('form[action*="login"]').first();
  await loginForm.locator('input[name="login"]').fill(username);
  await loginForm.locator('input[name="password"]').fill(password);

  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 20000 }),
    loginForm.locator('input[type="submit"]').click(),
  ]);

  log('Login successful, redirected to:', page.url());
  return true;
}

async function dumpLoginDebug(page) {
  const html = await page.content();
  require('fs').writeFileSync('/tmp/spigot-screenshots/login-failed.html', html);

  const bodyText = await page.locator('body').innerText().catch(() => '(no body)');
  log('Page title:', await page.title());
  log('Page URL:', page.url());
  log('Body preview (first 3000 chars):', bodyText.slice(0, 3000));

  const botKeywords = ['captcha', 'robot', 'cloudflare', 'verification', 'security check', 'challenge'];
  const lower = bodyText.toLowerCase();
  for (const kw of botKeywords) {
    if (lower.includes(kw)) {
      log(`WARN: Bot protection keyword "${kw}" found on page`);
    }
  }
}

function parseReleaseNotes(filePath) {
  if (!existsSync(filePath)) return { title: '', body: '' };

  const content = readFileSync(filePath, 'utf-8').replace(/\r\n/g, '\n');
  const lines = content.split('\n');

  const title = lines[0] || '';
  const body = lines.slice(1).join('\n').trim();

  log(`Parsed release notes: title="${title.substring(0, 60)}..." (${body.length} chars body)`);
  return { title, body };
}

function fillFieldByJS(page, selector, value) {
  return page.evaluate(({ selector, value }) => {
    const el = document.querySelector(selector);
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el.isContentEditable) {
      el.textContent = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    return false;
  }, { selector, value });
}

async function submitToSpigotmc(page, resourceId, version, title, bbcodeBody, downloadUrl, dryRun) {
  log('--- SpigotMC submission ---');
  await page.goto(`${BASE_URL}/resources/${resourceId}/add-update`, {
    waitUntil: 'networkidle',
    timeout: 30000,
  });

  if (page.url().includes('/login')) {
    log('Session expired, logging in...');
    return false;
  }

  log(`Page loaded: ${await page.title()}`);
  await sleep(2000);

  // Dump available form fields for debugging
  const fieldInfo = await page.evaluate(() =>
    [...document.querySelectorAll('input, textarea, select')].map(e => ({
      tag: e.tagName,
      name: e.name,
      type: e.type || '',
      id: e.id,
      placeholder: e.placeholder || '',
      visible: e.offsetParent !== null,
    }))
  );
  log('Form fields:');
  for (const f of fieldInfo) {
    log(`  ${f.tag}[name="${f.name}"] id="${f.id}" type="${f.type}" placeholder="${f.placeholder}" visible=${f.visible}`);
  }
  // Also dump any sections/tabs on the page
  const sections = await page.evaluate(() =>
    [...document.querySelectorAll('.tabPanes > div, .formTab, .block-container > .block, section')]
      .map(s => s.id || s.className?.slice(0, 60) || '(unknown)')
  );
  log('Sections/tabs:', sections.join(' | '));

  // Try clicking tabs/sections that might reveal more fields
  for (const tabSel of ['.formTab', '.tabPanes a', '.block-tabHeader a', 'a[data-tab*="download"]', 'a[data-tab*="version"]', 'a:has-text("Download")', 'a:has-text("Version")', 'a:has-text("Description")']) {
    const tabs = page.locator(tabSel);
    const count = await tabs.count();
    for (let i = 0; i < count; i++) {
      const tab = tabs.nth(i);
      if (await tab.isVisible().catch(() => false)) {
        await tab.click();
        log(`Clicked tab: ${tabSel} [${i}]`);
        await sleep(500);
      }
    }
  }

  // Fill all fields via JS dispatch (works on hidden elements too)
  const cleanTitle = title.replace(/^#\s*/, '');

  let filled = 0;

  // Version — try multiple possible names
  for (const sel of ['input[name="version_string"]', 'input[name*="version"]', 'input[name="resource_version"]']) {
    if (await fillFieldByJS(page, sel, version)) {
      log(`Filled version via ${sel}`);
      filled++;
      break;
    }
  }

  if (title && await fillFieldByJS(page, 'input[name="title"]', cleanTitle)) {
    log('Filled title via JS');
    filled++;
  }

  // Message — try textarea and Froala
  if (bbcodeBody) {
    if (await fillFieldByJS(page, 'textarea[name="message"]', bbcodeBody)) {
      log('Filled message via textarea');
      filled++;
    }
    const frElem = page.locator('div.fr-element');
    if (await frElem.isVisible().catch(() => false)) {
      await frElem.fill(bbcodeBody);
      log('Filled Froala editor');
      filled++;
    }
  }

  // External URL — try multiple possible names
  for (const sel of ['input[name="external_url"]', 'input[name*="download_url"]', 'input[name*="download"]', 'input[type="url"]']) {
    if (await fillFieldByJS(page, sel, downloadUrl)) {
      log(`Filled URL via ${sel}`);
      filled++;
      break;
    }
  }

  // Select external download radio if present
  for (const radioSel of ['input[type="radio"][value*="external"]', 'input[type="radio"][name*="download"]', 'label:has-text("External") input[type="radio"]']) {
    const radio = page.locator(radioSel).first();
    if (await radio.isVisible().catch(() => false) && !await radio.isChecked().catch(() => false)) {
      await radio.check();
      log(`Selected external radio: ${radioSel}`);
      await sleep(500);
      break;
    }
  }

  log(`Filled ${filled} fields`);

  if (dryRun) {
    log('DRY RUN - skipping SpigotMC submission');
    await screenshot(page, 'spigot-dry-run');
    return true;
  }

  const submitBtn = page.locator(
    'input[type="submit"][value="Save"], input[type="submit"][value="Submit"], ' +
    'input[type="submit"][value="Add Update"], button:has-text("Save"), ' +
    'button:has-text("Submit"), button:has-text("Add Update")'
  );

  if (!await submitBtn.first().isVisible().catch(() => false)) {
    await screenshot(page, 'no-submit-button');
    throw new Error('Could not find submit button');
  }

  await submitBtn.first().click();
  log('Form submitted');

  await sleep(3000);

  // XenForo may show a preview/confirmation — handle both Save and its variants
  for (let attempt = 0; attempt < 10; attempt++) {
    const url = page.url();
    if (!url.includes('/add-update')) {
      log(`Navigated away from /add-update to: ${url}`);
      break;
    }

    // Check for a disabled Save button we need to enable first
    const disabledSave = page.locator('input[type="submit"].disabled, input[type="submit"][disabled]').first();
    if (await disabledSave.isVisible().catch(() => false)) {
      // Try to find what's blocking it — look for a checkbox that needs to be checked
      const checkbox = page.locator('input[type="checkbox"]:not(:checked)').first();
      if (await checkbox.isVisible().catch(() => false)) {
        await checkbox.check();
        log('Checked a required checkbox to enable Save');
        await sleep(1000);
      }
      // Try clicking the parent form's submit again
      const formSubmit = page.locator('form input[type="submit"]:not([disabled])').first();
      if (await formSubmit.isVisible().catch(() => false)) {
        await formSubmit.click();
        log('Clicked non-disabled form submit');
        await sleep(2000);
        continue;
      }
    }

    // Check for any active Save/Confirm button
    const btn = page.locator(
      'input[type="submit"]:not([disabled]):not(.disabled)[value="Save"], ' +
      'input[type="submit"]:not([disabled]):not(.disabled)[value="Confirm"], ' +
      'button:not([disabled]):not(.disabled):has-text("Save"), ' +
      'button:not([disabled]):not(.disabled):has-text("Confirm"), ' +
      'a:not([disabled]):not(.disabled):has-text("Confirm"), ' +
      'a:not([disabled]):not(.disabled):has-text("Save")'
    ).first();

    if (await btn.isVisible().catch(() => false)) {
      await btn.click();
      log(`Clicked button on attempt ${attempt + 1}`);
      await sleep(2000);
    } else {
      log(`No clickable button found on attempt ${attempt + 1}`);
      break;
    }
  }

  if (page.url().includes('/add-update')) {
    const errText = await page.locator(
      '.errorOverlay, .errorMessage, .blockMessage--error, .notice--error, .formError, .block--form-validation-error'
    ).first().textContent().catch(() => '(none)');
    await screenshot(page, 'spigot-stuck-on-add-update');
    const html = await page.content();
    require('fs').writeFileSync('/tmp/spigot-screenshots/spigot-stuck.html', html);
    throw new Error(`Submission still on /add-update after clicking submit. Validation errors: ${errText}`);
  }

  log(`SpigotMC submission successful: ${page.url()}`);
  return true;
}

async function release() {
  log('=== SpigotMC & Modrinth Release Automation ===');

  const username = env('SPIGOT_USERNAME');
  const password = env('SPIGOT_PASSWORD');
  const cookiesB64 = process.env.SPIGOT_COOKIES;
  const modrinthToken = process.env.MODRINTH_API_KEY;
  const repoName = env('REPO_NAME');
  const resourceIdsRaw = env('SPIGOT_RESOURCE_IDS', '');
  const dryRun = process.env.DRY_RUN === 'true';
  const version = env('VERSION');
  const releaseTag = process.env.RELEASE_TAG || version;
  const repoOwner = process.env.REPO_OWNER || 'castledking';
  const jarPath = process.env.JAR_PATH || '';

  const resourceIds = parseResourceIds(resourceIdsRaw);
  const resourceId = resourceIds[repoName];
  const repoConfig = loadRepoConfig(repoName);

  if (!resourceId && (!repoConfig || !repoConfig.spigot)) {
    die(`No SpigotMC resource ID found for "${repoName}"`);
  }

  const finalResourceId = resourceId || String(repoConfig.spigot);
  const modrinthSlug = repoConfig?.modrinth || null;
  const downloadUrl = modrinthSlug
    ? `https://modrinth.com/plugin/${modrinthSlug}#download`
    : `https://github.com/${repoOwner}/${repoName}/releases/download/${releaseTag}/${repoName}.jar`;

  log(`Releasing ${repoName} v${version}`);
  log(`SpigotMC resource: ${finalResourceId}`);
  log(`Download URL: ${downloadUrl}`);

  // Parse release notes
  let title = '';
  let rawBody = '';
  const notesPath = `${RELEASE_NOTES_DIR}/v${version}.md`;
  if (existsSync(notesPath)) {
    const notes = parseReleaseNotes(notesPath);
    title = notes.title;
    rawBody = notes.body;
  } else {
    log(`No release notes at ${notesPath}`);
  }

  const bbcodeBody = rawBody ? markdownToBbcode(rawBody) : '';

  // -- SpigotMC --
  if (process.env.SKIP_SPIGOT !== 'true') {
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      locale: 'en-US',
    });
    const page = await context.newPage();

    try {
      let loggedIn = false;
      if (cookiesB64) {
        loggedIn = await loadCookies(page, cookiesB64);
        if (loggedIn) loggedIn = await verifyAuth(page);
      }
      if (!loggedIn) await login(page, username, password);
      await submitToSpigotmc(page, finalResourceId, version, title, bbcodeBody, downloadUrl, dryRun);
    } catch (err) {
      await screenshot(page, 'error-spigot');
      await dumpLoginDebug(page).catch(() => {});
      log('SpigotMC error:', err.message);
      if (!dryRun) throw err;
    } finally {
      await browser.close();
    }
  }

  // -- Modrinth --
  if (modrinthToken && repoConfig?.modrinth && jarPath && existsSync(jarPath)) {
    log('--- Modrinth release ---');
    const projectId = repoConfig.modrinth_project_id || repoConfig.modrinth;

    if (dryRun) {
      log(`DRY RUN - would create Modrinth version ${version} for ${projectId}`);
    } else {
      try {
        const result = await releaseToModrinth({
          token: modrinthToken,
          projectId: projectId,
          version: version,
          changelogMd: rawBody || title || `Version ${version}`,
          gameVersions: repoConfig.game_versions || [],
          loaders: repoConfig.loaders || ['paper'],
          jarPath: jarPath,
          dependencies: repoConfig.dependencies || [],
          environment: repoConfig.environment,
          versionType: 'release',
          featured: false,
          status: 'listed',
        });
        log(`Modrinth release complete: ${result.id}`);
      } catch (err) {
        log('Modrinth error:', err.message);
        if (!dryRun) throw err;
      }
    }
  } else if (modrinthToken && repoConfig?.modrinth) {
    if (!jarPath) log('Skipping Modrinth: no JAR_PATH provided');
    else if (!existsSync(jarPath)) log(`Skipping Modrinth: JAR not found at ${jarPath}`);
    else log('Skipping Modrinth: no MODRINTH_API_KEY or modrinth slug configured');
  }

  log('=== Release automation complete ===');
}

release().catch(err => die(err.message));
