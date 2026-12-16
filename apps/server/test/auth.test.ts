import { describe, expect, it } from "vitest";
import { Browser, DAY, firstPerson, makeTestApp, newKey, register, SETUP_TOKEN, signIn } from "./harness";

describe("setup: the first Person", () => {
  it("answers /healthz without a session", async () => {
    const { app } = makeTestApp();
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("says only that setup is needed until a Person exists, and which Parties can be joined only to whoever holds the setup token", async () => {
    const t = makeTestApp();
    const browser = new Browser(t.app);
    expect(await (await browser.get("/api/auth/status")).json()).toEqual({ needsSetup: true });
    const wrong = await browser.fetch("/api/auth/status", { headers: { "x-setup-token": "not-the-token-not-the-token" } });
    expect(await wrong.json()).toEqual({ needsSetup: true });
    const right = await browser.fetch("/api/auth/status", { headers: { "x-setup-token": SETUP_TOKEN } });
    expect(await right.json()).toEqual({
      needsSetup: true,
      parties: [
        { id: t.hilltop, name: "Hilltop" },
        { id: t.riverside, name: "Riverside" },
      ],
    });
    await firstPerson(t);
    expect(await (await browser.fetch("/api/auth/status", { headers: { "x-setup-token": SETUP_TOKEN } })).json()).toEqual({ needsSetup: false });
  });

  it("registers the first Person into the chosen Party with the setup token, and signs them in", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t, "Avery");
    const me = await browser.get("/api/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      person: { displayName: "Avery", partyId: t.riverside, householdId: t.household.householdId },
      household: { name: "Test Household", timeZone: "America/New_York" },
    });
  });

  it("refuses a missing or wrong setup token", async () => {
    const t = makeTestApp();
    const browser = new Browser(t.app);
    const base = { intent: "setup", partyId: t.riverside, displayName: "Avery" };
    expect((await register(browser, newKey(), base)).status).toBe(403);
    expect((await register(browser, newKey(), { ...base, setupToken: "nope" })).status).toBe(403);
  });

  it("refuses a Party that is not in the Household", async () => {
    const t = makeTestApp();
    const res = await register(new Browser(t.app), newKey(), { intent: "setup", setupToken: SETUP_TOKEN, partyId: "nope", displayName: "Avery" });
    expect(res.status).toBe(404);
  });

  it("refuses setup once any Person exists, even with the right token", async () => {
    const t = makeTestApp();
    await firstPerson(t);
    const res = await register(new Browser(t.app), newKey(), { intent: "setup", setupToken: SETUP_TOKEN, partyId: t.hilltop, displayName: "Mallory" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "already_set_up" });
  });

  it("refuses setup when no SETUP_TOKEN is configured", async () => {
    const t = makeTestApp({ SETUP_TOKEN: undefined });
    const res = await register(new Browser(t.app), newKey(), { intent: "setup", setupToken: "", partyId: t.riverside, displayName: "Avery" });
    expect(res.status).toBe(403);
  });
});

describe("sessions", () => {
  it("sets an HttpOnly, Secure, SameSite=Lax cookie and stores only its hash", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const cookie = browser.lastCookies.find((c) => c.startsWith("hl_session="))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const token = browser.cookies.get("hl_session")!;
    const stored = t.db.$client.prepare("select token_hash from session").all() as { token_hash: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).not.toContain(token);
    expect(stored[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("signs in with a registered passkey on another device", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t, "Avery");
    const other = new Browser(t.app);
    expect((await other.get("/api/me")).status).toBe(401);
    expect((await signIn(other, key)).status).toBe(200);
    expect(await (await other.get("/api/me")).json()).toMatchObject({ person: { displayName: "Avery" } });
  });

  it("refuses a passkey the Household does not know", async () => {
    const t = makeTestApp();
    await firstPerson(t);
    expect((await signIn(new Browser(t.app), newKey())).status).toBe(401);
  });

  it("answers a sign-in challenge once", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    const browser = new Browser(t.app);
    const opts = await (await browser.post("/api/auth/login/options")).json();
    const response = key.login(opts);
    const challengeCookie = browser.cookies.get("hl_challenge")!;
    expect((await browser.post("/api/auth/login/verify", { response })).status).toBe(200);
    browser.cookies.set("hl_challenge", challengeCookie);
    expect((await browser.post("/api/auth/login/verify", { response })).status).toBe(401);
  });

  it("slides the expiry to 60 days after each use, with no absolute cap", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    for (let i = 0; i < 4; i++) {
      t.clock.now += 59 * DAY;
      expect((await browser.get("/api/me")).status).toBe(200);
    }
    t.clock.now += 61 * DAY;
    expect((await browser.get("/api/me")).status).toBe(401);
  });

  it("signs out this device only", async () => {
    const t = makeTestApp();
    const { browser, key } = await firstPerson(t);
    const phone = new Browser(t.app);
    await signIn(phone, key);
    expect((await browser.post("/api/auth/logout")).status).toBe(200);
    expect((await browser.get("/api/me")).status).toBe(401);
    expect((await phone.get("/api/me")).status).toBe(200);
  });

  it("logging out with no session is harmless", async () => {
    expect((await new Browser(makeTestApp().app).post("/api/auth/logout")).status).toBe(200);
  });
});
