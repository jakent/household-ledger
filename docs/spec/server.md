# Server, hosting and deploy

By assumption for [Hosting, database and Schedule clock](https://github.com/jakent/household-ledger/issues/9): training-companion's stack and deploy, unchanged where possible.

## Stack
Node 22, pnpm workspaces, TypeScript strict, Hono on `@hono/node-server`, Drizzle + better-sqlite3 (WAL), zod, `@modelcontextprotocol/sdk`, `@simplewebauthn/server`; React 19 + Vite + TanStack Router/Query in `apps/web`. Vitest everywhere, Playwright for the UI. One process serves the web build, `/api`, `/mcp` and `/healthz`, and runs the Schedule clock.

## Config (env)
`DATABASE_PATH`, `PORT`, `ORIGIN`, `RP_ID`, `SETUP_TOKEN`, `WEB_DIST`, `MIGRATIONS_DIR`, Litestream vars.

## Hosting
One Docker container on the DigitalOcean droplet managed by `droplet-infra`, behind Caddy (plain `reverse_proxy`). Image built by a GitHub Actions release workflow, as training-companion does. Migrations run at startup.

## Backups
Litestream continuously replicates the SQLite file to a private B2 bucket (copy training-companion's `docker/litestream.yml`, hourly L0 retention check, and `entrypoint.sh` restore-on-empty). A `restore-test` script restores into a temp file and checks the row counts and the Balance.

## Domain
Final domain still to choose; it must be set before the first real Person registers, because passkeys are bound to it.

## Security headers and HSTS
The app sets CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on `/api/*` itself (see [auth.md](auth.md)). **HSTS is Caddy's job**: the Caddyfile for the site must send `Strict-Transport-Security "max-age=31536000; includeSubDomains"` once the final domain is settled; the app does not, since it is also served over plain http on localhost in development.
