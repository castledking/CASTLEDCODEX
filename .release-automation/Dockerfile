FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y \
    wget \
    gnupg \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

RUN npx playwright install --with-deps chromium

COPY src/ ./src/

ENTRYPOINT ["node", "src/spigot-release.js"]
