# Ubuntu minimal VPS setup: Discord bot + authorized_licenses

Run the Discord bot and license API on an Ubuntu (minimal) VPS. The bot writes license data to `data/authorized_licenses.json`; the same file is used by the HTTP API that the Minecraft plugin calls.

## 1. Prerequisites on the VPS

SSH into your Ubuntu server, then:

```bash
# Update and install Node.js 20 LTS (recommended)
sudo apt update && sudo apt install -y curl
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Verify
node -v   # v20.x
npm -v
```

## 2. Deploy the bot

**Option A: Git**

```bash
sudo mkdir -p /opt/discord-bot
sudo chown "$USER:$USER" /opt/discord-bot
cd /opt/discord-bot
git clone <your-repo-url> .
# or copy files via scp/rsync from your machine
```

**Option B: Copy from your machine (no git on VPS)**

On your **local** machine (from the project folder):

```bash
rsync -avz --exclude node_modules --exclude data/spigot-cookies.json . user@YOUR_VPS_IP:/opt/discord-bot/
```

Or use `scp` to copy the whole folder (excluding `node_modules`).

## 3. Install dependencies and data directory

On the VPS (from `/opt/discord-bot`):

```bash
cd /opt/discord-bot
chmod +x scripts/setup-vps.sh
./scripts/setup-vps.sh
```

That script runs `npm install`, creates `data/`, and ensures `data/authorized_licenses.json` exists as `{}`. Or do it manually:

```bash
cd /opt/discord-bot
npm install
mkdir -p data && echo '{}' > data/authorized_licenses.json
```

## 4. Environment variables

```bash
cp .env.example .env
nano .env
```

Set at least:

| Variable | Required | Example |
|----------|----------|--------|
| `BOT_TOKEN` | Yes | From Discord Developer Portal → Bot → Token |
| `CLIENT_ID` | Yes | Application ID (same as Client ID) |
| `LICENSE_API_SECRET` | Recommended | Random string; set the same in the plugin’s env or system property so the plugin can call the API |

Optional:

- `DEFAULT_RESOURCE_ID` — default Spigot resource for `/verify`
- `VERIFIED_ROLE_ID` — role to assign on successful verify
- `ADMIN_ROLE_ID` — role for add/remove/list-verified (else server admin)
- `LICENSE_API_PORT` — default `3040` (HTTP API for the plugin)

Secure the file:

```bash
chmod 600 .env
```

## 5. Open the license API port (for the plugin)

If the plugin runs on another server, allow the API port (default 3040):

```bash
sudo ufw allow 3040/tcp
sudo ufw enable
# or: sudo ufw status
```

If the plugin runs on the **same** VPS, you can bind the API to `127.0.0.1` only (see below) and skip opening the port.

## 6. Run with systemd (recommended)

Use the included unit file (adjust `User=` if your VPS user is not `ubuntu`):

```bash
sudo cp /opt/discord-bot/scripts/discord-license-bot.service /etc/systemd/system/
# If your user is not 'ubuntu':
# sudo sed -i 's/User=ubuntu/User=YOUR_USER/' /etc/systemd/system/discord-license-bot.service
```

Or create the file by hand: `sudo nano /etc/systemd/system/discord-license-bot.service` and paste the contents from `scripts/discord-license-bot.service`.

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable discord-license-bot
sudo systemctl start discord-license-bot
sudo systemctl status discord-license-bot
```

Logs:

```bash
sudo journalctl -u discord-license-bot -f
```

## 7. Where authorized_licenses lives

- **Path:** `/opt/discord-bot/data/authorized_licenses.json`
- **Created/updated by:** The bot when users run `/verify` (license created) and when the Minecraft plugin calls the API (IPs registered).
- **Backup:** Copy this file periodically if you want to keep a backup of licenses.

Example content after some use:

```json
{
  "a1b2c3d4e5f6g7h8i9j0k1l2": {
    "ips": ["123.45.67.89", "98.76.54.32"],
    "maxIps": 2,
    "discordUserId": "123456789012345678"
  }
}
```

## 8. Optional: Run sync script (verified list from Spigot)

The sync script uses Puppeteer (headless Chrome). On minimal Ubuntu you may need extra packages:

```bash
sudo apt install -y chromium-browser
# or for Puppeteer’s bundled Chromium:
sudo apt install -y libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2
```

Add to `.env`: `SPIGOT_LOGIN`, `SPIGOT_PASSWORD`, `RESOURCE_IDS`. First run with a visible browser to complete 2FA:

```bash
cd /opt/discord-bot
HEADLESS=false node scripts/sync-buyers.js
```

After cookies are saved, you can run with `HEADLESS=true` or from cron.

## 9. Plugin side: point to the VPS API

On the machine running the Minecraft server (or in the plugin config / env), set:

- **API URL:** `http://YOUR_VPS_IP:3040` (or `https://` if you put a reverse proxy in front).
- **Secret:** Same as `LICENSE_API_SECRET` on the VPS (header `X-License-Secret`).

If the plugin and bot run on the **same** host, you can bind the API to localhost only by setting in the bot’s `.env` (or in code): e.g. listen on `127.0.0.1:3040` so the port is not exposed. (Current `api-server.js` listens on all interfaces; you can change `app.listen(port)` to `app.listen(port, '127.0.0.1')` if needed.)

## Quick reference

| Item | Location / Command |
|------|--------------------|
| Bot + API | `/opt/discord-bot`, `npm start` or systemd |
| License file | `data/authorized_licenses.json` |
| Env | `.env` (BOT_TOKEN, CLIENT_ID, LICENSE_API_SECRET) |
| API port | 3040 (or LICENSE_API_PORT) |
| Logs | `journalctl -u discord-license-bot -f` |
