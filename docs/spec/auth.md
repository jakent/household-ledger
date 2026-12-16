# Auth

From [Sign-in and long-lived sessions](https://github.com/jakent/household-ledger/issues/7). Reuse training-companion's `@simplewebauthn` code (`apps/server/src/auth/` there) where it fits.

## Passkeys
WebAuthn with resident keys and user verification required. No passwords, no email. RP ID and origin come from config (`RP_ID`, `ORIGIN`): passkeys are bound to the domain, so the final domain must be set before the first real Person registers.

## Sessions
HttpOnly, Secure, SameSite=Lax cookie holding a random token; only its SHA-256 is stored. Every authenticated request slides `expires_at` to now + 60 days. No absolute cap. Label = passkey name + browser/OS.

## Getting in
- **Operator create-household**: `operator create-household --name <name> --time-zone <IANA zone> --party <name> --party <name>` creates the real Household and its Parties. `pnpm db:seed` is a dev fixture only and never touches the real database (it uses `SEED_DATABASE_PATH` and refuses to overwrite a file without `--reset`).
- **Setup token** (`SETUP_TOKEN` in config): registers the first Person of the Household made by `operator create-household` into a chosen Party. Refused once any Person exists.
- **Invite**: any signed-in Person creates one for a named new Person in any Party. Single use, 7-day expiry, cancellable. Opening it registers a passkey and creates the Person.
- **Recovery link**: another Person issues one for an existing Person: single use, 7 days, adds a passkey to that Person.
- **Operator recovery**: `pnpm --filter server operator recovery-link <person-id>` prints a link, single use, 1-hour expiry, recorded.
- **Operator deactivate**: `operator deactivate <person-id>` revokes the Person's sessions, passkeys and tokens.

## Agent tokens
Created in Settings → Account with a name, shown once, stored hashed, no expiry, revocable. `Authorization: Bearer <token>` on `/mcp`. The token resolves to a Person and to that token's name (which becomes `source_agent`). Revoking makes the next call a 401 and leaves Drafts as they are. Authentication sits behind one interface (`authenticateAgent(request) → { person, agentName } | null`) so OAuth can replace it later.

## Settings → Account
Signed-in devices (sign out any one), passkeys (rename, remove; removing ends its sessions; the last one can't be removed), connected agents (create, revoke), pending Invites (cancel).

## Rules the code enforces
- Each request's Household comes from its session or token, never from input. A test calls every private route and every MCP tool as a Person of a second Household.
- Every route is either in a `PUBLIC_ROUTES` list or behind the session check; a test calls every route anonymously.
- Logs carry method, path, status and timing only: no tokens, bodies or query strings.
