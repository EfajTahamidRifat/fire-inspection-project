# Builds the web app and serves it with Caddy (automatic HTTPS).
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM caddy:2-alpine
COPY --from=web /web/dist /srv/web
