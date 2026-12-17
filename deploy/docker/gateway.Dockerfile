FROM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS panel-build

WORKDIR /app
COPY apps/gateway/package.json /app/apps/gateway/package.json
COPY apps/gateway/package-lock.json /app/apps/gateway/package-lock.json
COPY apps/gateway/.npmrc /app/apps/gateway/.npmrc
COPY apps/panel/package.json /app/apps/panel/package.json
COPY apps/panel/package-lock.json /app/apps/panel/package-lock.json
COPY apps/panel/.npmrc /app/apps/panel/.npmrc
COPY packages/contracts /app/packages/contracts
WORKDIR /app/apps/gateway
RUN --mount=type=secret,id=proxy-ca,target=/tmp/proxy-ca,required=false \
    if [ -s /tmp/proxy-ca ]; then NODE_EXTRA_CA_CERTS=/tmp/proxy-ca npm ci; else npm ci; fi
WORKDIR /app/apps/panel
RUN --mount=type=secret,id=proxy-ca,target=/tmp/proxy-ca,required=false \
    if [ -s /tmp/proxy-ca ]; then NODE_EXTRA_CA_CERTS=/tmp/proxy-ca npm ci; else npm ci; fi
COPY apps/panel /app/apps/panel
RUN npm run build
RUN npm prune --omit=dev
WORKDIR /app/apps/gateway
RUN npm prune --omit=dev

FROM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS reset-wipe-build

RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc libc6-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY apps/gateway/native/reset-wipe-linux.c /build/reset-wipe-linux.c
RUN cc -O2 -std=c17 -Wall -Wextra -Werror /build/reset-wipe-linux.c -o /reset-wipe-linux \
    && chmod 0555 /reset-wipe-linux

FROM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS runtime

WORKDIR /app
COPY packages/contracts /app/packages/contracts
COPY apps/gateway apps/gateway
COPY apps/panel apps/panel
COPY --from=panel-build /app/apps/gateway/node_modules /app/apps/gateway/node_modules
COPY --from=panel-build /app/apps/panel/node_modules /app/apps/panel/node_modules
COPY --from=panel-build /app/apps/panel/web/dist /app/apps/panel/web/dist
COPY --from=reset-wipe-build --chown=0:0 --chmod=0555 /reset-wipe-linux /usr/local/libexec/sdk-bot/reset-wipe-linux
COPY .env.tuning .env.tuning
RUN command -v flock \
    && [ "$(stat -c %a /usr/local/libexec/sdk-bot/reset-wipe-linux)" = "555" ] \
    && [ "$(stat -c %u /usr/local/libexec/sdk-bot/reset-wipe-linux)" = "0" ] \
    && mkdir -p /app/brain /app/gateway

# Base actualizada a los paquetes de seguridad vigentes de Debian (M5/Trivy).
# AL FINAL del stage a propósito: como capa primera, la caché de buildx la
# restauraba de ejecuciones anteriores a que Debian publicara un fix
# (CVE-2026-150246 en login/passwd, run #13) y el upgrade nunca se re-ejecutaba.
# Tras los COPY de código, cada release invalida esta capa y apt ve el repo actual.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*

WORKDIR /app/apps/gateway
CMD ["node", "index.js"]
