FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/pricewise.sqlite
WORKDIR /app
COPY --chown=node:node package*.json ./
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node server ./server
RUN npm ci --omit=dev && mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
