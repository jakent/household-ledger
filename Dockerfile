# syntax=docker/dockerfile:1

# ── Build: web assets, server bundle, production node_modules ─────────────
FROM node:22-bookworm-slim AS build
# Toolchain in case better-sqlite3 has no prebuilt binary for this platform.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY apps apps
COPY packages packages
RUN pnpm --filter @hl/web build \
  && pnpm --filter @hl/server build \
  && pnpm --filter @hl/server deploy --prod /out

# ── Runtime ───────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim
ARG LITESTREAM_VERSION=0.5.19
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && arch=$([ "$TARGETARCH" = "arm64" ] && echo arm64 || echo x86_64) \
  && curl -fsSL "https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-${arch}.tar.gz" \
     | tar -xz -C /usr/local/bin litestream \
  && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* \
  && litestream version

WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/drizzle ./drizzle
COPY --from=build /src/apps/web/dist ./web
COPY docker/litestream.yml /etc/litestream.yml
COPY docker/entrypoint.sh /usr/local/bin/entrypoint
COPY scripts/restore-test /usr/local/bin/restore-test
RUN mkdir -p /data && chown node:node /data

# The operator CLI: docker exec <container> node dist/operator.js <command> ...
ENV NODE_ENV=production \
    PORT=8080 \
    DATABASE_PATH=/data/ledger.db \
    MIGRATIONS_DIR=/app/drizzle \
    WEB_DIST=/app/web
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["entrypoint"]
