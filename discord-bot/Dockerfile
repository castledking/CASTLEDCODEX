FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY src/ ./src/
COPY assets/ ./assets/
COPY projects.json ./
COPY server-age-roles.md ./
COPY activity-roles.md ./
COPY scripts/ ./scripts/
RUN mkdir -p data
EXPOSE 3080
CMD ["node", "src/index.js"]
