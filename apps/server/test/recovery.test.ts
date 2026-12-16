import { describe, expect, it } from "vitest";
import { Browser, DAY, firstPerson, invitedPerson, makeTestApp, newKey, register, signIn } from "./harness";

async function world() {
  const t = makeTestApp();
  const avery = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
  const caseyId = (await (await casey.browser.get("/api/me")).json()).person.id as string;
  return { t, avery, casey, caseyId };
}

describe("recovery links", () => {
  it("lets another Person issue one for someone who lost every passkey; it adds a passkey to the same Person", async () => {
    const { t, avery, casey, caseyId } = await world();
    const res = await avery.browser.post("/api/account/recovery-links", { personId: caseyId });
    expect(res.status).toBe(201);
    const link = await res.json();
    expect(link.link).toBe(`https://ledger.example.test/recover#token=${link.token}`);
    expect(link.expiresAt).toBe(new Date(t.clock.now + 7 * DAY).toISOString());

    const fresh = new Browser(t.app);
    const newPhone = newKey();
    expect((await register(fresh, newPhone, { intent: "recovery", token: link.token }, "New phone")).status).toBe(200);
    expect(await (await fresh.get("/api/me")).json()).toMatchObject({ person: { id: caseyId, displayName: "Casey" } });
    const names = (await (await fresh.get("/api/account/passkeys")).json()).map((p: { name: string }) => p.name).sort();
    expect(names).toEqual(["New phone", "iPhone"]);
    expect((await signIn(new Browser(t.app), newPhone)).status).toBe(200);
    expect((await casey.browser.get("/api/me")).status).toBe(200);
  });

  it("is single use and expires", async () => {
    const { t, avery, caseyId } = await world();
    const first = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: first.token })).status).toBe(200);
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: first.token })).status).toBe(410);
    const second = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    t.clock.now += 7 * DAY + 1;
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: second.token })).status).toBe(410);
  });

  it("is not an Invite: it cannot create a Person, and an Invite cannot add a passkey to one", async () => {
    const { t, avery, caseyId } = await world();
    const recovery = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    const invite = await (await avery.browser.post("/api/account/invites", { partyId: t.hilltop, displayName: "Drew" })).json();
    expect((await register(new Browser(t.app), newKey(), { intent: "invite", token: recovery.token })).status).toBe(410);
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: invite.token })).status).toBe(410);
  });

  it("is for another Person, not yourself, and not someone outside the Household", async () => {
    const { avery, casey, caseyId } = await world();
    const self = await casey.browser.post("/api/account/recovery-links", { personId: caseyId });
    expect(self.status).toBe(403);
    expect((await avery.browser.post("/api/account/recovery-links", { personId: "nobody" })).status).toBe(404);
  });
});
