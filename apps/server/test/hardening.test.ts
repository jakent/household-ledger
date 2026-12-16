import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Browser, firstPerson, makeTestApp } from "./harness";

describe("request size", () => {
  it("refuses an /api body over 64 KB with 413", async () => {
    const t = makeTestApp();
    const big = JSON.stringify({ pad: "x".repeat(64 * 1024) });
    const res = await t.app.request("/api/auth/login/options", { method: "POST", headers: { origin: t.config.origin, "content-type": "application/json", "content-length": String(big.length) }, body: big });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: "payload_too_large" });
  });

  it("refuses an oversized body that does not declare its length", async () => {
    const t = makeTestApp();
    const big = JSON.stringify({ pad: "x".repeat(64 * 1024) });
    const stream = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) });
    const res = await t.app.request("/api/auth/login/options", { method: "POST", headers: { origin: t.config.origin, "content-type": "application/json" }, body: stream, duplex: "half" } as RequestInit);
    expect(res.status).toBe(413);
  });

  it("still takes an ordinary body", async () => {
    const t = makeTestApp();
    expect((await new Browser(t.app).post("/api/auth/login/options", { pad: "x".repeat(1000) })).status).toBe(200);
  });
});

describe("the in-memory challenge store is capped", () => {
  it("keeps the newest 1,000 challenges and evicts the oldest", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    const first = new Browser(t.app);
    const firstOpts = await (await first.post("/api/auth/login/options")).json();
    let last = new Browser(t.app);
    let lastOpts = firstOpts;
    for (let i = 0; i < 1000; i++) {
      last = new Browser(t.app);
      lastOpts = await (await last.post("/api/auth/login/options")).json();
    }
    expect((await first.post("/api/auth/login/verify", { response: key.login(firstOpts) })).status).toBe(401);
    expect((await last.post("/api/auth/login/verify", { response: key.login(lastOpts) })).status).toBe(200);
  });
});

describe("security headers", () => {
  it("every response carries CSP, framing, sniffing and referrer protections", async () => {
    const t = makeTestApp();
    for (const path of ["/healthz", "/api/auth/status", "/api/me", "/nope"]) {
      const res = await t.app.request(path);
      expect(res.headers.get("content-security-policy"), path).toBe("default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      expect(res.headers.get("x-frame-options"), path).toBe("DENY");
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(res.headers.get("referrer-policy"), path).toBe("no-referrer");
    }
  });

  it("/api responses are never cached, errors included", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    for (const path of ["/api/auth/status", "/api/me", "/api/account/passkeys", "/api/nope"]) expect((await browser.get(path)).headers.get("cache-control"), path).toBe("no-store");
    expect((await new Browser(t.app).get("/api/me")).headers.get("cache-control")).toBe("no-store");
    expect((await browser.post("/api/auth/login/options")).headers.get("cache-control")).toBe("no-store");
  });
});

describe("static files", () => {
  function withWeb() {
    const dist = mkdtempSync(join(tmpdir(), "hl-web-"));
    mkdirSync(join(dist, "assets"));
    mkdirSync(join(dist, ".git"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>Ledger</title>");
    writeFileSync(join(dist, ".env"), "SECRET=1");
    writeFileSync(join(dist, ".git", "config"), "[core]");
    writeFileSync(join(dist, "assets", ".hidden"), "nope");
    writeFileSync(join(dist, "assets", "app.js"), "console.log(1)");
    return makeTestApp({ WEB_DIST: dist });
  }

  it.each(["/.env", "/.git/config", "/assets/.hidden", "/assets/%2ehidden", "/%2eenv"])("refuses %s with 404", async (path) => {
    const res = await withWeb().app.request(path);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toMatch(/SECRET|\[core\]|nope|<title>/);
  });

  it("still serves ordinary files", async () => {
    expect((await withWeb().app.request("/assets/app.js")).status).toBe(200);
  });
});
