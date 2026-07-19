FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY src/ ./src/
COPY projects.json ./
RUN mkdir -p data
EXPOSE 3080
CMD ["node", "src/index.js"]
