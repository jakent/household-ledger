# Household Ledger: build spec

What to build. Every section links to the decision ticket behind it on the [map](https://github.com/jakent/household-ledger/issues/1); a ticket's Resolution comment is the reasoning of record. Vocabulary: [`GLOSSARY.md`](../../GLOSSARY.md).

| Page | Covers |
|---|---|
| [schema.md](schema.md) | Tables, constraints, derived values |
| [ledger.md](ledger.md) | Entry rules: Shares, rounding, Drafts, Notes, Flags, History, Balance, search |
| [schedules.md](schedules.md) | Schedule posting, the clock, pause/skip/end |
| [auth.md](auth.md) | Passkeys, sessions, Invites, recovery, agent tokens |
| [api.md](api.md) | The JSON API under `/api`: one line per route |
| [mcp-tools.md](mcp-tools.md) | The MCP tool surface and Draft → confirm |
| [ui.md](ui.md) | Mobile-first web UI |
| [import.md](import.md) | Splitwise CSV import and cutover |
| [server.md](server.md) | Stack, hosting, backups, deploy |

## Assumptions made without a grilling

The user handed the last open tickets to the builder with "state your assumptions". Each one is recorded on its ticket and can be overturned:

- [Hosting, database and Schedule clock](https://github.com/jakent/household-ledger/issues/9): training-companion's stack and deploy as they are; an in-process clock. See [server.md](server.md), [schedules.md](schedules.md).
- [Splitwise import and cutover](https://github.com/jakent/household-ledger/issues/11): an operator CLI with a dry run, an all-or-nothing transaction and a cent-exact check. See [import.md](import.md).
- [Agent playbook: from YNAB spending to the ledger](https://github.com/jakent/household-ledger/issues/10) stays open until the app is usable. M3 ships a minimal playbook in the MCP server's instructions.

## Build order

Each milestone is built in slices, one PR each, by a builder agent working from this spec. Milestones M3 and M4 can run in parallel once M2 is merged.

### M0: Foundation
pnpm monorepo (`apps/server`, `apps/web`, `packages/shared`) on Node 22, TypeScript strict, Vitest, GitHub Actions CI (install, typecheck, test). Drizzle schema and first migration for every table in [schema.md](schema.md). `packages/shared`: money (integer cents, dollar formatting), Share rules and rounding, and Balance derivation as pure functions.
**Done when:** CI is green; unit tests cover rounding (payer takes the remainder; fraction and amount rules; Shares add up to the amount) and pairwise Balance over Expenses and Settlements; `pnpm db:seed` builds a local database for a made-up Household (two Parties, three People, a few Categories and Entries).

### M1: Ledger core
`apps/server` services, no HTTP yet: one `HouseholdDb` scoped to a Household is the only thing that reads or writes ledger tables. Entries (create, Draft, edit, confirm, discard, delete, restore), Shares resolved at write time, the YNAB duplicate rule, Notes, Flags, History with actor and channel, search, Categories with default Shares, Schedules and the clock.
**Done when:** service tests cover every rule in [ledger.md](ledger.md) and [schedules.md](schedules.md), including clock catch-up and the (Schedule, Due date) uniqueness rule, against an in-memory SQLite.

### M2: Auth and HTTP API
Hono app: passkey registration and sign-in, sliding sessions, setup token, Invites, recovery links, operator CLI, agent tokens ([auth.md](auth.md)). A JSON API over the M1 services for the UI. Every private route behind the session check; a test calls every route anonymously, and as a Person of another Household.
**Done when:** API tests pass, and a Person can register with a virtual authenticator in a Playwright test.

### M3: MCP server
`/mcp` (streamable HTTP, bearer token) with every tool in [mcp-tools.md](mcp-tools.md) and the playbook in its instructions.
**Done when:** tests drive every tool through an MCP client against a seeded database, including the duplicate-YNAB refusal and override, batch draft and confirm, and a cross-Household isolation case per tool.

### M4: Web UI
React + Vite + TanStack Router/Query, built to [ui.md](ui.md).
**Done when:** Playwright on a phone viewport covers: register, see Balance, add an Expense with a Category default, confirm and discard a Draft, record a Settlement, flag and resolve, add a Note, search, pause and skip a Schedule, and the largest text size with nothing cut off.

### M5: Splitwise import
The CLI in [import.md](import.md).
**Done when:** golden tests over made-up CSVs (couples, same-Party rows, payments, a `Total balance` row in each position) reconcile to the cent, and a mismatch writes nothing.

### M6: Deploy
Docker image, Litestream to B2, droplet-infra service, Caddy site, release workflow ([server.md](server.md)).
**Done when:** the app is live on its final domain, a restore test passes, the first Person has registered with the setup token, and a claude.ai connector drafts and confirms an Expense from a phone.

### M7: Snapshot and Export
From [Backups beyond Litestream](https://github.com/jakent/household-ledger/issues/34). Two slices, either order: the Snapshot route, the backup token and `operator backup-token` ([server.md § Snapshot route](server.md#snapshot-route), [auth.md § Backup token](auth.md#backup-token)); the Export route and its Settings link ([api.md § Export](api.md#export), [ui.md](ui.md)).
**Done when:**
- Snapshot: no token, a wrong token, a malformed header and a session cookie alone are each the same 401; an agent token is a 401, and the backup token is a 401 on `/mcp` and on `/api`; with `BACKUP_TOKEN_SHA256` unset the route is a 404, and a malformed value stops startup. With the token, the body unpacks to a file whose SHA-256 is `X-Snapshot-Sha256`, passes `restore-check.js`, and has the live database's row count in every table and its migration count (`X-Snapshot-Migrations`). Writes made while a Snapshot is taken succeed. A second request during one is 409 `snapshot_in_progress`. No temp file is left after a success, a failed check or a client that disconnects. The telemetry test finds no token on a span or in a log line. The CI image check sets a token, fetches a Snapshot and runs `restore-check.js` on it inside the container.
- Export: anonymous is 401, and an Export holds only the caller's Household's Entries (`test/http-isolation.test.ts`). Golden test on made-up Entries: Drafts and deleted Entries left out; every Party's column, and Shares that add up to the Amount; quoting of commas, quotes and newlines; the `'` before `=`, `+`, `-`, `@`, tab and CR in text fields and never before an amount; the byte-order mark; the file name in the Household's time zone. `centsToDecimal` unit tests (0, 5, 100, large, never a separator). A Playwright check that Settings' link downloads a file.
