# claude.ai remote MCP connectors: auth and hosting options

Research for [#3](https://github.com/jakent/household-ledger/issues/3). Read 2026-12-11. Each claim is marked **confirmed** (a primary source says it, cited) or **inferred** (my reading, with the reasoning).

Sources:

- [A] Claude docs, *Add a connector that isn't in the directory*: <https://claude.com/docs/connectors/custom/add-unlisted>
- [B] Claude docs, *Authentication for connectors*: <https://claude.com/docs/connectors/building/authentication>
- [C] Claude docs, *Get started with connectors* (where connectors work): <https://claude.com/docs/connectors/getting-started>
- [D] Claude docs, *Build an MCP server for Claude* (auth spec versions): <https://claude.com/docs/connectors/building/index#choose-how-users-authenticate>
- [E] MCP spec 2025-11-25, Authorization: <https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization>
- [F] MCP spec 2026-07-28 (latest), Authorization: <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization>
- [G] Claude Help Center, *Get started with custom connectors using remote MCP*: <https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp>
- [Y] `ynab-mcp-server` upstream (the local clone is a build without `src/` or `DEPLOY.md`): [README](https://github.com/calebl/ynab-mcp-server/blob/main/README.md), [DEPLOY.md](https://github.com/calebl/ynab-mcp-server/blob/main/DEPLOY.md), [`src/worker/index.ts`](https://github.com/calebl/ynab-mcp-server/blob/main/src/worker/index.ts), [`src/worker/github-handler.ts`](https://github.com/calebl/ynab-mcp-server/blob/main/src/worker/github-handler.ts)
- [T] `jakent/training-companion` (private): `apps/server/src/app.ts`, `docs/spec/server.md`, `docs/spec/mcp-tools.md`, `docs/operations.md`
- [I] `jakent/droplet-infra` (private): `README.md`, `docker-compose.yml`, `caddy/Caddyfile`

## 1. What claude.ai requires of a remote MCP server

**Reachability (confirmed).** Claude connects from Anthropic's cloud, not the user's device, so the server must be reachable from the public internet on port 443 [A]; "Claude can't connect to a URL that specifies another port" [G]. The OAuth authorization server's discovery endpoints must also be reachable from Anthropic's egress range [B].

**Three ways in (confirmed)** [B, "Supported authentication types"]:

| Type | What it is | Who it identifies |
| - | - | - |
| OAuth 2.0 (`oauth_cimd`, `oauth_dcr`) | Each user signs in through the server's OAuth flow when they connect | The individual user |
| Static request header (`static_headers`) | A fixed API key / bearer token, entered once by whoever adds the connector, sent on every call | Whoever's key it is; on Team/Enterprise everyone in the org shares it |
| None | Anyone with the URL | Nobody |

Anthropic's own guidance on static headers: "**Don't use it to identify the user**: on Team and Enterprise plans, every member's requests carry the same key. If your tools need to act as the individual user, use OAuth instead" [B].

**If OAuth, what the server must do (confirmed)** [B, E]:

- The MCP endpoint is an OAuth resource server. An unauthenticated request gets `401` with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource"`. Claude ignores `WWW-Authenticate` on a `200`, and uses only the first entry of `authorization_servers` [B].
- Protected Resource Metadata (RFC 9728) is a MUST in the spec [E, F]; its `resource` must equal the connector URL exactly, path included [B].
- The authorization server serves RFC 8414 (or OIDC discovery) metadata, supports PKCE S256 and advertises `code_challenge_methods_supported: ["S256"]` [B, E].
- Client registration: Claude's preferred path is **CIMD** (Client ID Metadata Document: Claude's `client_id` is an HTTPS URL the server fetches), used only when the AS metadata has `client_id_metadata_document_supported: true` **and** `"none"` in `token_endpoint_auth_methods_supported`; otherwise Claude falls back to **DCR** (`registration_endpoint`, RFC 7591) [B]. The latest MCP spec marks DCR deprecated [F], but Claude still supports it by default [B], and Claude's docs list the 2025-03-26, 2025-06-18 and 2025-11-25 auth specs as the ones it follows [D]. Supporting both is safest.
- Redirect URI for claude.ai web, Desktop, **mobile** and Cowork: exactly `https://claude.ai/api/mcp/auth_callback`. Claude Code uses a loopback redirect on any port [B]. ynab-mcp-server additionally allows `https://claude.com/api/mcp/auth_callback` [Y DEPLOY.md].
- Tokens: Claude refreshes on `401` and up to five minutes before expiry; it requests `offline_access` if the AS lists it in `scopes_supported`; refresh tokens for public clients (DCR, CIMD) must be rotated; `/token` must accept form-urlencoded; discovery/registration/token endpoints get 10 s, refresh 30 s [B].
- The server must validate that tokens were issued for it (audience / RFC 8707 `resource`), never accept tokens issued for something else, and never pass a client's token through to another API [E].

## 2. How the calling Person can be identified

**Confirmed:** the identity the server sees is whatever its credential carries. In OAuth the server is the one that issues the token at the end of its own sign-in, so it binds that token to whoever signed in (ynab-mcp-server does exactly this: GitHub sign-in completes with `userId: user.login` and `props: { login, name }`, which the MCP handler receives as `ctx.props` [Y github-handler.ts]).

**Not documented, so inferred absent:** I found nothing in Claude's docs saying Claude sends a claude.ai user id or a conversation id to the MCP server. The server should assume the credential is its only evidence of who is calling, and the chat a Draft came from can only be recorded if the agent passes it as a tool argument (self-asserted, so treat it as a label, not proof).

Consequences for the ledger (**inferred**):

- **OAuth with the ledger as its own authorization server** gives a token whose subject is a Person id. Every tool call resolves the token to that Person, so `confirm_draft` records the real confirmer and `draft_expense` the real author, with no tool argument that could claim otherwise.
- **A per-Person static bearer token** also works *if each Person adds the connector to their own personal claude.ai account* (Free/Pro/Max: "You add custom connectors to your own account" [A]). The server resolves token → Person, exactly as training-companion resolves token → client [T `app.ts` `mcpAuth`]. It breaks if two People share one claude.ai account, or under a Team/Enterprise org where an Owner enters one key for everyone [A, B].
- Either way, two People sharing one claude.ai login are indistinguishable to the server. Each Person needs their own Claude account (Free allows one custom connector [A]).

## 3. Can the web UI and MCP share one identity?

**Yes, if the ledger is its own OAuth authorization server (inferred, standard OAuth design).** The `/authorize` page is just a page of the web app: if the Person already has a web session it shows a consent screen ("Claude wants to act as *Person* in *Household*"); if not, they sign in with the same method the UI uses (e.g. a passkey, as training-companion does [T `server.md`]), then approve. The token issued is bound to the same Person row the web session uses. One Person table, one login method, two kinds of credential (session cookie for the browser, OAuth access/refresh tokens for agents), both revocable from the UI.

Unknown: whether the phone app's sign-in sheet shares cookies with the phone's browser, so a Person may have to sign in once more during Connect. With a passkey/password manager that is one tap, and it happens only on connect and when the refresh token lapses.

**With the static-token pattern** they also share one identity, but the link is manual: the Person signs in to the web UI, mints a "Claude" token, and pastes it into claude.ai's connector dialog (training-companion's exact procedure [T `operations.md`]).

**The ynab pattern (GitHub sign-in) does not share identity with a web UI** out of the box: it admits exactly one GitHub login (`ALLOWED_GITHUB_LOGIN`) and has no UI [Y]. Using GitHub as the ledger's identity provider would require every Person to have a GitHub account, which doesn't fit the most constrained (phone-only, LastPass) user. **Inferred.**

## 4. Mobile

- **Confirmed:** connectors added to an account are "available in your conversations on the web, desktop, and mobile"; the Claude mobile app supports remote connectors [C]. The mobile app uses the same OAuth callback as the web [B]. ynab-mcp-server documents its Worker connector working "everywhere you are signed in to Claude, including the mobile app" [Y DEPLOY.md], and training-companion's static-bearer connector is used from the phone in production [T `operations.md`].
- **Confirmed:** tool approval is per tool: Allow once / Always allow, adjustable to Always allow / Needs approval / Blocked on the connector's page [C].
- **Not documented:** adding a custom connector *from* the mobile app. All documented steps go through claude.ai settings in a browser or the desktop app [A, G]. Plan for each Person to add the connector once on claude.ai (a phone browser should do), then use it from the app. **Inferred.**

## 5. How ynab-mcp-server solved it, and what carrying it to the droplet takes

**What it does (confirmed, [Y]):** a Cloudflare Worker wrapped in `@cloudflare/workers-oauth-provider`, which makes the Worker its own OAuth AS (`/authorize`, `/token`, `/register` for DCR) with grants stored in a KV namespace (`OAUTH_KV`). The `/authorize` step shows an approval page naming the client and redirect, then hands off to GitHub OAuth; only `ALLOWED_GITHUB_LOGIN` is admitted, and the grant carries the GitHub login as props. Optional `ALLOWED_REDIRECT_URIS` restricts clients to e.g. Claude's callbacks. An alternative mode puts Cloudflare Access (Managed OAuth) in front instead; DEPLOY.md notes others reported claude.ai failing to connect through Access Managed OAuth.

**Carrying it onto the droplet (inferred):** `workers-oauth-provider` is Workers-specific, so it doesn't move as-is. On the droplet the ledger's Node server would implement the same shape itself: the two `.well-known` documents, `/authorize` (the ledger's own login + consent instead of GitHub), `/token` (code + PKCE, refresh rotation), CIMD support (fetch and validate Claude's `client_id` URL) and optionally `/register`, plus token storage in the ledger's database. The MCP TypeScript SDK and generic OAuth libraries can carry part of this, but it is the bulk of the work and the most security-sensitive code in the project. Caddy needs no special handling: a plain `reverse_proxy` site block (as training-companion has [I Caddyfile]) passes `/.well-known/*`, `/authorize`, `/token` and `/mcp` through, and Caddy's automatic HTTPS on 443 meets Claude's reachability rule.

## 6. Hosting options

| | **Droplet only** (default stack) | **Cloudflare only** | **Split** (MCP on Worker, ledger on droplet) |
| - | - | - | - |
| Shape | One Node container: web UI + JSON API + `/mcp` + OAuth AS, SQLite + Litestream, behind Caddy, deployed GHCR → droplet-infra like training-companion [I] | Worker(s) for UI, API, MCP and OAuth (`workers-oauth-provider`), data in D1 | Worker with `workers-oauth-provider` serves `/mcp`; it calls the droplet's API |
| Auth effort | Highest: write the OAuth AS yourself (or ship static per-Person tokens first) | Lowest for OAuth: proven library and a working reference in ynab-mcp-server | OAuth on the Worker is cheap, but the Worker must call the droplet with a service credential and assert which Person is acting, so the droplet has to trust the Worker's word |
| One identity with the UI | Natural: same Person table, same login | Natural if the UI lives on Cloudflare too | Hard: login on the Worker and session on the droplet are two systems to keep in step |
| Fits the map's defaults | Yes | No: leaves the TypeScript/Docker/droplet/Litestream stack; D1 backups and restore are a new story | Partly; two deploy targets, two places for secrets |
| Cost / ops | Droplet already paid for; one more container | Free tier likely enough; nothing to patch | Both |

**Inferred recommendation:** droplet only. Two workable auth steps, in order of effort:

1. **Static per-Person bearer token** (training-companion's pattern, confirmed working on the phone). Each Person mints a token in the web UI and adds the connector to their own claude.ai account with *API key → Authorization: Bearer*. Cheap, identifies the Person as long as each has their own Claude account, never expires (no re-sign-in for months), revocable in the UI. Downsides: a manual copy-paste per Person, contrary to Anthropic's "don't use it to identify the user" advice (which is about shared org keys), and no consent screen.
2. **The ledger as its own OAuth AS** (CIMD + DCR, PKCE, rotating refresh tokens with a long lifetime, `offline_access`), with `/authorize` using the web UI's login. Best UX (tap Connect, sign in, approve) and the spec-blessed way to bind a Person; costs a real OAuth implementation.

Cloudflare-only is the right choice only if the ledger moves wholesale off the default stack; the split adds a trust hop and a second identity system for no gain over either.

## Open for the hosting / auth / tool-surface tickets

- Static per-Person token first, OAuth later, or OAuth from day one?
- What login the web UI uses (passkey vs password via LastPass); the OAuth `/authorize` page should reuse it.
- Whether to restrict OAuth clients to Claude's callbacks (ynab's `ALLOWED_REDIRECT_URIS` idea) or allow any client with consent.
- Source's "chat" field can only come from a tool argument the agent fills in; decide whether it's worth storing.
