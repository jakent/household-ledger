import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { etag } from "hono/etag";
import { LoginVerify, RegisterOptions, RegisterVerify, type MeView } from "@hl/shared";
import { createAuth, type Identity } from "./auth";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { householdDb, type HouseholdDb } from "./db/household";
import { LedgerError } from "./errors";
import { accountRoutes } from "./http/account";
import { backupRoutes } from "./http/backup";
import { householdRoutes } from "./http/household";
import { parseBody } from "./http/input";
import { ledgerRoutes } from "./http/ledger";
import { toHttpError } from "./http/errors";
import { mcpRoutes } from "./mcp/routes";
import { currentTraceId, traceRequests } from "./telemetry";

const SESSION_COOKIE = "hl_session";
const CHALLENGE_COOKIE = "hl_challenge";
const MAX_BODY_BYTES = 64 * 1024;

type Session = NonNullable<ReturnType<Identity["resolveSession"]>>;
/** `session` and `hdb` are set only behind the session check: a `HouseholdDb` for the session's Person, acting through the UI. */
export type Env = { Variables: { session: Session | null; hdb: HouseholdDb | undefined } };

/**
 * The only routes that answer without a session. Everything else under /api is
 * default-deny; `routes.test.ts` fails if a route outside this list answers an
 * anonymous request.
 */
export const PUBLIC_ROUTES = [
  "GET /healthz",
  "GET /api/auth/status",
  "POST /api/auth/register/options",
  "POST /api/auth/register/verify",
  "POST /api/auth/login/options",
  "POST /api/auth/login/verify",
  "POST /api/auth/logout",
] as const;

export interface AppDeps {
  config: Config;
  db: Db;
  /** Epoch milliseconds; a seam for tests. */
  now?: () => number;
  /** Receives one line per request: method, path, status, timing, and the trace id when tracing is on. */
  log?: (line: string) => void;
  /** Where Snapshots are written while they are sent; the OS temp directory by default. */
  snapshotDir?: string;
}

export function createApp({ config, db, now = Date.now, log = console.log, snapshotDir = tmpdir() }: AppDeps) {
  const { identity, accounts } = createAuth({ db, config, now });
  const app = new Hono<Env>();

  // A trace span per request, when tracing is on (src/telemetry.ts).
  app.use(traceRequests);
  // One line per request, and the trace id when tracing is on.
  app.use(async (c, next) => {
    const start = performance.now();
    await next();
    const traceId = currentTraceId();
    log(`${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - start)}ms${traceId ? ` trace=${traceId}` : ""}`);
  });
  app.use(async (c, next) => {
    await next();
    c.header("X-Robots-Tag", "noindex");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    // The built web app loads only its own files; HSTS is the reverse proxy's job (docs/spec/server.md).
    c.header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
  });
  app.onError((err, c) => {
    const { status, body } = toHttpError(err);
    if (status === 500) log(`error ${c.req.method} ${c.req.path}: ${err instanceof Error ? err.name : "unknown"}`);
    return c.json(body, status as 400);
  });

  app.get("/healthz", (c) => {
    db.$client.prepare("select 1").get();
    return c.json({ ok: true });
  });

  // Agents: bearer tokens only, never the session cookie (docs/spec/mcp-tools.md).
  app.route("/mcp", mcpRoutes({ db, config, identity, accounts, now }));

  // The nightly backup: the backup token only, never the session cookie (docs/spec/server.md § Snapshot route).
  app.route("/backup", backupRoutes({ db, config, now, snapshotDir }));

  const api = new Hono<Env>();
  api.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ code: "payload_too_large", message: "That request is too large.", details: {} }, 413),
    }),
  );
  // Cookies ride along on cross-site requests; a write must come from this app's own origin.
  api.use(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("origin") !== config.origin) {
      throw new LedgerError("not_permitted", "Requests must come from the app.");
    }
    await next();
  });
  api.use(async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = identity.resolveSession(token);
    c.set("session", session);
    await next();
    // The session slid forward; the cookie slides with it, unless the handler already replaced or cleared it.
    if (session && token && !c.res.headers.getSetCookie().some((sc) => sc.startsWith(`${SESSION_COOKIE}=`))) startSession(c, { token, expiresAt: new Date(session.expiresAt) });
  });

  api.get("/auth/status", (c) => c.json(accounts.status(c.req.header("x-setup-token"))));

  api.post("/auth/register/options", async (c) => {
    const body = await parseBody(c, RegisterOptions);
    const { options, challengeId } = await accounts.beginRegistration(body, c.get("session"));
    setChallengeCookie(c, challengeId);
    return c.json(options);
  });

  api.post("/auth/register/verify", async (c) => {
    const body = await parseBody(c, RegisterVerify);
    const { session } = await accounts.finishRegistration({
      challengeId: takeChallengeCookie(c),
      response: body.response as never,
      name: body.name,
      userAgent: c.req.header("user-agent") ?? "",
    });
    if (session) startSession(c, session);
    return c.json({ ok: true });
  });

  api.post("/auth/login/options", async (c) => {
    const { options, challengeId } = await accounts.beginSignIn();
    setChallengeCookie(c, challengeId);
    return c.json(options);
  });

  api.post("/auth/login/verify", async (c) => {
    const body = await parseBody(c, LoginVerify);
    const { session } = await accounts.finishSignIn({ challengeId: takeChallengeCookie(c), response: body.response as never, userAgent: c.req.header("user-agent") ?? "" });
    startSession(c, session);
    return c.json({ ok: true });
  });

  api.post("/auth/logout", (c) => {
    accounts.endSession(getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: config.secureCookies });
    return c.json({ ok: true });
  });

  api.use(async (c, next) => {
    const session = c.get("session");
    if (!session) throw new LedgerError("unauthenticated", "Not signed in.");
    c.set("hdb", householdDb(db, session.person.householdId, { personId: session.person.id, channel: "ui" }));
    await next();
  });

  api.get("/me", (c) => {
    const { person } = c.get("session")!;
    const h = accounts.household(person.householdId)!;
    const me: MeView = { person, household: { id: h.id, name: h.name, timeZone: h.timeZone } };
    return c.json(me);
  });

  api.get("/account/household", (c) => c.json(accounts.household(c.get("session")!.person.householdId)));
  api.route("/account", accountRoutes(accounts, { clearSession: (c) => deleteCookie(c, SESSION_COOKIE, { path: "/", secure: config.secureCookies }) }));

  api.route("/", householdRoutes(accounts));
  api.route("/", ledgerRoutes());

  api.all("*", () => {
    throw new LedgerError("not_found", "No such route.");
  });
  app.route("/api", api);

  // The web app: built files, and index.html for any client-side route. The bundle holds no data.
  if (config.webDist) {
    const root = resolve(config.webDist);
    const indexHtml = readFileSync(join(root, "index.html"), "utf8");
    // NOTE: this refuses every dot-segment, so `/.well-known/*` (OAuth metadata, M3+) must be explicitly allowed here when OAuth arrives.
    // Never serve a dotfile (.env, .git/…), however its name is escaped; and never answer one with the index.html fallback.
    app.use("*", async (c, next) => {
      let path: string;
      try {
        path = decodeURIComponent(c.req.path);
      } catch {
        return c.json({ code: "not_found", message: "No such file.", details: {} }, 404);
      }
      if (path.split("/").some((seg) => seg.startsWith("."))) return c.json({ code: "not_found", message: "No such file.", details: {} }, 404);
      await next();
    });
    // Compressed for a browser that accepts it (the code is the one big download, once a release).
    app.use("*", compress());
    // Everything but the hashed assets carries an ETag, so the check every launch makes is a 304 with no body until a new build.
    const tagged = etag();
    app.use("*", (c, next) => (c.req.path.startsWith("/assets/") ? next() : tagged(c, next)));
    app.use("/assets/*", serveStatic({ root: relative(process.cwd(), root), onFound: (_p, c) => void c.header("Cache-Control", "public, max-age=31536000, immutable") }));
    // Everything else (index.html at /, the manifest, the icons) keeps its name across releases: the browser must check it
    // every time, or a home screen app keeps opening the old index.html and with it the old release.
    app.use("*", serveStatic({ root: relative(process.cwd(), root), onFound: (_p, c) => void c.header("Cache-Control", "no-cache") }));
    app.get("*", (c) => {
      c.header("Cache-Control", "no-cache");
      return c.html(indexHtml);
    });
  }

  function startSession(c: Context<Env>, s: { token: string; expiresAt: Date }) {
    setCookie(c, SESSION_COOKIE, s.token, { path: "/", httpOnly: true, secure: config.secureCookies, sameSite: "Lax", expires: s.expiresAt });
  }
  function setChallengeCookie(c: Context<Env>, id: string) {
    setCookie(c, CHALLENGE_COOKIE, id, { path: "/api/auth", httpOnly: true, secure: config.secureCookies, sameSite: "Strict", maxAge: 300 });
  }
  function takeChallengeCookie(c: Context<Env>) {
    const id = getCookie(c, CHALLENGE_COOKIE);
    deleteCookie(c, CHALLENGE_COOKIE, { path: "/api/auth", secure: config.secureCookies });
    return id;
  }
  return app;
}
