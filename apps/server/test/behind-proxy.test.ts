import { describe, expect, it } from "vitest";
import { Browser, firstPerson, makeTestApp } from "./harness";

// Behind Caddy the app sees plain http from the proxy. It trusts only its configured ORIGIN
// (Origin check, WebAuthn, cookie Secure), never X-Forwarded-* or the request's own URL.
describe("behind a TLS-terminating reverse proxy", () => {
  it("sets Secure cookies from ORIGIN even though the request arrives as plain http", async () => {
    const t = makeTestApp();
    const browser = new Browser(t.app);
    expect((await browser.post("/api/auth/login/options")).status).toBe(200);
    expect(browser.lastCookies.length).toBeGreaterThan(0);
    for (const c of browser.lastCookies) expect(c).toMatch(/; Secure/i);
  });

  it("checks the Origin header against ORIGIN, whatever X-Forwarded-Host or -Proto claim", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const forged = { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" };
    const evil = await browser.fetch("/api/auth/logout", { method: "POST", json: {}, origin: "https://evil.example", headers: forged });
    expect(evil.status).toBe(403);
    const ok = await new Browser(t.app).fetch("/api/auth/login/options", { method: "POST", json: {}, headers: forged });
    expect(ok.status).toBe(200);
  });
});
