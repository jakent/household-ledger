import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { runOperator } from "../src/operator";
import { firstPerson, makeTestApp, testEnv, type TestApp } from "./harness";
import { mcpWorld } from "./mcp-harness";

/** GET /backup/snapshot (docs/spec/server.md § Snapshot route, auth.md § Backup token). */

const TOKEN = "made-up-backup-token-for-tests-0123456789abcdef";
const TOKEN_SHA256 = createHash("sha256").update(TOKEN).digest("hex");
const half = { rule: "fraction", numerator: 1, denominator: 2 };
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function scratch() {
  const d = mkdtempSync(join(tmpdir(), "hl-snapshot-test-"));
  dirs.push(d);
  return d;
}

/** The test app with a backup token configured, its Snapshots taken under a directory we can watch. */
function withToken() {
  const t = makeTestApp({ BACKUP_TOKEN_SHA256: TOKEN_SHA256 });
  const snapshotDir = scratch();
  const app = createApp({ config: t.config, db: t.db, now: () => t.clock.now, log: (l) => t.logs.push(l), snapshotDir });
  return { ...t, app, snapshotDir };
}

const get = (t: Pick<TestApp, "app">, headers: Record<string, string> = {}) => t.app.request("/backup/snapshot", { headers });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Unpacks a Snapshot response to a file and opens it read-only. */
async function unpack(res: Response) {
  const file = gunzipSync(Buffer.from(await res.arrayBuffer()));
  const path = join(scratch(), "snapshot.db");
  writeFileSync(path, file);
  return { file, db: new Database(path, { readonly: true, fileMustExist: true }) };
}

function tableCounts(db: Database.Database) {
  const tables = db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all() as { name: string }[];
  return Object.fromEntries(tables.map(({ name }) => [name, (db.prepare(`select count(*) n from "${name}"`).get() as { n: number }).n]));
}

describe("who can take a Snapshot", () => {
  it("is a 404 when no backup token is configured, with or without a token", async () => {
    const t = makeTestApp();
    expect((await get(t)).status).toBe(404);
    expect((await get(t, bearer(TOKEN))).status).toBe(404);
  });

  it("refuses a missing, malformed or wrong token with the same 401 and a Bearer challenge", async () => {
    const t = withToken();
    const attempts = [{}, { authorization: "Bearer" }, { authorization: `Basic ${TOKEN}` }, { authorization: `bearer ${TOKEN}x` }, bearer("wrong"), { authorization: `Bearer ${TOKEN} extra` }];
    const bodies = new Set<string>();
    for (const headers of attempts) {
      const res = await get(t, headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1);
    expect(readdirSync(t.snapshotDir)).toEqual([]);
  });

  it("never reads the session cookie: a signed-in Person without the token is a 401", async () => {
    const t = withToken();
    const { browser } = await firstPerson(t);
    expect((await browser.get("/api/me")).status).toBe(200);
    expect((await browser.get("/backup/snapshot")).status).toBe(401);
  });

  it("refuses an agent token, and the backup token opens nothing else", async () => {
    const w = await mcpWorld();
    const config = loadConfig({ ...testEnv, BACKUP_TOKEN_SHA256: TOKEN_SHA256 });
    const app = createApp({ config, db: w.t.db, now: () => w.t.clock.now, log: () => {}, snapshotDir: scratch() });
    expect((await app.request("/backup/snapshot", { headers: bearer(w.averyToken.token) })).status).toBe(401);
    const mcp = await app.request("/mcp", { method: "POST", headers: { ...bearer(TOKEN), "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(mcp.status).toBe(401);
    expect((await app.request("/api/me", { headers: bearer(TOKEN) })).status).toBe(401);
  });

  it("takes no Snapshot for HEAD: 405, nothing written, and a GET still works", async () => {
    const t = withToken();
    const head = await t.app.request("/backup/snapshot", { method: "HEAD", headers: bearer(TOKEN) });
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("GET");
    expect(readdirSync(t.snapshotDir)).toEqual([]);
    const res = await get(t, bearer(TOKEN));
    expect(res.status).toBe(200);
    await res.arrayBuffer();
  });

  it("answers only GET /backup/snapshot", async () => {
    const t = withToken();
    expect((await t.app.request("/backup/snapshot", { method: "POST", headers: bearer(TOKEN) })).status).toBe(404);
    expect((await t.app.request("/backup/other", { headers: bearer(TOKEN) })).status).toBe(404);
  });
});

describe("the Snapshot", () => {
  it("is the whole database, gzip-compressed, with its SHA-256 and migration count", async () => {
    const t = withToken();
    await firstPerson(t);
    const res = await get(t, bearer(TOKEN));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/gzip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="ledger-\d{8}T\d{6}Z\.db\.gz"$/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { file, db } = await unpack(res);
    expect(res.headers.get("x-snapshot-sha256")).toBe(sha256(file));
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(tableCounts(db)).toEqual(tableCounts(t.db.$client));
    expect(tableCounts(db).person).toBe(1);
    const migrations = (db.prepare("select count(*) n from __drizzle_migrations").get() as { n: number }).n;
    expect(migrations).toBeGreaterThan(0);
    expect(res.headers.get("x-snapshot-migrations")).toBe(String(migrations));
    db.close();
  });

  it("is named for the moment it was taken, in UTC", async () => {
    const t = withToken();
    t.clock.now = Date.parse("2026-12-21T03:30:05Z");
    const res = await get(t, bearer(TOKEN));
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="ledger-20261221T033005Z.db.gz"');
    await res.arrayBuffer();
  });

  it("lets writes carry on while one is open", async () => {
    const t = withToken();
    const { browser } = await firstPerson(t);
    const res = await get(t, bearer(TOKEN));
    expect(res.status).toBe(200);
    const write = await browser.post("/api/categories", { name: "Garden", shares: { [t.riverside]: half, [t.hilltop]: half } });
    expect(write.status).toBe(201);
    const { db } = await unpack(res);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    db.close();
  });

  it("is one at a time: 409 snapshot_in_progress until the first has been sent", async () => {
    const t = withToken();
    const first = await get(t, bearer(TOKEN));
    expect(first.status).toBe(200);
    const second = await get(t, bearer(TOKEN));
    expect(second.status).toBe(409);
    expect((await second.json()).code).toBe("snapshot_in_progress");
    await first.arrayBuffer();
    await settle();
    const third = await get(t, bearer(TOKEN));
    expect(third.status).toBe(200);
    await third.arrayBuffer();
  });
});

describe("no temp file is left", () => {
  it("after a Snapshot is sent", async () => {
    const t = withToken();
    const res = await get(t, bearer(TOKEN));
    await res.arrayBuffer();
    await settle();
    expect(readdirSync(t.snapshotDir)).toEqual([]);
  });

  it("after the caller hangs up halfway, and the next one works", async () => {
    const t = withToken();
    const res = await get(t, bearer(TOKEN));
    await res.body!.cancel();
    await settle();
    expect(readdirSync(t.snapshotDir)).toEqual([]);
    const next = await get(t, bearer(TOKEN));
    expect(next.status).toBe(200);
    await next.arrayBuffer();
  });

  it("after a Snapshot fails (500 snapshot_failed, nothing sent), and the next one works", async () => {
    const t = withToken();
    const missing = join(t.snapshotDir, "gone");
    const broken = createApp({ config: t.config, db: t.db, now: () => t.clock.now, log: (l) => t.logs.push(l), snapshotDir: missing });
    const res = await broken.request("/backup/snapshot", { headers: bearer(TOKEN) });
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("snapshot_failed");
    expect(readdirSync(t.snapshotDir)).toEqual([]);
    const ok = await t.app.request("/backup/snapshot", { headers: bearer(TOKEN) });
    expect(ok.status).toBe(200);
    await ok.arrayBuffer();
  });
});

describe("logs", () => {
  it("carry method, path and status, never the token", async () => {
    const t = withToken();
    await (await get(t, bearer(TOKEN))).arrayBuffer();
    await get(t, bearer("wrong-token-value"));
    expect(t.logs.some((l) => l.startsWith("GET /backup/snapshot 200 "))).toBe(true);
    expect(t.logs.some((l) => l.startsWith("GET /backup/snapshot 401 "))).toBe(true);
    expect(t.logs.join("\n")).not.toContain(TOKEN);
    expect(t.logs.join("\n")).not.toContain("wrong-token-value");
  });
});

describe("operator backup-token", () => {
  it("prints a new token and the config line for its hash, which then opens the route; it stores nothing", async () => {
    const t = makeTestApp();
    const before = tableCounts(t.db.$client);
    const out = runOperator(["backup-token"], { db: t.db, config: t.config });
    const token = /^token: (\S+)$/m.exec(out)?.[1];
    const hash = /^BACKUP_TOKEN_SHA256=([0-9a-f]{64})$/m.exec(out)?.[1];
    expect(token).toBeTruthy();
    expect(hash).toBe(createHash("sha256").update(token!).digest("hex"));
    expect(tableCounts(t.db.$client)).toEqual(before);
    expect(runOperator(["backup-token"], { db: t.db, config: t.config })).not.toContain(token!);

    const config = loadConfig({ ...testEnv, BACKUP_TOKEN_SHA256: hash });
    const app = createApp({ config, db: t.db, log: () => {}, snapshotDir: scratch() });
    const res = await app.request("/backup/snapshot", { headers: bearer(token!) });
    expect(res.status).toBe(200);
    await res.arrayBuffer();
  });
});

/** Lets a stream's close handlers run. */
const settle = () => new Promise((r) => setTimeout(r, 20));
