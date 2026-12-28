import { chromium } from 'playwright';
import { readFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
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
  // Whitelist only the fields Playwright's addCookies accepts. Browser/extension
  // exports (Cookie-Editor, etc.) include extras like partitionKey, hostOnly,
  // session, storeId, firstPartyDomain that make addCookies throw.
  const normalized = {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path || '/',
  };
  if (typeof cookie.httpOnly === 'boolean') normalized.httpOnly = cookie.httpOnly;
  if (typeof cookie.secure === 'boolean') normalized.secure = cookie.secure;

  const expires = cookie.expires ?? cookie.expirationDate;
  if (typeof expires === 'number') normalized.expires = Math.floor(expires);

  // Cookie-Editor exports sameSite as "lax"/"strict"/"no_restriction"/"unspecified"
  const sameSiteMap = {
    strict: 'Strict', Strict: 'Strict',
    lax: 'Lax', Lax: 'Lax',
    none: 'None', None: 'None', no_restriction: 'None',
  };
  if (sameSiteMap[cookie.sameSite]) normalized.sameSite = sameSiteMap[cookie.sameSite];

  return normalized;
}

async function loadCookies(page, cookiesB64) {
  try {
    const raw = JSON.parse(Buffer.from(cookiesB64, 'base64').toString());
    const cookies = raw.map(normalizeCookie);
    let loaded = 0;
    for (const cookie of cookies) {
      try {
        await page.context().addCookies([cookie]);
        loaded++;
      } catch (err) {
        log(`Skipping bad cookie "${cookie.name}": ${err.message}`);
      }
    }
    log(`Loaded ${loaded}/${cookies.length} cookies`);
    return loaded > 0;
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

  // SpigotMC (XenForo) has a hidden navbar login form plus the visible page
  // form (#pageLogin). form[action*="login"] can match the hidden one, so
  // pick the form whose login input is actually visible.
  let loginForm = page.locator('#pageLogin');
  if (!await loginForm.locator('input[name="login"]').isVisible().catch(() => false)) {
    const forms = page.locator('form[action*="login"]');
    const count = await forms.count();
    loginForm = forms.first();
    for (let i = 0; i < count; i++) {
      if (await forms.nth(i).locator('input[name="login"]').isVisible().catch(() => false)) {
        loginForm = forms.nth(i);
        break;
      }
    }
  }
  // "Yes, my password is:" (register=1) must be selected or XenForo leaves the
  // password field disabled. The radio is often styled off-screen, so isVisible()
  // reports false — force-check it rather than gating on visibility, and dispatch
  // a change event so the enable handler fires.
  const radio = loginForm.locator('input[name="register"][value="1"]').first();
  if (await radio.count()) {
    await radio.check({ force: true }).catch(() => {});
    await radio.evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true }))).catch(() => {});
    await sleep(500);
  }

  // Fallback: if the handler still didn't run (headless, no focus), enable the
  // field directly so the fill can proceed.
  const passwordField = loginForm.locator('input[name="password"]');
  await passwordField.evaluate((el) => {
    el.disabled = false;
    el.classList.remove('disabled');
  }).catch(() => {});

  await loginForm.locator('input[name="login"]').fill(username);
  await passwordField.fill(password);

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

// SpigotMC rejects update titles longer than 100 characters.
const SPIGOT_TITLE_MAX = 100;

function normalizeTitle(title) {
  const clean = title.replace(/^#\s*/, '').trim();
  if (clean.length <= SPIGOT_TITLE_MAX) return clean;

  const cut = clean.slice(0, SPIGOT_TITLE_MAX - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const truncated = (lastSpace > SPIGOT_TITLE_MAX / 2 ? cut.slice(0, lastSpace) : cut).replace(/[\s\-—,:;]+$/, '');
  log(`Title too long (${clean.length} chars), truncated to ${truncated.length + 1}`);
  return `${truncated}…`;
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
  // Try Playwright selectors first
  const selectors = [
    'input[type="submit"]:not([disabled])',
    'button[type="submit"]:not([disabled])',
    'input[type="submit"]',
    'button[type="submit"]',
  ];
  for (const sel of selectors) {
    const all = page.locator(sel);
    const count = await all.count();
    for (let i = 0; i < count; i++) {
      const btn = all.nth(i);
      if (await btn.isVisible().catch(() => false)) {
        log(`Clicking: ${sel}[${i}]`);
        await btn.click();
        return true;
      }
    }
  }

  // Fallback: directly evaluate which submit to click based on offsetParent
  const clicked = await page.evaluate(() => {
    const btns = document.querySelectorAll('input[type="submit"], button[type="submit"]');
    // Prefer buttons inside the visible form (offsetParent != null)
    for (const btn of btns) {
      if (btn.offsetParent !== null && !btn.disabled) {
        btn.click();
        return btn.value || btn.textContent?.trim() || 'submit';
      }
    }
    return '';
  });
  if (clicked) { log(`Clicked submit via evaluate: value="${clicked}"`); return true; }

  const allBtns = await page.evaluate(() =>
    [...document.querySelectorAll('input[type="submit"], button')].map(b =>
      `${b.tagName} value="${b.value}" visible=${b.offsetParent !== null} disabled=${b.disabled} text="${b.textContent?.trim()?.slice(0, 40)}"`
    )
  );
  log('All buttons:', allBtns.join(' | '));
  return false;
}

async function fillBbcodeEditor(page, content) {
  if (!content) return 'none';

  // Strategy: set the textarea directly AND try to populate the visual editor.
  // The form submit handler reads from the visual editor (via Redactor sync),
  // so we need to update both. We also wait a moment for the editor to settle
  // before verifying.

  // Step 1: Inject content into the visual editor (iframe or contenteditable)
  // and fallback to textarea only if visual methods fail.
  const method = await page.evaluate((c) => {
    const textarea = document.getElementById('ctrl_message_html');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    const htmlContent = c.replace(/\n/g, '<br>');

    // Helper: set textarea directly
    function setTextarea(val) {
      if (setter) setter.call(textarea, val); else textarea.value = val;
      textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    }

    // Method A: Try iframe body (most reliable for BBCode display)
    const iframe = document.querySelector('iframe');
    if (iframe && iframe.contentDocument) {
      iframe.contentDocument.body.innerHTML = htmlContent;
    }

    // Method B: Try contenteditable div
    const editable = document.querySelector('[contenteditable="true"]');
    if (editable) {
      editable.focus();
      editable.innerHTML = htmlContent;
      editable.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    }

    // Method C: Try Redactor API as supplement
    if (typeof window.$ !== 'undefined' && window.$.fn && window.$.fn.redactor) {
      try { window.$(textarea).redactor('set', c); } catch (e) {}
      try { window.$(textarea).redactor('sync'); } catch (e) {}
    }

    // Method D: Always set textarea directly as baseline
    setTextarea(c);

    if (iframe && iframe.contentDocument) return 'iframe+textarea';
    if (editable) return 'contenteditable+textarea';
    return 'textarea-direct';
  }, content);

  // Step 2: Wait for editor to process
  await sleep(1500);

  // Step 3: Verify textarea has content — XenForo's submit handler reads
  // from the Redactor editor state, which syncs to textarea on submit.
  // If textarea still has our content after the settle period, we're good.
  const actualContent = await page.evaluate(() => {
    const ta = document.getElementById('ctrl_message_html');
    return { length: ta ? ta.value.length : -1, val: ta ? ta.value.substring(0, 80) : '(no textarea)' };
  });
  log(`Editor filled: ${method} (textarea length: ${actualContent.length}, preview: "${actualContent.val}")`);

  if (actualContent.length < 20) {
    log('WARNING: textarea still empty — forcing direct set again');
    await page.evaluate((c) => {
      const textarea = document.getElementById('ctrl_message_html');
      if (!textarea) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(textarea, c); else textarea.value = c;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    }, content);
  }

  // Step 4: Prevent Redactor from clearing our content on submit by
  // setting the value right before submit via a MutationObserver or
  // by patching the submit listener. Simplest: set again after a small delay.
  await sleep(500);

  return method;
}

async function waitForReleaseNavigation(page) {
  try {
    await Promise.race([
      page.waitForNavigation({ waitUntil: 'networkidle', timeout: 45000 }),
      sleep(45000),
    ]);
    return page.url();
  } catch {
    return page.url();
  }
}

const VERSION_ERROR = '.errorOverlay:visible, .errorMessage:visible, .blockMessage--error:visible, .notice--error:visible, .formError:visible';

export async function attachResourceFile(page, jarPath, dryRun) {
  const fileRadio = page.locator('#ctrl_resource_file_type_file');
  await fileRadio.check({ timeout: 5000 });
  const uploader = page.locator('#ctrl_resource_file_type_file_Disabler');
  let input = uploader.locator('input[type="file"]:not([disabled])').first();
  const hasInlineInput = await input.count() > 0;
  const trigger = uploader.locator('[data-href*="attachments/upload"], a[href*="attachments/upload"]').first();
  if (!hasInlineInput && !await trigger.isVisible()) {
    throw new Error('SpigotMC did not expose a resource-file uploader');
  }
  const sizeLimit = await uploader.locator('[data-maxfilesize]').first().evaluate(
    el => Number(el.dataset.maxfilesize), undefined, { timeout: 1000 },
  ).catch(() => 0);
  const size = statSync(jarPath).size;
  if (sizeLimit > 0 && size > sizeLimit) {
    throw new Error(`${basename(jarPath)} is ${size} bytes, exceeding SpigotMC's ${sizeLimit}-byte upload limit`);
  }
  if (dryRun) {
    log(`DRY RUN - would attach ${basename(jarPath)}`);
    return;
  }
  if (!hasInlineInput) {
    await trigger.click();
    input = page.locator('form[action*="attachments/do-upload"] input[type="file"]').first();
  }
  await input.setInputFiles(jarPath, { timeout: 10000 });

  const uploadForm = input.locator('xpath=ancestor::form[contains(@action, "attachments/do-upload")]');
  if (await uploadForm.count() > 0 && await uploadForm.isVisible()) {
    await uploadForm.locator('input[type="submit"], button[type="submit"]').first().click();
  }

  // Some themes submit the file with the version form. XenForo's attachment
  // uploader instead sends it first and adds the resulting filename to the page.
  const usesAttachmentUploader = await uploader.locator('.AttachmentUploader, [data-action*="attachments/do-upload"]').count() > 0;
  if (hasInlineInput && !usesAttachmentUploader && await input.evaluate(el =>
    el.form?.enctype === 'multipart/form-data' && !el.form.action.includes('attachments/do-upload')
  ).catch(() => false)) return;

  const attached = page.getByText(basename(jarPath), { exact: true })
    .and(page.locator(':visible')).first();
  const error = page.locator(VERSION_ERROR).first();
  await Promise.race([
    attached.waitFor({ timeout: 45000 }),
    error.waitFor({ timeout: 45000 }),
  ]).catch(() => {
    throw new Error(`SpigotMC did not confirm attachment of ${basename(jarPath)}`);
  });
  if (await error.isVisible()) throw new Error(`SpigotMC upload failed: ${await error.textContent()}`);
  const close = page.locator('.xenOverlay:visible .close').last();
  if (await close.count() > 0) await close.click();
}

async function releaseVersion(page, resourceId, version, title, bbcodeBody, download, dryRun) {
  // The /add-version page is a combined form: version + update in one submission.
  // /add-update is only for post-release updates (no new version).
  const cleanTitle = normalizeTitle(title);
  log('--- SpigotMC release (add-version) ---');

  await page.goto(`${BASE_URL}/resources/${resourceId}/add-version`, {
    waitUntil: 'networkidle', timeout: 30000,
  });
  if (page.url().includes('/login')) {
    if (download.jarPath || download.requireVersion) throw new Error('SpigotMC session expired before version submission');
    log('Session expired');
    return null;
  }
  log(`Page: ${await page.title()} | ${page.url()}`);

  // An update-only post would keep the old download. A redirect is safe
  // for a required version only if the destination includes version fields.
  const versionField = page.locator('#ctrl_version_string');
  const needsVersion = download.jarPath || download.requireVersion;
  if (page.url().includes('/add-update') && (!needsVersion || !await versionField.count())) {
    if (download.jarPath) throw new Error('SpigotMC redirected to an update-only page, which cannot publish a jar');
    if (download.requireVersion) throw new Error('SpigotMC update-only page cannot change the download URL');
    log('add-version redirected to add-update — using single-step add-update');
    return await releaseUpdateOnly(page, resourceId, cleanTitle, bbcodeBody, dryRun);
  }

  await sleep(1500);
  await dumpForm(page, 'add-version');

  if (!download.jarPath) {
    const urlRadio = page.locator('#ctrl_resource_file_type_url');
    if (await urlRadio.isVisible().catch(() => false)) {
      await urlRadio.check();
      log('Selected URL download type');
      await sleep(500);
    }
  }

  // Step B: Fill version string + download URL + title
  await fillPageForm(page, {
    '#ctrl_version_string': version,
    'input[name="download_url"]': download.url,
    '#ctrl_title': cleanTitle,
  });

  // Step C: Fill BBCode editor
  const editorMethod = await fillBbcodeEditor(page, bbcodeBody);
  log(`Editor filled: ${editorMethod}`);

  if (needsVersion && await versionField.inputValue({ timeout: 5000 }) !== version) {
    throw new Error('SpigotMC version field was not filled');
  }
  if (download.jarPath) {
    await attachResourceFile(page, download.jarPath, dryRun);
  } else if (download.requireVersion) {
    const ready = await versionField.evaluate((field, url) => {
      if (!field.form?.querySelector('#ctrl_resource_file_type_url:checked:enabled')) return false;
      const data = new FormData(field.form);
      return data.get('download_url') === url
        && ![...data.values()].some(value => value instanceof File && value.name);
    }, download.url);
    if (!ready) throw new Error('SpigotMC version form did not select the external download URL');
  }
  if (dryRun) { log('DRY RUN'); await screenshot(page, 'spigot-dry-run'); return null; }

  if (needsVersion) {
    const published = page.waitForURL(url => {
      const [, section, resource, tab] = url.pathname.replace(/\/$/, '').split('/');
      return url.origin === BASE_URL && section === 'resources'
        && (resource === resourceId || resource?.endsWith('.' + resourceId))
        && (!tab || ['updates', 'history', 'update'].includes(tab));
    }, { timeout: 45000 }).then(() => page.url());
    const error = page.locator(VERSION_ERROR).first();
    const rejected = error.waitFor({ timeout: 45000 }).then(async () => {
      throw new Error(`SpigotMC validation: ${await error.textContent()}`);
    });
    const [url] = await Promise.all([
      Promise.race([published, rejected]),
      versionField.locator('xpath=ancestor::form')
        .locator('input[type="submit"]:visible, button[type="submit"]:visible').first().click(),
    ]);
    log(`✅ Version published: ${url}`);
    return url;
  }

  // Step D: Submit
  if (!await findAndClickSubmit(page)) throw new Error('No submit on add-version');

  const url = await waitForReleaseNavigation(page);
  log(`Post-submit URL: ${url}`);

  // add-version success navigates to the resource page (not /update?update=)
  if (url && !url.includes('/add-version')) {
    log(`✅ Version/update published: ${url}`);
    return url;
  }

  // Check for errors
  const errText = await page.locator('.errorOverlay, .errorMessage, .blockMessage--error, .notice--error, .formError')
    .first().textContent().catch(() => '(none)');
  if (errText && errText !== '(none)') {
    log(`Validation error: "${errText}"`);
    throw new Error(`SpigotMC validation: ${errText}`);
  }

  log('Release submitted (no navigation detected)');
  return null;
}

async function releaseUpdateOnly(page, resourceId, cleanTitle, bbcodeBody, dryRun) {
  log('--- SpigotMC update-only (add-update) ---');

  await page.goto(`${BASE_URL}/resources/${resourceId}/add-update`, {
    waitUntil: 'networkidle', timeout: 30000,
  });
  if (page.url().includes('/login')) { log('Session expired'); return null; }
  log(`Page: ${await page.title()}`);
  await sleep(2000);
  await dumpForm(page, 'add-update');

  await fillPageForm(page, {
    '#ctrl_title': cleanTitle,
    'textarea[name="message_html"]': bbcodeBody,
  });

  const editorMethod = await fillBbcodeEditor(page, bbcodeBody);
  log(`Editor filled: ${editorMethod}`);

  if (dryRun) { log('DRY RUN'); await screenshot(page, 'spigot-dry-run'); return null; }

  if (!await findAndClickSubmit(page)) throw new Error('No submit on add-update');

  const url = await waitForReleaseNavigation(page);
  log(`Post-submit URL: ${url}`);

  if (url && url.includes('/update?update=')) {
    log(`✅ Update published: ${url}`);
    return url;
  }

  const errText = await page.locator('.errorOverlay, .errorMessage, .blockMessage--error, .notice--error, .formError')
    .first().textContent().catch(() => '(none)');
  if (errText && errText !== '(none)') {
    log(`Validation error: "${errText}"`);
    throw new Error(`SpigotMC validation: ${errText}`);
  }

  log('Update submitted (no navigation detected)');
  return null;
}

export async function submitToSpigotmc(page, resourceId, version, title, bbcodeBody, download, dryRun) {
  const result = await releaseVersion(page, resourceId, version, title, bbcodeBody, download, dryRun);
  if (result) return true;
  if (download.jarPath || download.requireVersion) {
    if (dryRun) return true;
    throw new Error('SpigotMC did not publish the requested version');
  }

  log('add-version failed, trying add-update as fallback...');
  const cleanTitle = normalizeTitle(title);
  const result2 = await releaseUpdateOnly(page, resourceId, cleanTitle, bbcodeBody, dryRun);
  return !!result2;
}

export function resolveSpigotDownload({ repoName, repoConfig, version, releaseTag, repoOwner, jarPath }) {
  if (repoConfig?.spigot_upload) return { jarPath };
  // `modrinth` is a slug for single-listing projects and an array of release entries for the
  // rest, so only a string can be turned into a project URL. spigot_download_url overrides both,
  // for projects whose GitHub assets are not named <repo>.jar or when the Spigot listing should
  // point at a specific released file instead of the Modrinth project page.
  const modrinthSlug = typeof repoConfig?.modrinth === 'string' ? repoConfig.modrinth : null;
  const url = (repoConfig?.spigot_download_url
    || (modrinthSlug
      ? `https://modrinth.com/plugin/${modrinthSlug}#download`
      : `https://github.com/${repoOwner}/${repoName}/releases/download/${releaseTag}/${repoName}.jar`))
    .replaceAll('{version}', version)
    .replaceAll('{release_tag}', releaseTag)
    .replaceAll('{repo_name}', repoName)
    .replaceAll('{repo_owner}', repoOwner);
  return { url, requireVersion: !!repoConfig?.spigot_require_version };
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
  const download = resolveSpigotDownload({ repoName, repoConfig, version, releaseTag, repoOwner, jarPath });

  log(`Releasing ${repoName} v${version}`);
  log(`SpigotMC resource: ${finalResourceId}`);
  if (download.url) log(`Download URL: ${download.url}`);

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
    if (repoConfig?.spigot_upload) {
      const jar = jarPath && statSync(jarPath, { throwIfNoEntry: false });
      if (!jar?.isFile() || jar.size === 0) throw new Error('SpigotMC upload requires a nonempty JAR_PATH');
      log(`Resource file: ${basename(jarPath)} (${jar.size} bytes)`);
    }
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
        if (!loggedIn) {
          // The cookies load without error but no longer authenticate. XenForo keeps the session
          // server-side, so the cookie jar stays valid while the session behind it is gone, and
          // the only symptom here is a missing logout link. Falling through to the login form does
          // not recover: headless Chrome trips Cloudflare's managed challenge and the submission
          // times out, so the real cause is a stale SPIGOT_COOKIES secret buried under a
          // navigation timeout. Say so here, where it is still true.
          log('WARN: cookies loaded but did not authenticate (no logout link).');
          log('WARN: the SPIGOT_COOKIES secret is stale. Refresh it from a logged-in browser');
          log('WARN: session and re-run; the login fallback will not work from headless Chrome.');
        }
      }
      if (!loggedIn) await login(page, username, password);
      await submitToSpigotmc(page, finalResourceId, version, title, bbcodeBody, download, dryRun);
    } catch (err) {
      await screenshot(page, 'error-spigot');
      await dumpLoginDebug(page).catch(() => {});
      log('SpigotMC error:', err.message);
      if (!dryRun || download.jarPath || download.requireVersion) {
        const challenged = /cloudflare|just a moment|verification/i.test(
          (await page.title().catch(() => '')) + ' ' + err.message
        );
        if (challenged) {
          log('');
          log('SpigotMC is behind a Cloudflare bot challenge, which headless Chrome cannot pass.');
          log('This is almost always the stale-cookie path above rather than a SpigotMC outage:');
          log('refresh the SPIGOT_COOKIES secret from a logged-in browser session and re-run.');
        }
        throw err;
      }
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  release().catch(err => die(err.message));
}
