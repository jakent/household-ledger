import { describe, expect, it } from "vitest";
import { Browser, DAY, firstPerson, invitedPerson, makeTestApp, newKey, register, signIn } from "./harness";

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

describe("cross-site writes", () => {
  it("refuses a write from another origin, and one with no Origin, on a cookie session", async () => {
    const { browser } = await firstPerson(makeTestApp());
    expect((await browser.fetch("/api/auth/logout", { method: "POST", origin: "https://evil.example.test" })).status).toBe(403);
    const { app } = makeTestApp();
    expect((await app.request("/api/auth/register/options", { method: "POST", body: "{}" })).status).toBe(403);
  });
});

describe("devices (sessions)", () => {
  it("lists each device labelled with the passkey's name and the browser and OS, marking this one", async () => {
    const t = makeTestApp();
    const { browser, key } = await firstPerson(t);
    const mac = new Browser(t.app, CHROME_MAC);
    await signIn(mac, key);
    const devices = await (await mac.get("/api/account/devices")).json();
    expect(devices.map((d: { label: string; current: boolean }) => [d.label, d.current]).sort()).toEqual([
      ["iPhone · Chrome on macOS", true],
      ["iPhone · Safari on iOS", false],
    ]);
    expect(devices[0]).toEqual(expect.objectContaining({ id: expect.any(String), createdAt: expect.any(String), lastUsedAt: expect.any(String) }));
    expect(browser).toBeDefined();
  });

  it("signs out any one device", async () => {
    const t = makeTestApp();
    const { browser, key } = await firstPerson(t);
    const mac = new Browser(t.app, CHROME_MAC);
    await signIn(mac, key);
    const devices = await (await mac.get("/api/account/devices")).json();
    const phone = devices.find((d: { current: boolean }) => !d.current);
    expect((await mac.delete(`/api/account/devices/${phone.id}`)).status).toBe(200);
    expect((await browser.get("/api/me")).status).toBe(401);
    expect((await mac.get("/api/me")).status).toBe(200);
  });

  it("does not list expired sessions", async () => {
    const t = makeTestApp();
    const { browser, key } = await firstPerson(t);
    t.clock.now += 30 * DAY;
    const mac = new Browser(t.app, CHROME_MAC);
    await signIn(mac, key);
    t.clock.now += 40 * DAY;
    expect(await (await mac.get("/api/account/devices")).json()).toHaveLength(1);
    expect((await browser.get("/api/me")).status).toBe(401);
  });
});

describe("passkeys", () => {
  async function addPasskey(browser: Browser, name: string) {
    const key = newKey();
    const res = await register(browser, key, { intent: "addPasskey" }, name);
    return { key, res };
  }

  it("lists them, marking the one this device signed in with", async () => {
    const { browser } = await firstPerson(makeTestApp());
    const list = await (await browser.get("/api/account/passkeys")).json();
    expect(list).toEqual([expect.objectContaining({ name: "iPhone", current: true, lastUsedAt: null })]);
  });

  it("adds another passkey for a signed-in Person without starting a new session", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    t.clock.now += 1000;
    const before = browser.cookies.get("hl_session");
    const { key, res } = await addPasskey(browser, "Laptop");
    expect(res.status).toBe(200);
    expect(browser.cookies.get("hl_session")).toBe(before); // the same session, not a new one
    const list = await (await browser.get("/api/account/passkeys")).json();
    expect(list.map((p: { name: string }) => p.name)).toEqual(["iPhone", "Laptop"]);
    expect((await signIn(new Browser(t.app), key)).status).toBe(200);
  });

  it("will not add a passkey with no session", async () => {
    const { app } = makeTestApp();
    expect((await addPasskey(new Browser(app), "Laptop")).res.status).toBe(401);
  });

  it("renames a passkey", async () => {
    const { browser } = await firstPerson(makeTestApp());
    const [p] = await (await browser.get("/api/account/passkeys")).json();
    expect((await browser.patch(`/api/account/passkeys/${p.id}`, { name: "Work phone" })).status).toBe(200);
    expect((await (await browser.get("/api/account/passkeys")).json())[0].name).toBe("Work phone");
    expect((await browser.patch(`/api/account/passkeys/${p.id}`, { name: "  " })).status).toBe(400);
    expect((await browser.patch("/api/account/passkeys/nope", { name: "x" })).status).toBe(404);
  });

  it("will not remove the last passkey", async () => {
    const { browser } = await firstPerson(makeTestApp());
    const [p] = await (await browser.get("/api/account/passkeys")).json();
    const res = await browser.delete(`/api/account/passkeys/${p.id}`);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "last_passkey" });
  });

  it("removing a passkey ends the sessions it signed in, and it can no longer sign in", async () => {
    const t = makeTestApp();
    const { browser, key } = await firstPerson(t);
    t.clock.now += 1000;
    const { key: laptop } = await addPasskey(browser, "Laptop");
    const laptopBrowser = new Browser(t.app, CHROME_MAC);
    await signIn(laptopBrowser, laptop);
    const [phonePasskey] = await (await laptopBrowser.get("/api/account/passkeys")).json();
    expect((await laptopBrowser.delete(`/api/account/passkeys/${phonePasskey.id}`)).status).toBe(200);
    expect((await browser.get("/api/me")).status).toBe(401);
    expect((await laptopBrowser.get("/api/me")).status).toBe(200);
    expect((await signIn(new Browser(t.app), key)).status).toBe(401);
  });

  it("removing the passkey this device used signs this device out", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    await addPasskey(browser, "Laptop");
    const mine = (await (await browser.get("/api/account/passkeys")).json()).find((p: { current: boolean }) => p.current);
    expect((await browser.delete(`/api/account/passkeys/${mine.id}`)).status).toBe(200);
    expect((await browser.get("/api/me")).status).toBe(401);
  });
});
