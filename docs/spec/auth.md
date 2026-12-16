# Auth

From [Sign-in and long-lived sessions](https://github.com/jakent/household-ledger/issues/7). Reuse training-companion's `@simplewebauthn` code (`apps/server/src/auth/` there) where it fits.

## Passkeys
WebAuthn with resident keys and user verification required. No passwords, no email. RP ID and origin come from config (`ORIGIN`, and `RP_ID`, which defaults to the origin's hostname and may be a parent domain of it): passkeys are bound to the domain, so the final domain must be set before the first real Person registers. Registration and sign-in challenges are held in memory for 5 minutes and answered once; the browser carries the challenge id in a short-lived `hl_challenge` cookie.

## Sessions
HttpOnly, Secure, SameSite=Lax cookie holding a random token; only its SHA-256 is stored. Every authenticated request slides `expires_at` to now + 60 days. No absolute cap. Label = passkey name + browser/OS (`iPhone · Safari on iOS`, from the User-Agent at sign-in). The cookie is `hl_session`. A session's public id (for "sign out that device") is the first 16 hex characters of its hash. A write (anything but GET/HEAD) on `/api/*` must carry this app's `Origin`, else 403 `not_permitted`. Signing out ends this device only; Settings → Account can end any one session. Deactivating a Person makes their sessions unusable at once.

## Getting in
- **Operator create-household**: `operator create-household --name <name> --time-zone <IANA zone> --party <name> --party <name>` creates the real Household and its Parties. `pnpm db:seed` is a dev fixture only and never touches the real database (it uses `SEED_DATABASE_PATH` and refuses to overwrite a file without `--reset`).
- **Setup token** (`SETUP_TOKEN` in config): registers the first Person of the Household made by `operator create-household` into a chosen Party (`GET /api/auth/status` lists the Parties while setup is open). Refused (409 `already_set_up`) once any Person exists; a wrong or missing token is 403. `create-household` needs at least two distinct Parties and refuses to run if a Household already exists.
- **Invite**: any signed-in Person creates one for a named new Person in any Party. Single use, 7-day expiry, cancellable by its creator. Opening it (`/join?token=…`) registers a passkey and creates the Person, who is signed in. Only the creator sees and cancels their pending Invites.
- **Recovery link**: another Person (never yourself) issues one for an existing Person of the Household: single use, 7 days, adds a passkey to that Person (`/recover?token=…`), who is signed in. It cannot create a Person and an Invite cannot add a passkey.
- **Operator recovery**: `pnpm --filter @hl/server operator recovery-link <person-id>` prints a link, single use, 1-hour expiry, recorded (kind `operator_recovery`, no creating Person).
- **Operator deactivate**: `operator deactivate <person-id>` sets `deactivated_at` and revokes the Person's sessions, passkeys and agent tokens, and cancels their open links. Their History stays. There is no un-deactivate command yet.
- Opening a link marks it used and writes the Person/passkey in one transaction, with a conditional update: of two simultaneous openings exactly one succeeds and the other is 410 `invite_unusable`. An unknown, used, cancelled or expired link is the same 410.

## Agent tokens
Created in Settings → Account with a name, shown once, stored hashed, no expiry, revocable. `Authorization: Bearer <token>` on `/mcp`. The token resolves to a Person and to that token's name (which becomes `source_agent`). Revoking makes the next call a 401 and leaves Drafts as they are. Authentication sits behind one interface (`authenticateAgent(request) → { person, agentName } | null`) so OAuth can replace it later.

Operator commands read the server's environment (`DATABASE_PATH`, `ORIGIN`, …) and print what to do next.

## HTTP shell
`createApp` builds the Hono app. `PUBLIC_ROUTES` lists the only routes that answer anonymously (`/healthz` and `/api/auth/*`); everything else under `/api` is default-deny (401, JSON) and, once a session is found, runs with a `HouseholdDb` for the session's Person (actor `{channel: 'ui', personId}`). A thrown `LedgerError` is answered as JSON `{code, message, details}` with a status per code (`not_found` 404, `invalid_input` 400, `unauthenticated` 401, `not_permitted`/`not_note_author`/`cannot_resolve_own_flag`/`actor_required` 403, `invite_unusable` 410, other conflicts 409); anything else is `{code: "internal"}` 500 and logs only the error's name. The web build in `WEB_DIST` is served with an `index.html` fallback for client-side routes.

## Settings → Account
`/api/account/…`: `GET devices`, `DELETE devices/:id`; `GET passkeys`, `PATCH`/`DELETE passkeys/:id`; `GET`/`POST agent-tokens`, `DELETE agent-tokens/:id` (revoking keeps the row, with `revokedAt`); `GET`/`POST invites`, `DELETE invites/:id`; `POST recovery-links`; `GET household` (Parties and People, for choosing whom to recover). Adding a passkey while signed in is `register/options` with `{intent: "addPasskey"}`.

Signed-in devices (sign out any one), passkeys (rename, remove; removing ends its sessions; the last one can't be removed), connected agents (create, revoke), pending Invites (cancel).

## Rules the code enforces
- Each request's Household comes from its session or token, never from input. A test calls every private route and every MCP tool as a Person of a second Household.
- Every route is either in a `PUBLIC_ROUTES` list or behind the session check; a test calls every route anonymously.
- Every private route needs a case in `test/http-isolation.test.ts`, which calls it as a Person of a second Household; a route without one fails the build.
- Logs carry method, path, status and timing only: no tokens, bodies or query strings.
