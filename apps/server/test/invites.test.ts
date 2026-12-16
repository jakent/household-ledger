import { describe, expect, it } from "vitest";
import { Browser, DAY, firstPerson, invitedPerson, makeTestApp, newKey, register, type TestApp } from "./harness";

async function makeInvite(t: TestApp, browser: Browser, body: Record<string, unknown> = {}) {
  const res = await browser.post("/api/account/invites", { partyId: t.hilltop, displayName: "Casey", ...body });
  return { res, invite: res.status === 201 ? await res.json() : undefined };
}

describe("Invites", () => {
  it("lets a signed-in Person invite a named new Person into any Party, valid for 7 days", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const { res, invite } = await makeInvite(t, browser);
    expect(res.status).toBe(201);
    expect(invite).toMatchObject({ displayName: "Casey", partyId: t.hilltop, expiresAt: new Date(t.clock.now + 7 * DAY).toISOString() });
    expect(invite.link).toBe(`https://ledger.example.test/join?token=${invite.token}`);
    const stored = t.db.$client.prepare("select token_hash from invite").all() as { token_hash: string }[];
    expect(stored[0]!.token_hash).not.toContain(invite.token);
  });

  it("refuses a Party outside the Household, and a blank name", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    expect((await makeInvite(t, browser, { partyId: "nope" })).res.status).toBe(404);
    expect((await makeInvite(t, browser, { displayName: " " })).res.status).toBe(400);
  });

  it("opening it creates the Person in that Party, with the invited name, signed in", async () => {
    const t = makeTestApp();
    const { browser: avery } = await firstPerson(t);
    const { browser } = await invitedPerson(t, avery, t.hilltop, "Casey");
    expect(await (await browser.get("/api/me")).json()).toMatchObject({
      person: { displayName: "Casey", partyId: t.hilltop, householdId: t.household.householdId },
    });
  });

  it("works once", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const { invite } = await makeInvite(t, browser);
    expect((await register(new Browser(t.app), newKey(), { intent: "invite", token: invite.token })).status).toBe(200);
    const again = await register(new Browser(t.app), newKey(), { intent: "invite", token: invite.token });
    expect(again.status).toBe(410);
    expect(await again.json()).toMatchObject({ code: "invite_unusable" });
  });

  it("is single use even when two devices finish at the same moment", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const { invite } = await makeInvite(t, browser);
    const [b1, b2] = [new Browser(t.app), new Browser(t.app)];
    const [k1, k2] = [newKey(), newKey()];
    const [o1, o2] = await Promise.all([b1.post("/api/auth/register/options", { intent: "invite", token: invite.token }), b2.post("/api/auth/register/options", { intent: "invite", token: invite.token })]);
    const [r1, r2] = await Promise.all([
      b1.post("/api/auth/register/verify", { name: "A", response: k1.register(await o1.json()) }),
      b2.post("/api/auth/register/verify", { name: "B", response: k2.register(await o2.json()) }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 410]);
    const people = t.db.$client.prepare("select count(*) as n from person").get() as { n: number };
    expect(people.n).toBe(2);
  });

  it("expires after 7 days", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const { invite } = await makeInvite(t, browser);
    t.clock.now += 7 * DAY + 1;
    expect((await register(new Browser(t.app), newKey(), { intent: "invite", token: invite.token })).status).toBe(410);
  });

  it("refuses an unknown token", async () => {
    const t = makeTestApp();
    await firstPerson(t);
    expect((await register(new Browser(t.app), newKey(), { intent: "invite", token: "nope" })).status).toBe(410);
  });

  it("lists the pending Invites I created, and cancels one", async () => {
    const t = makeTestApp();
    const { browser: avery } = await firstPerson(t);
    const used = await makeInvite(t, avery, { displayName: "Used" });
    const pending = await makeInvite(t, avery, { displayName: "Pending" });
    const cancelled = await makeInvite(t, avery, { displayName: "Cancelled" });
    await register(new Browser(t.app), newKey(), { intent: "invite", token: used.invite.token });
    expect((await avery.delete(`/api/account/invites/${cancelled.invite.id}`)).status).toBe(200);

    const list = await (await avery.get("/api/account/invites")).json();
    expect(list).toEqual([expect.objectContaining({ id: pending.invite.id, displayName: "Pending", partyId: t.hilltop })]);
    expect(JSON.stringify(list)).not.toContain(pending.invite.token);
    expect((await register(new Browser(t.app), newKey(), { intent: "invite", token: cancelled.invite.token })).status).toBe(410);
  });

  it("only lets the creator see and cancel their own Invites", async () => {
    const t = makeTestApp();
    const { browser: avery } = await firstPerson(t);
    const { browser: casey } = await invitedPerson(t, avery, t.hilltop, "Casey");
    const { invite } = await makeInvite(t, avery, { displayName: "Drew" });
    expect(await (await casey.get("/api/account/invites")).json()).toEqual([]);
    expect((await casey.delete(`/api/account/invites/${invite.id}`)).status).toBe(404);
    expect((await avery.delete(`/api/account/invites/${invite.id}`)).status).toBe(200);
  });

  it("will not touch another Person's device", async () => {
    const t = makeTestApp();
    const a = await firstPerson(t);
    const b = await invitedPerson(t, a.browser, t.hilltop, "Casey");
    const [theirs] = await (await b.browser.get("/api/account/devices")).json();
    expect((await a.browser.delete(`/api/account/devices/${theirs.id}`)).status).toBe(404);
    expect((await b.browser.get("/api/me")).status).toBe(200);
  });
});
