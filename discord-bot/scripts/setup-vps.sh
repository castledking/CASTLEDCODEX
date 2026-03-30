#!/bin/bash
# Run once on the VPS after cloning/copying the bot. Ensures data dir and authorized_licenses.json exist.
set -e
cd "$(dirname "$0")/.."
echo "Working directory: $(pwd)"
mkdir -p data
if [ ! -f data/authorized_licenses.json ]; then
  echo '{}' > data/authorized_licenses.json
  echo "Created data/authorized_licenses.json"
else
  echo "data/authorized_licenses.json already exists"
fi
if [ ! -f .env ]; then
  echo "No .env found. Copy .env.example to .env and set BOT_TOKEN, CLIENT_ID, and optionally LICENSE_API_SECRET."
  cp -n .env.example .env 2>/dev/null || true
fi
npm install
echo "Setup done. Edit .env then run: npm start (or install systemd unit from scripts/discord-license-bot.service)"
