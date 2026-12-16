import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { Browser, DAY, firstPerson, invitedPerson, makeTestApp, markDeactivated, newKey, personId, register } from "./harness";

async function world() {
  const t = makeTestApp();
  const avery = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
  const blake = await invitedPerson(t, avery.browser, t.riverside, "Blake");
  const caseyId = await personId(casey.browser);
  const issue = async () => (await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json()) as { id: string; token: string };
  return { t, avery, casey, blake, caseyId, issue };
}

describe("recovery links are visible to the issuer and the target", () => {
  it("both list the open link, without its token; a bystander does not", async () => {
    const { avery, casey, blake, caseyId, issue } = await world();
    const link = await issue();
    for (const who of [avery, casey]) {
      const list = await (await who.browser.get("/api/account/recovery-links")).json();
      expect(list).toEqual([{ id: link.id, personId: caseyId, displayName: "Casey", issuedBy: { id: expect.any(String), displayName: "Avery" }, expiresAt: expect.any(String) }]);
      expect(JSON.stringify(list)).not.toContain(link.token);
    }
    expect(await (await blake.browser.get("/api/account/recovery-links")).json()).toEqual([]);
  });

  it("the list leaves out links that are used, cancelled or expired", async () => {
    const { t, avery, casey, issue } = await world();
    const used = await issue();
    const cancelled = await issue();
    await issue();
    await register(new Browser(t.app), newKey(), { intent: "recovery", token: used.token });
    await avery.browser.delete(`/api/account/recovery-links/${cancelled.id}`);
    expect(await (await casey.browser.get("/api/account/recovery-links")).json()).toHaveLength(1);
    t.clock.now += 7 * DAY + 1;
    expect(await (await casey.browser.get("/api/account/recovery-links")).json()).toHaveLength(0);
  });

  it.each(["avery", "casey"] as const)("the %s can cancel it, and it then stops working", async (who) => {
    const w = await world();
    const link = await w.issue();
    expect((await w[who].browser.delete(`/api/account/recovery-links/${link.id}`)).status).toBe(200);
    expect((await register(new Browser(w.t.app), newKey(), { intent: "recovery", token: link.token })).status).toBe(410);
  });

  it("a bystander cannot cancel it", async () => {
    const { t, blake, issue } = await world();
    const link = await issue();
    expect((await blake.browser.delete(`/api/account/recovery-links/${link.id}`)).status).toBe(404);
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: link.token })).status).toBe(200);
  });

  it("cancelling by the id of the caller's own Invite is a 404, and the Invite stays pending", async () => {
    const { t, avery } = await world();
    const invite = await (await avery.browser.post("/api/account/invites", { partyId: t.riverside, displayName: "Pending" })).json();
    expect((await avery.browser.delete(`/api/account/recovery-links/${invite.id}`)).status).toBe(404);
    expect(await (await avery.browser.get("/api/account/invites")).json()).toHaveLength(1);
  });

  it("an operator link (no issuer) is listed to its target", async () => {
    const { t, casey, caseyId } = await world();
    createAuth({ db: t.db, config: t.config, now: () => t.clock.now }).accounts.operatorRecoveryLink(caseyId);
    expect(await (await casey.browser.get("/api/account/recovery-links")).json()).toEqual([expect.objectContaining({ personId: caseyId, issuedBy: null })]);
  });
});

describe("a passkey added through recovery says who issued the link", () => {
  it("the target's passkey list shows added by X via recovery; the original shows nothing", async () => {
    const { t, casey, issue } = await world();
    const link = await issue();
    const fresh = new Browser(t.app);
    await register(fresh, newKey(), { intent: "recovery", token: link.token }, "New phone");
    const list = await (await fresh.get("/api/account/passkeys")).json();
    const byName = Object.fromEntries(list.map((p: { name: string }) => [p.name, p]));
    expect(byName["New phone"].addedVia).toEqual({ kind: "recovery", by: { id: expect.any(String), displayName: "Avery" } });
    expect(byName["iPhone"].addedVia).toBeNull();
    expect((await (await casey.browser.get("/api/account/passkeys")).json()).find((p: { name: string }) => p.name === "New phone").addedVia.by.displayName).toBe("Avery");
  });

  it("an operator link shows as operator recovery, with no one named", async () => {
    const { t, caseyId } = await world();
    const { link } = createAuth({ db: t.db, config: t.config, now: () => t.clock.now }).accounts.operatorRecoveryLink(caseyId);
    const fresh = new Browser(t.app);
    await register(fresh, newKey(), { intent: "recovery", token: new URL(link).hash.slice("#token=".length) }, "Laptop");
    const list = await (await fresh.get("/api/account/passkeys")).json();
    expect(list.find((p: { name: string }) => p.name === "Laptop").addedVia).toEqual({ kind: "operator_recovery", by: null });
  });

  it("a passkey added while signed in shows no issuer", async () => {
    const { casey } = await world();
    const opts = await (await casey.browser.post("/api/auth/register/options", { intent: "addPasskey" })).json();
    await casey.browser.post("/api/auth/register/verify", { name: "Tablet", response: newKey().register(opts) });
    const list = await (await casey.browser.get("/api/account/passkeys")).json();
    expect(list.find((p: { name: string }) => p.name === "Tablet").addedVia).toBeNull();
  });
});

describe("a recovery link needs an active Person to land on", () => {
  it("is refused at options and at accept when the target is deactivated, other layers bypassed", async () => {
    const { t, caseyId, issue } = await world();
    const link = await issue();
    const b = new Browser(t.app);
    const opts = await b.post("/api/auth/register/options", { intent: "recovery", token: link.token });
    expect(opts.status).toBe(200);
    markDeactivated(t, caseyId);
    expect((await b.post("/api/auth/register/verify", { name: "x", response: newKey().register(await opts.json()) })).status).toBe(410);
    expect((await new Browser(t.app).post("/api/auth/register/options", { intent: "recovery", token: link.token })).status).toBe(410);
  });
});

describe("adding a passkey while signed in", () => {
  async function begin() {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const opts = await browser.post("/api/auth/register/options", { intent: "addPasskey" });
    return { t, browser, opts: await opts.json(), id: await personId(browser) };
  }

  it("is refused if the session was signed out between options and verify", async () => {
    const { browser, opts } = await begin();
    await browser.post("/api/auth/logout");
    const res = await browser.post("/api/auth/register/verify", { name: "Laptop", response: newKey().register(opts) });
    expect(res.status).toBe(401);
  });

  it("is refused for a deactivated Person even when the session row is still there", async () => {
    const { t, browser, opts, id } = await begin();
    markDeactivated(t, id);
    const res = await browser.post("/api/auth/register/verify", { name: "Laptop", response: newKey().register(opts) });
    expect(res.status).toBe(401);
    expect((t.db.$client.prepare("select count(*) as n from passkey").get() as { n: number }).n).toBe(1);
  });
});
