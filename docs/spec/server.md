# Server, hosting and deploy

By assumption for [Hosting, database and Schedule clock](https://github.com/jakent/household-ledger/issues/9): training-companion's stack and deploy, unchanged where possible.

## Stack
Node 22, pnpm workspaces, TypeScript strict, Hono on `@hono/node-server`, Drizzle + better-sqlite3 (WAL), zod, `@modelcontextprotocol/sdk`, `@simplewebauthn/server`; React 19 + Vite + TanStack Router/Query in `apps/web`. Vitest everywhere, Playwright for the UI. One process serves the web build, `/api`, `/mcp` and `/healthz`, and runs the Schedule clock.

## Config (env)
| Variable | |
|---|---|
| `DATABASE_PATH` | required; `/data/ledger.db` in the image |
| `ORIGIN` | required: the one origin the app is served from (`https://<the domain>`); also the WebAuthn origin and the value every write's `Origin` header is checked against |
| `RP_ID` | WebAuthn relying-party id; defaults to `ORIGIN`'s hostname outside production, **required when `NODE_ENV=production`** (the image sets it) |
| `SETUP_TOKEN` | at least 16 characters; registers the first Person; **required in production**, unused once a Person exists |
| `PORT` | default `8080` |
| `WEB_DIST`, `MIGRATIONS_DIR` | `/app/web` and `/app/drizzle` in the image |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME` | Traces (§ Observability); off when the endpoint is unset. The service name defaults to `household-ledger` |
| `LITESTREAM_BUCKET`, `LITESTREAM_PATH`, `LITESTREAM_ENDPOINT`, `LITESTREAM_REGION`, `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY` | Litestream; with no `LITESTREAM_BUCKET` the container runs without backups and says so on stderr |
| `BACKUP_TOKEN_SHA256` | optional: 64 lowercase hex characters, the SHA-256 of the backup token ([auth.md § Backup token](auth.md#backup-token)). Unset, `GET /backup/snapshot` is a 404. Anything else that isn't 64 hex characters stops startup |

A bad configuration stops the process at startup, naming the wrong settings and never their values.

**Behind the proxy.** Caddy terminates TLS and forwards plain http. The app never reads `X-Forwarded-*` or its own request URL: the `Origin` check, WebAuthn and the `Secure` cookie flag all come from `ORIGIN`, so no trust-proxy setting exists or is needed (`apps/server/test/behind-proxy.test.ts`).

## Hosting
One Docker container on the server managed by `droplet-infra` (service `household-ledger`, volume `household_ledger_data` at `/data`), behind Caddy (plain `reverse_proxy`). Migrations run at startup.

**Image** (`Dockerfile`, as training-companion's): a build stage builds the web app and bundles the server (`apps/server/build.mjs`, esbuild, third-party packages external) into `dist/index.js` (server), `dist/operator.js` (operator CLI) and `dist/restore-check.js`, then `pnpm deploy --prod` makes the production `node_modules`. The runtime is `node:22-bookworm-slim` with Litestream pinned (`LITESTREAM_VERSION`), running as the non-root `node` user, `VOLUME /data`, healthcheck on `/healthz`. The entrypoint runs the server under Litestream.

**Release** (`.github/workflows/release.yml`): runs CI, builds and pushes `ghcr.io/jakent/household-ledger` tagged `latest` and the commit sha, then dispatches `deploy` to `jakent/droplet-infra` for service `household-ledger` (secret `INFRA_DISPATCH_TOKEN`). It runs on every push to `main` and by hand (`workflow_dispatch`).

**CI image check**: the `docker` job builds the image without pushing and runs `scripts/smoke-test`: start with a throwaway volume and dummy `ORIGIN`/`RP_ID`/`SETUP_TOKEN`, wait for `/healthz`, check `/` serves the web app, run the operator's `create-household` and `backup-token` inside the container, fetch a Snapshot with a made-up backup token (a made-up Person row stands in for a registered one), check its SHA-256 against `X-Snapshot-Sha256` and run `restore-check.js` on it, then `docker stop` (SIGTERM) and require exit code 0 within 10 s.

**Operator CLI inside the container** (same environment as the server):

```
docker compose exec household-ledger node dist/operator.js create-household --name <name> --time-zone <IANA zone> --party <name> --party <name>
docker compose exec household-ledger node dist/operator.js recovery-link <person-id>
```

(`docker exec household-ledger node dist/operator.js ...` on the droplet works the same.) Other commands are listed by running it with no arguments, and in [auth.md](auth.md).

## Backups
Litestream continuously replicates the SQLite file to a private B2 bucket (`docker/litestream.yml`: hourly L0 retention check; `docker/entrypoint.sh`: on an empty volume it restores the replica before starting, and without `LITESTREAM_BUCKET` it starts unbacked with a warning).

Litestream's replica keeps restore points for about a day (Litestream 0.5's default snapshot retention), so it can't undo a mistake noticed later, and the server's own B2 key can delete it. **Snapshots** cover both: the infra repo fetches one nightly through `GET /backup/snapshot` (below), checks it with this image's `restore-check.js`, and keeps it in a separate bucket that nothing can delete for 90 days (monthly ones for about a year). The key to that bucket never reaches the server.

`restore-test` (`scripts/restore-test`, installed in the image) restores the latest replica into a temp file and runs `dist/restore-check.js`: SQLite integrity check, migrations match the live database, a Household and a Person exist, the Balance derives from the restored Entries and Shares, and per-table row counts match the live database (a shortfall of a few rows is a warning, since the replica trails by about a second). Counts only are printed, never rows. Run it with `docker compose exec -T household-ledger restore-test`. `restore-check.js` also takes a single file, a Snapshot say, and then checks it without comparing it to a live database.

### Snapshot route

`GET /backup/snapshot`, outside `/api`, for the nightly backup job only. From [Backups beyond Litestream](https://github.com/jakent/household-ledger/issues/34).

- **Who.** `Authorization: Bearer <backup token>` only ([auth.md § Backup token](auth.md#backup-token)). The session cookie is never read: a signed-in Person without the token gets the 401. A missing, malformed or wrong token is the same 401 `unauthenticated`. With `BACKUP_TOKEN_SHA256` unset the route is a 404, as if it did not exist.
- **What.** SQLite's online backup (better-sqlite3's `backup()`) of the whole database into a temp file under the OS temp directory, switched to a rollback journal (`journal_mode = DELETE`, so it is one self-contained file that opens read-only anywhere; the app puts it back into WAL when it opens it), then `PRAGMA quick_check` on that file (any result but `ok`, or any failure on the way, is 500 `snapshot_failed`, and nothing is sent). Where the temp file goes is a seam (`snapshotDir` in `createApp`) for tests. The response is that file gzip-compressed: `Content-Type: application/gzip`, `Content-Disposition: attachment; filename="ledger-<UTC time, YYYYMMDDTHHMMSSZ>.db.gz"`, `Cache-Control: no-store`, `X-Snapshot-Sha256` (hex SHA-256 of the uncompressed file, so the caller can check what it unpacked) and `X-Snapshot-Migrations` (the number of applied migrations). The temp file is removed when the response ends, is aborted or fails.
- **Everything is in it.** Every table, auth tables included: passkey public keys, and SHA-256 hashes of session, agent-token and link tokens, none of which signs anyone in. It is a backup, so it is all or nothing.
- **GET only.** `HEAD` is a 405 and takes no Snapshot.
- **One at a time.** A request while another Snapshot is being taken is 409 `snapshot_in_progress`. Writes carry on while it runs (WAL); the Snapshot is the database as of the moment the backup finished.
- **Logs and traces** as for every route: method, path, status, timing; the span is `GET /backup/snapshot` with no attributes from the request. The token is never logged.
- **Restoring** a Snapshot is putting the file in place of `/data/ledger.db` while the app is stopped (the infra repo's runbook has the steps). Migrations run at startup, so a Snapshot taken by an older release is brought up to date. There is no import code: the file is the backup.

## Domain
The domain is chosen and set in `ORIGIN` and `RP_ID` before the first real Person registers, because passkeys are bound to it. It is written only in `droplet-infra` (private), never in this repo.

## Security headers and HSTS
The app sets CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on `/api/*` itself (see [auth.md](auth.md)). **HSTS is Caddy's job**: the site block in the Caddyfile sends `Strict-Transport-Security "max-age=31536000"` (no `includeSubDomains`: the host shares its parent domain with other sites); the app does not, since it is also served over plain http on localhost in development.

## Observability

The host runs a Grafana stack: a collector (Alloy) takes every container's stdout into Loki, traces into Tempo, and metrics into Prometheus. Everything stays on the host.

- **Logs**: one line per request, as before (method, path, status, timing), ending ` trace=<id>` when tracing is on, so a line links to its trace. Still no tokens, bodies or query strings.
- **Traces** (`src/telemetry.ts`), on only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (the collector's OTLP/HTTP address). A span per request continues the reverse proxy's `traceparent` and is named by method and **route pattern** (`GET /api/entries/:id`), never the path as sent; inside it, a span per SQLite statement with its SQL (Drizzle sends values as parameters, so the text holds `?`, never an amount or a description) and a span per MCP tool call named for the tool, without arguments or results. A failure names only the error's kind. `/healthz` isn't traced. `test/telemetry.test.ts` checks no query string, token, id from the path or written value reaches a span; the collector strips query strings again before storing.
- **Metrics**: Litestream serves its own on `:9090/metrics` (`addr` in `docker/litestream.yml`: database and WAL size, syncs and sync errors), scraped by the collector on the compose network; memory and CPU are measured outside the container.

## Go-live checklist
Nothing here is done by the build. Steps marked **you** need a person with access; the rest can be done by an agent once told to.

1. **DNS (you):** an A record for the domain pointing at the droplet.
2. **B2 (you):** a private bucket with default encryption (SSE-B2) on and a lifecycle rule "keep only the last version"; an application key, Read and Write, scoped to that bucket and the `household-ledger/` prefix.
3. **Env file (you):** on the droplet, copy `env/household-ledger.env.example` to `env/household-ledger.env`, set `SETUP_TOKEN` (`openssl rand -hex 32`) and the B2 key pair.
4. **Dispatch token (you):** `INFRA_DISPATCH_TOKEN` as a secret of this repo (the same token training-companion uses).
5. **Merge** the droplet-infra pull request, pull on the droplet, `docker compose up -d caddy` (Caddy picks up the site and gets its certificate once DNS resolves).
6. **First release:** `gh workflow run Release` here. It tests, pushes the image and dispatches the deploy; check `docker compose ps household-ledger` shows healthy and `/healthz` answers through Caddy.
7. **Create the Household (you, over SSH):** `docker compose exec household-ledger node dist/operator.js create-household ...` with the real Household name, time zone and Party names.
8. **Register the first Person (you, on a phone):** open the domain, use the setup token, create the passkey.
9. **Restore test:** wait a minute for the first replication, then `docker compose exec -T household-ledger restore-test`; it must print `restore test passed`.
10. **Backup token (you):** `docker compose exec household-ledger node dist/operator.js backup-token` prints a new token and its `BACKUP_TOKEN_SHA256=` line. Put the line in the env file and restart the app; put the token in the infra repo's secrets, for its nightly Snapshot job. Run the command again to rotate it.
11. **Claude connector (you):** in claude.ai add a custom connector at `https://<the domain>/mcp` with an agent token created in the app ([auth.md](auth.md) § Agent tokens); draft and confirm an Expense from a phone.
12. Add `push: main` to `release.yml`'s trigger (done).
