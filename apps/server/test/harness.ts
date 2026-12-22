import { resolve } from "node:path";
import { createApp, PUBLIC_ROUTES } from "../src/app";
import { createAuth } from "../src/auth";
import { loadConfig } from "../src/config";
import { createHousehold } from "../src/db/bootstrap";
import { openDb, type Db } from "../src/db/client";
import { FakeAuthenticator } from "./fake-authenticator";

export const SETUP_TOKEN = "test-setup-token-0123456789";
export const testEnv = { DATABASE_PATH: ":memory:", ORIGIN: "https://ledger.example.test", SETUP_TOKEN };
export const RP_ID = new URL(testEnv.ORIGIN).hostname;
export const DAY = 24 * 60 * 60 * 1000;

/** The app over an in-memory database holding one made-up Household (Riverside, Hilltop) with no People yet. */
export function makeTestApp(overrides: Record<string, string | undefined> = {}) {
  const config = loadConfig({ ...testEnv, ...overrides });
  const db = openDb(":memory:", resolve(import.meta.dirname, "../drizzle"));
  const household = createHousehold(db, {
    name: "Test Household",
    timeZone: "America/New_York",
    parties: [
      { name: "Riverside", people: [] },
      { name: "Hilltop", people: [] },
    ],
  });
  const clock = { now: Date.parse("2026-12-04T12:00:00Z") };
  const logs: string[] = [];
  const app = createApp({ config, db, now: () => clock.now, log: (l) => logs.push(l) });
  return { app, config, db, clock, logs, household, riverside: household.parties[0]!.id, hilltop: household.parties[1]!.id };
}
export type TestApp = ReturnType<typeof makeTestApp>;

/** A browser: keeps cookies, sends the app's Origin on writes and a User-Agent. */
export class Browser {
  cookies = new Map<string, string>();
  lastCookies: string[] = [];

  constructor(
    private app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> },
    public userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    private origin = testEnv.ORIGIN,
  ) {}

  async fetch(path: string, init: { method?: string; json?: unknown; raw?: string; origin?: string | null; headers?: Record<string, string> } = {}) {
    const headers = new Headers({ "user-agent": this.userAgent });
    if (init.method && init.method !== "GET" && init.origin !== null) headers.set("origin", init.origin ?? this.origin);
    if (init.json !== undefined || init.raw !== undefined) headers.set("content-type", "application/json");
    for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k, v);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await this.app.request(path, {
      method: init.method ?? "GET",
      headers,
      body: init.raw ?? (init.json === undefined ? undefined : JSON.stringify(init.json)),
    });
    this.lastCookies = res.headers.getSetCookie();
    for (const sc of this.lastCookies) {
      const [pair] = sc.split(";");
      const [name, ...rest] = pair!.split("=");
      const value = rest.join("=");
      if (!value || /max-age=0/i.test(sc)) this.cookies.delete(name!);
      else this.cookies.set(name!, value);
    }
    return res;
  }
  get = (path: string) => this.fetch(path);
  post = (path: string, json: unknown = {}) => this.fetch(path, { method: "POST", json });
  put = (path: string, json: unknown = {}) => this.fetch(path, { method: "PUT", json });
  patch = (path: string, json: unknown = {}) => this.fetch(path, { method: "PATCH", json });
  delete = (path: string) => this.fetch(path, { method: "DELETE" });
}

export const newKey = () => new FakeAuthenticator(RP_ID, testEnv.ORIGIN);

type Intent = Record<string, unknown>;

/** Runs a whole registration ceremony; returns the verify response. */
export async function register(browser: Browser, key: FakeAuthenticator, intent: Intent, name = "iPhone") {
  const opts = await browser.post("/api/auth/register/options", intent);
  if (opts.status !== 200) return opts;
  return browser.post("/api/auth/register/verify", { name, response: key.register(await opts.json()) });
}

export async function signIn(browser: Browser, key: FakeAuthenticator) {
  const opts = await (await browser.post("/api/auth/login/options")).json();
  return browser.post("/api/auth/login/verify", { response: key.login(opts) });
}

/** Registers the first Person (setup token) into Riverside and returns a signed-in browser. */
export async function firstPerson(t: TestApp, displayName = "Avery") {
  const browser = new Browser(t.app);
  const key = newKey();
  const res = await register(browser, key, { intent: "setup", setupToken: SETUP_TOKEN, partyId: t.riverside, displayName });
  if (res.status !== 200) throw new Error(`setup failed: ${res.status} ${await res.text()}`);
  return { browser, key };
}

/** A second Person, invited by `inviter`, into `partyId`. */
export async function invitedPerson(t: TestApp, inviter: Browser, partyId: string, displayName: string) {
  const invite = await (await inviter.post("/api/account/invites", { partyId, displayName })).json();
  const browser = new Browser(t.app);
  const key = newKey();
  const res = await register(browser, key, { intent: "invite", token: invite.token });
  if (res.status !== 200) throw new Error(`invite failed: ${res.status} ${await res.text()}`);
  return { browser, key, invite };
}

export type { Db };

/** Every registered route as "METHOD /path", minus middleware and catch-alls (those are exercised through real routes). */
export function registeredRoutes(t: TestApp = makeTestApp()): string[] {
  const seen = new Set<string>();
  for (const r of t.app.routes) {
    if (r.method === "ALL" || r.path.includes("*")) continue;
    seen.add(`${r.method} ${r.path}`);
  }
  return [...seen];
}

/** Session routes under /api that need a signed-in Person. */
export const privateRoutes = () => registeredRoutes().filter((r) => !(PUBLIC_ROUTES as readonly string[]).includes(r) && !isMcpRoute(r) && !isBackupRoute(r));
/** `/backup` answers to the backup token only; `snapshot.test.ts` holds its rules. */
export const backupRoutes = () => registeredRoutes(makeTestApp({ BACKUP_TOKEN_SHA256: "0".repeat(64) })).filter(isBackupRoute);
const isBackupRoute = (r: string) => r.split(" ")[1]!.startsWith("/backup");
/** `/mcp` answers to bearer agent tokens only; its isolation is held by `mcp-isolation.test.ts`, per tool. */
export const mcpRoutes = () => registeredRoutes().filter(isMcpRoute);
const isMcpRoute = (r: string) => r.split(" ")[1]!.startsWith("/mcp");

/**
 * A second Household in the same database with one Person, Drew, signed in:
 * the intruder of the isolation tests. Drew gets in through an operator
 * recovery link, as the setup token only registers the first Household's Person.
 */
export async function secondHousehold(t: TestApp) {
  const other = createHousehold(t.db, { name: "Other Household", timeZone: "America/Chicago", parties: [{ name: "Elm", people: ["Drew"] }, { name: "Oak", people: [] }] });
  const drew = other.people[0]!;
  const auth = createAuth({ db: t.db, config: t.config, now: () => t.clock.now });
  const { link } = auth.accounts.operatorRecoveryLink(drew.id);
  const browser = new Browser(t.app);
  const res = await register(browser, newKey(), { intent: "recovery", token: new URL(link).hash.slice("#token=".length) });
  if (res.status !== 200) throw new Error(`second household sign-in failed: ${res.status}`);
  return browser;
}

/** Marks a Person deactivated with one raw update, bypassing every other layer of deactivation (sessions, passkeys, tokens and links stay). */
export function markDeactivated(t: TestApp, personId: string) {
  t.db.$client.prepare("update person set deactivated_at = ? where id = ?").run(new Date(t.clock.now).toISOString(), personId);
}

/** The full operator deactivation. */
export function deactivate(t: TestApp, personId: string) {
  createAuth({ db: t.db, config: t.config, now: () => t.clock.now }).accounts.deactivate(personId);
}

export async function personId(browser: Browser): Promise<string> {
  return (await (await browser.get("/api/me")).json()).person.id;
}
