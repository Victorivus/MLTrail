# syntax=docker/dockerfile:1
# Static SPA served by Caddy, which also proxies /api to the API container.
# Build: docker build -t mltrail-web frontend/

FROM node:26-alpine AS build
ENV PNPM_VERSION=12.10.1 \
    CI=true
# pnpm is installed inside this build stage only.
RUN npm install --global "pnpm@${PNPM_VERSION}"
WORKDIR /app

# Dependencies first, so source changes don't invalidate this layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
# Fails the image build if the first-load JS budget is exceeded. Source maps
# and the build manifest are only for local analysis, so they are not shipped.
RUN pnpm build \
 && pnpm size \
 && rm -rf dist/.vite \
 && find dist -name '*.map' -delete


FROM caddy:2-alpine
# The stock binary carries cap_net_bind_service, which can't be exec'd under
# cap_drop: [ALL] + no-new-privileges. We listen on 8080/8443, so drop it.
RUN apk add --no-cache --virtual .setcap libcap \
 && setcap -r /usr/bin/caddy \
 && apk del .setcap \
 && addgroup -S -g 10001 web \
 && adduser -S -D -H -u 10001 -G web web \
 && mkdir -p /data /config \
 && chown -R web:web /data /config
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
USER web
EXPOSE 8080 8443
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
