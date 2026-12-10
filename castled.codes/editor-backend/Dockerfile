FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js chess-hub.js admin-ip.js ./
COPY data/authorized_licenses.json ./data/authorized_licenses.json

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server.js"]