# SpigotMC Verification + License Discord Bot

Discord bot for SpigotMC verification and license management. **Only one license command: `/licenses`** (no `/license-code`).  
`/licenses` reflects the VPS **authorized_licenses** file: shows your license (masked key, IPs, slots) and lets you reset IPs if you own it; shows empty if you have none yet.

## Commands

| Command | Description |
|--------|-------------|
| `/verify [resource_id] [profile_link]` | Verify Spigot purchase; on success you get a license key (stored in `data/authorized_licenses.json`). |
| `/licenses` | View your license from the VPS file (masked key, IPs, max); reset IPs button. Empty if you have no license yet. |
| `/add-verified`, `/remove-verified`, `/list-verified` | Admin: manage verified list (Spigot buyers / Discord usernames). |

Sync script: `npm run sync` (Node.js + Puppeteer) scrapes Spigot buyers and profiles to fill the verified list so users can `/verify` with no link.

## License data (VPS)

- **File:** `data/authorized_licenses.json` — same data the plugin registers against and `/licenses` shows.
- Licenses are created when a user first succeeds at `/verify`. Plugin registers server IP via the HTTP API (same store).
- No `/license-code` command; users get their key from `/verify` and put it in the plugin config.

## Setup (local or VPS)

1. `.env`: `BOT_TOKEN`, `CLIENT_ID`; optional `DEFAULT_RESOURCE_ID`, `VERIFIED_ROLE_ID`, `ADMIN_ROLE_ID`, `LICENSE_API_PORT`, `LICENSE_API_SECRET`.
2. `npm install` then `npm start` (registers slash commands and starts the license API server).

**Ubuntu minimal VPS:** See **[SETUP-VPS.md](SETUP-VPS.md)** for Node.js install, `data/authorized_licenses.json`, systemd, and firewall.

## MC License vs scraping

- **Current design:** We own the license store (`authorized_licenses.json`). Verification uses a **sync script (Node.js + Puppeteer)** to scrape SpigotMC buyers and profiles — no Python. The script fills `verified.json` so users can `/verify` by Discord username; on success we create a license in `authorized_licenses.json`.
- **Using MC License for the bot:** MC License is a separate licensing service (they have a Discord bot and API). To “use MCLicense instead of scraping” you’d:
  - Use their API or Discord bot to know who has a valid license (keys would come from MC License, e.g. from Spigot + MC License plugin).
  - You could then rely on them for *license* data and optionally drop our license store for Spigot builds that use MC License — but you’d still need a way to map Discord users to licenses (e.g. they link Discord in MC License, or we keep a small bridge).
- **Recommendation:** Keep the current setup if you want a single source of truth on your VPS and one place for both “verified buyer” (sync script) and “license + IPs” (authorized_licenses). If you prefer MC License as the source of truth for keys, integrate their API in the bot and optionally keep the sync script only for “verified” roles, not for issuing our own license keys.
