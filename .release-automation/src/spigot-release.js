import { chromium } from 'playwright';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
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
  writeFileSync('/tmp/spigot-screenshots/login-failed.html', html);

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

async function dumpForm(page, label) {
  log(`--- Form dump at: ${label} ---`);
  const info = await page.evaluate(() => {
    const form = document.querySelector('form[action*="resource"], form[action*="save"], form[action*="add-update"], form[action*="version"]');
    if (!form) return { error: 'no matching form', url: location.href };
    return {
      action: form.action,
      fields: [...form.querySelectorAll('input, textarea, select')].map(e => ({
        tag: e.tagName, name: e.name, id: e.id, type: e.type || '',
        className: e.className?.slice(0, 60) || '', visible: e.offsetParent !== null,
      })),
    };
  });
  log(JSON.stringify(info, null, 2));
}

async function fillPageForm(page, fields) {
  // fields is { selector: value, ... }
  const results = [];
  for (const [sel, val] of Object.entries(fields)) {
    if (!val) continue;
    try {
      if (await fillFieldByJS(page, sel, val)) {
        results.push(`${sel} ✅`);
      } else {
        results.push(`${sel} ❌ not found`);
      }
    } catch (e) {
      results.push(`${sel} ❌ ${e.message}`);
    }
  }
  log('Field fill:', results.join(' | '));
}

async function findAndClickSubmit(page) {
  const selectors = [
    'input[type="submit"][value="Save"]:not([disabled])',
    'input[type="submit"][value="Submit"]:not([disabled])',
    'input[type="submit"][value="Add Update"]:not([disabled])',
    'button:not([disabled]):has-text("Save")',
    'button:not([disabled]):has-text("Submit")',
    'button:not([disabled]):has-text("Add Update")',
    'input[type="submit"][value="Save"]',
    'input[type="submit"]',
    'button[type="submit"]',
  ];
  for (const sel of selectors) {
    const btn = page.locator(sel).first();
    if (await btn.isVisible().catch(() => false)) {
      log(`Clicking: ${sel}`);
      await btn.click();
      return true;
    }
  }
  const allBtns = await page.evaluate(() =>
    [...document.querySelectorAll('input[type="submit"], button')].map(b =>
      `${b.tagName} value="${b.value}" visible=${b.offsetParent !== null} disabled=${b.disabled} text="${b.textContent?.trim()?.slice(0, 40)}"`
    )
  );
  log('All buttons:', allBtns.join(' | '));
  return false;
}

async function submitToSpigotmc(page, resourceId, version, title, bbcodeBody, downloadUrl, dryRun) {
  log('--- SpigotMC submission ---');

  const cleanTitle = title.replace(/^#\s*/, '');

  // --- Step 1: Add version (version string + download URL) ---
  // Dump the resource page to find all management links
  await page.goto(`${BASE_URL}/resources/${resourceId}/`, {
    waitUntil: 'networkidle', timeout: 30000,
  });
  if (page.url().includes('/login')) { log('Session expired'); return false; }

  const allLinks = await page.evaluate(() =>
    [...document.querySelectorAll('a[href*="/resources/"]')]
      .filter(a => a.href && a.textContent.trim())
      .map(a => ({
        href: a.href.replace(location.origin, '').split('?')[0],
        text: a.textContent.trim().slice(0, 60),
      }))
  );
  const seen = new Set();
  const uniqueLinks = allLinks.filter(l => { const k = l.href; return seen.has(k) ? false : seen.add(k); });
  log('Resource links:', JSON.stringify(uniqueLinks, null, 2));

  // Try version management URLs
  const versionUrls = [
    `${BASE_URL}/resources/${resourceId}/add-version`,
    `${BASE_URL}/resources/${resourceId}/versions/add`,
    `${BASE_URL}/resources/${resourceId}/version/create`,
    `${BASE_URL}/resources/${resourceId}/edit`,
    `${BASE_URL}/resources/${resourceId}/manage`,
    `${BASE_URL}/resources/${resourceId}/versions`,
    `${BASE_URL}/resources/${resourceId}/changelog`,
  ];
  let versionPageFound = false;
  for (const vu of versionUrls) {
    const resp = await page.goto(vu, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => null);
    if (!resp) { log(`  ${vu} — failed`); continue; }
    if (resp.status() === 404) { log(`  ${vu} — 404`); continue; }
    if (page.url().includes('/login')) { log(`  ${vu} → login (session expired)`); return false; }
    if (page.url().includes('/add-update')) { log(`  ${vu} → redirected to add-update`); continue; }

    // Check if this page has version string fields
    const hasVersionFields = await page.locator(
      '#ctrl_version_string, input[name="version_string"], input[name="version"]'
    ).count();
    if (hasVersionFields > 0) {
      log(`  ✅ Found version page: ${vu}`);
      versionPageFound = true;
      await sleep(1500);
      await dumpForm(page, 'add-version');

      await fillPageForm(page, {
        '#ctrl_version_string': version,
        'input[name="version_string"]': version,
        'input[name="version"]': version,
        '#ctrl_external_url': downloadUrl,
        'input[name="external_url"]': downloadUrl,
      });

      for (const radioSel of ['input[type="radio"][value*="external"]', '#ctrl_download_url_type-external']) {
        const radio = page.locator(radioSel).first();
        if (await radio.isVisible().catch(() => false) && !await radio.isChecked().catch(() => false)) {
          await radio.check();
          log(`Selected external: ${radioSel}`);
          await sleep(500);
          break;
        }
      }

      if (!dryRun && await findAndClickSubmit(page)) {
        log('Version submitted');
        await sleep(5000);
        log('After version submit URL:', page.url());
      }
      break;
    } else {
      log(`  ${vu} — page loaded, no version fields found`);
    }
  }
  if (!versionPageFound) {
    log('No version management page found — version may need to be set via SpigotMC web UI');
  }

  // --- Step 2: Add update description (title + message) ---
  await page.goto(`${BASE_URL}/resources/${resourceId}/add-update`, {
    waitUntil: 'networkidle', timeout: 30000,
  });
  if (page.url().includes('/login')) { log('Session expired'); return false; }
  log(`Update page loaded: ${await page.title()}`);
  await sleep(2000);

  await dumpForm(page, 'add-update');

  await fillPageForm(page, {
    '#ctrl_title': cleanTitle,
    'textarea[name="message_html"]': bbcodeBody,
  });

  // Fill WYSIWYG editor
  await sleep(1000);
  if (bbcodeBody) {
    const method = await page.evaluate((content) => {
      const textarea = document.getElementById('ctrl_message_html');
      const editable = document.querySelector('[contenteditable="true"]');

      // Try Redactor API first (XenForo 2.x)
      if (typeof window.$ !== 'undefined' && window.$.fn && window.$.fn.redactor) {
        window.$(textarea).redactor('set', content);
        return 'redactor-api';
      }

      // Try XF.Editor (Froala-based, older XF)
      if (typeof XF !== 'undefined' && XF.Editor) {
        const editor = XF.Editor.getInstance(textarea);
        if (editor) { editor.setHtml(content); return 'XF.Editor'; }
      }

      // Try contenteditable div — newlines must be <br> in HTML
      if (editable) {
        editable.focus();
        editable.innerHTML = content.replace(/\n/g, '<br>');
        editable.dispatchEvent(new Event('input', { bubbles: true }));
        return 'contenteditable';
      }

      // Try iframe body — same: newlines → <br>
      const iframe = document.querySelector('iframe');
      if (iframe && iframe.contentDocument) {
        iframe.contentDocument.body.innerHTML = content.replace(/\n/g, '<br>');
        return 'iframe';
      }

      // Fallback: set textarea value directly
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(textarea, content); else textarea.value = content;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      return 'textarea-direct';
    }, bbcodeBody);
    log(`Editor filled: ${method}`);
  }

  if (dryRun) { log('DRY RUN'); await screenshot(page, 'spigot-dry-run'); return true; }

  if (!await findAndClickSubmit(page)) throw new Error('No submit on add-update');

  // Wait for navigation after submission — use waitForNavigation for robustness
  let submittedUrl = null;
  try {
    await Promise.race([
      page.waitForNavigation({ waitUntil: 'networkidle', timeout: 30000 }),
      sleep(30000),
    ]);
    submittedUrl = page.url();
    log(`Navigated to: ${submittedUrl}`);
  } catch {
    submittedUrl = page.url();
    log(`URL after submit: ${submittedUrl}`);
  }

  if (submittedUrl && submittedUrl.includes('/update?update=')) {
    log(`Submission successful: ${submittedUrl}`);
    return true;
  }

  // Still on add-update — look for validation errors
  const errText = await page.locator('.errorOverlay, .errorMessage, .blockMessage--error, .notice--error, .formError')
    .first().textContent().catch(() => '(none)');
  log(`Still on add-update. Error: "${errText}"`);
  if (errText && errText !== '(none)') throw new Error(`SpigotMC validation: ${errText}`);

  log('Submission complete (no navigation detected)');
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
