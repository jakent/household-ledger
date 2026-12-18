import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Browser, firstPerson, invitedPerson, makeTestApp } from "./harness";

describe("request log", () => {
  it("records method, path, status and timing, and nothing else", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    t.logs.length = 0;
    await browser.get("/api/me?secret=querystring");
    await browser.post("/api/auth/logout", { secret: "body" });
    expect(t.logs).toHaveLength(2);
    expect(t.logs[0]).toMatch(/^GET \/api\/me 200 \d+ms$/);
    expect(t.logs[1]).toMatch(/^POST \/api\/auth\/logout 200 \d+ms$/);
    const everything = t.logs.join("\n");
    expect(everything).not.toMatch(/secret|querystring|body|hl_session/);
  });
});

describe("errors", () => {
  it("answers an unknown API route 401 anonymously and a JSON 404 when signed in", async () => {
    const t = makeTestApp();
    const anon = new Browser(t.app);
    expect((await anon.get("/api/nope")).status).toBe(401);
    const { browser } = await firstPerson(t);
    const res = await browser.get("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_found" });
  });

  it("answers an unexpected failure as a bare 500 and logs only its kind", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    t.db.$client.close();
    const res = await browser.get("/api/me");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ code: "internal", message: "Something went wrong.", details: {} });
    expect(t.logs.join("\n")).not.toMatch(/not open|sqlite/i);
  });

  it("answers malformed JSON as invalid_input", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const res = await browser.patch("/api/account/passkeys/x", { name: 5 });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });
});

describe("the household", () => {
  it("lists the Parties and People of the signed-in Person's Household, for choosing whom to recover", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t, "Avery");
    await invitedPerson(t, browser, t.hilltop, "Casey");
    const h = await (await browser.get("/api/account/household")).json();
    const byName = Object.fromEntries(h.parties.map((p: { name: string; people: { displayName: string }[] }) => [p.name, p.people.map((x) => x.displayName)]));
    expect(byName).toEqual({ Riverside: ["Avery"], Hilltop: ["Casey"] });
    expect(h.parties[0].people[0]).toHaveProperty("id");
  });
});

describe("the web app", () => {
  function withWeb() {
    const dist = mkdtempSync(join(tmpdir(), "hl-web-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>Ledger</title>");
    writeFileSync(join(dist, "assets", "app.js"), "console.log(1)");
    writeFileSync(join(dist, "manifest.webmanifest"), "{}");
    writeFileSync(join(dist, "assets", "big.js"), BIG_JS);
    return { ...makeTestApp({ WEB_DIST: dist }), dist };
  }
  const BIG_JS = "console.log('a ledger');\n".repeat(2000);

  it("answers a check with 304 and no body when nothing changed since the last build, and the new file when it did", async () => {
    const { app, dist } = withWeb();
    for (const path of ["/", "/activity", "/manifest.webmanifest"]) {
      const first = await app.request(path);
      const tag = first.headers.get("etag");
      expect(tag, path).toBeTruthy();
      const again = await app.request(path, { headers: { "If-None-Match": tag! } });
      expect(again.status, path).toBe(304);
      expect(await again.text(), path).toBe("");
      expect(again.headers.get("cache-control"), path).toBe("no-cache");
    }
    const tag = (await app.request("/manifest.webmanifest")).headers.get("etag")!;
    writeFileSync(join(dist, "manifest.webmanifest"), '{"name":"changed"}');
    const changed = await app.request("/manifest.webmanifest", { headers: { "If-None-Match": tag } });
    expect(changed.status).toBe(200);
    expect(await changed.text()).toContain("changed");
  });

  it("compresses the app's files for a browser that accepts it, and sends them as they are to one that does not", async () => {
    const { app } = withWeb();
    const zipped = await app.request("/assets/big.js", { headers: { "Accept-Encoding": "gzip, deflate, br" } });
    expect(zipped.headers.get("content-encoding")).toBe("gzip");
    expect(zipped.headers.get("vary")).toMatch(/Accept-Encoding/);
    expect(zipped.headers.get("cache-control")).toMatch(/immutable/);
    const bytes = new Uint8Array(await zipped.arrayBuffer());
    expect(bytes.length).toBeLessThan(BIG_JS.length / 10);
    expect(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()).toBe(BIG_JS);

    const plain = await app.request("/assets/big.js");
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.text()).toBe(BIG_JS);
  });

  it("serves built files, and index.html for any client-side route", async () => {
    const { app } = withWeb();
    expect(await (await app.request("/")).text()).toContain("<title>Ledger</title>");
    const asset = await app.request("/assets/app.js");
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toMatch(/immutable/);
    const deep = await app.request("/settings/account");
    expect(deep.status).toBe(200);
    expect(await deep.text()).toContain("<title>Ledger</title>");
    expect((await app.request("/join#token=abc")).status).toBe(200);
  });

  it("makes the browser check for a new release every time it opens the app: index.html at / too, which is where the home screen app starts", async () => {
    const { app } = withWeb();
    for (const path of ["/", "/index.html", "/activity", "/join"]) {
      const res = await app.request(path);
      expect(await res.text(), path).toContain("<title>Ledger</title>");
      expect(res.headers.get("cache-control"), path).toBe("no-cache");
    }
  });

  it("makes the browser check the manifest and icons too, so a changed name or icon is picked up; only hashed assets are kept for good", async () => {
    const { app } = withWeb();
    expect((await app.request("/manifest.webmanifest")).headers.get("cache-control")).toBe("no-cache");
    expect((await app.request("/assets/app.js")).headers.get("cache-control")).toMatch(/immutable/);
  });

  it("does not let the fallback swallow the API or health check", async () => {
    const { app } = withWeb();
    expect((await app.request("/healthz")).headers.get("content-type")).toMatch(/json/);
    expect((await app.request("/api/me")).status).toBe(401);
    expect((await app.request("/api/auth/status")).headers.get("content-type")).toMatch(/json/);
  });

  it("serves nothing when no build is configured", async () => {
    expect((await makeTestApp().app.request("/")).status).toBe(404);
  });
});
