# Minecraft textures and mob models are fetched from Mojang at build time, never committed.
FROM python:3.13-slim AS assets
WORKDIR /src
COPY scripts/fetch_assets.py scripts/molang.py scripts/blockmodels.py scripts/
# The rooms' block states are baked into block models from the client jar.
COPY web/public/rooms web/public/rooms
RUN pip install --no-cache-dir pillow==11.* && mkdir -p web/public && python scripts/fetch_assets.py

FROM node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
COPY --from=assets /src/web/public/mc public/mc
RUN npm run build

FROM node:22-alpine AS server
WORKDIR /src/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data \
    CATALOG_PATH=/app/data/catalog.json WEB_ROOT=/app/web
WORKDIR /app/server
COPY --from=server /src/server/dist dist
COPY --from=server /src/server/node_modules node_modules
COPY server/package.json .
COPY data/catalog.json /app/data/catalog.json
COPY --from=web /src/web/dist /app/web
RUN mkdir /data && chown node /data
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
