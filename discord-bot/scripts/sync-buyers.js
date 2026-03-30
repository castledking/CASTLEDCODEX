/**
 * Sync SpigotMC buyers into the verified list. Logs in as the resource author,
 * scrapes the buyers page for each resource, then (optionally) visits each
 * buyer's public profile to find their Discord username. After sync, users
 * who have Discord in their Spigot profile can run /verify with no link.
 *
 * Usage: npm run sync
 * First run: use headed browser (set HEADLESS=false) to complete login + 2FA; cookies are saved.
 */

import 'dotenv/config';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { mergeSynced } from '../src/verification.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const COOKIES_PATH = join(DATA_DIR, 'spigot-cookies.json');
const BASE = 'https://www.spigotmc.org';
const HEADLESS = process.env.HEADLESS !== 'false';

const login = process.env.SPIGOT_LOGIN?.trim();
const password = process.env.SPIGOT_PASSWORD?.trim();
const resourceIds = (process.env.RESOURCE_IDS || process.env.DEFAULT_RESOURCE_ID || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadCookies() {
  try {
    const raw = await readFile(COOKIES_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveCookies(page) {
  await mkdir(DATA_DIR, { recursive: true });
  const cookies = await page.cookies();
  await writeFile(COOKIES_PATH, JSON.stringify(cookies, null, 2), 'utf8');
}

async function isLoggedIn(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(2000);
  const hasUser = await page.evaluate(() => {
    return !!document.querySelector('#userBar') || !!document.querySelector('a[href*="/logout"]');
  });
  return hasUser;
}

async function loginAndSave(page) {
  if (!login || !password) {
    throw new Error('Set SPIGOT_LOGIN and SPIGOT_PASSWORD in .env');
  }
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.type('input[name="login"]', login, { delay: 50 });
  await page.type('input[name="password"]', password, { delay: 50 });
  await page.click('button[type="submit"]');
  await delay(3000);
  const url = page.url();
  if (url.includes('two-step') || url.includes('two_step')) {
    console.log('2FA required. Complete it in the browser; waiting 60s…');
    await delay(60000);
  }
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await delay(2000);
  const loggedIn = await page.evaluate(() => !!document.querySelector('#userBar'));
  if (!loggedIn) throw new Error('Login failed or 2FA not completed. Run again with HEADLESS=false.');
  await saveCookies(page);
  console.log('Logged in and saved cookies.');
}

async function getBuyersForResource(page, resourceId) {
  const buyers = [];
  let pageNum = 1;
  let hasNext = true;

  while (hasNext) {
    const url = `${BASE}/resources/${resourceId}/buyers?page=${pageNum}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await delay(1500);

    const rows = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('.memberListItem, .block-row'));
      return items.map((row) => {
        const link = row.querySelector('a[href*="/members/"]');
        if (!link) return null;
        const href = link.getAttribute('href') || '';
        const match = href.match(/\/members\/([^/]+)/);
        return match ? match[1] : null;
      }).filter(Boolean);
    });

    for (const slug of rows) buyers.push({ resourceId, memberSlug: slug });
    const nextLink = await page.$('a[href*="buyers?page="]:not(.currentPage)');
    hasNext = !!nextLink && rows.length > 0;
    if (hasNext) pageNum++;
    await delay(800);
  }

  return buyers;
}

function extractSpigotIdFromSlug(slug) {
  if (!slug) return null;
  const lastDot = slug.lastIndexOf('.');
  const idPart = lastDot >= 0 ? slug.slice(lastDot + 1) : slug;
  const num = idPart.replace(/\D/g, '');
  return num.length > 0 ? num : null;
}

async function getDiscordFromProfile(page, memberSlug) {
  const url = `${BASE}/members/${memberSlug}/`;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await delay(1000);
    const discord = await page.evaluate(() => {
      const body = document.body?.innerText || '';
      const lower = body.toLowerCase();
      if (!lower.includes('discord')) return null;
      const patterns = [
        /discord[:\s\-]*[@]?([a-zA-Z0-9_.]+)/i,
        /discord\.com\/users\/(\d+)/,
        /(?:username|user|discord)\s*[:\-]\s*([a-zA-Z0-9_.]{2,32})/i,
      ];
      for (const re of patterns) {
        const m = body.match(re);
        if (m && m[1]) return m[1].trim();
      }
      return null;
    });
    return discord;
  } catch {
    return null;
  }
}

async function main() {
  if (resourceIds.length === 0) {
    console.error('Set RESOURCE_IDS (or DEFAULT_RESOURCE_ID) in .env, e.g. RESOURCE_IDS=12345,67890');
    process.exit(1);
  }

  const browser = await puppeteer.launch({
    headless: HEADLESS,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  const page = await browser.newPage();
  await page.setUserAgent(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  );
  await page.setViewport({ width: 1280, height: 800 });

  try {
    const cookies = await loadCookies();
    if (cookies?.length) {
      await page.setCookie(...cookies);
    }
    let loggedIn = await isLoggedIn(page);
    if (!loggedIn) {
      await loginAndSave(page);
      loggedIn = true;
    }
    if (!loggedIn) {
      console.error('Could not log in. Set SPIGOT_LOGIN, SPIGOT_PASSWORD and run with HEADLESS=false to complete 2FA.');
      process.exit(1);
    }

    const allBuyers = [];
    for (const rid of resourceIds) {
      console.log(`Fetching buyers for resource ${rid}…`);
      const buyers = await getBuyersForResource(page, rid);
      console.log(`  Found ${buyers.length} buyers.`);
      allBuyers.push(...buyers);
      await delay(1000);
    }

    const uniqueSlugs = [...new Set(allBuyers.map((b) => b.memberSlug))];
    const slugToDiscord = {};
    const fetchDiscord = process.env.SYNC_FETCH_DISCORD !== 'false';
    if (fetchDiscord) {
      console.log(`Checking ${uniqueSlugs.length} profiles for Discord usernames…`);
      for (let i = 0; i < uniqueSlugs.length; i++) {
        const slug = uniqueSlugs[i];
        const discord = await getDiscordFromProfile(page, slug);
        if (discord) slugToDiscord[slug] = discord;
        if ((i + 1) % 10 === 0) console.log(`  ${i + 1}/${uniqueSlugs.length}`);
        await delay(1200);
      }
    }

    const entries = allBuyers.map(({ resourceId, memberSlug }) => ({
      resourceId: String(resourceId),
      spigotId: extractSpigotIdFromSlug(memberSlug),
      discordUsername: slugToDiscord[memberSlug] || undefined,
    })).filter((e) => e.spigotId);

    await mergeSynced(entries);
    console.log(`Synced ${entries.length} entries. Users with Discord in profile can now /verify with no link.`);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
