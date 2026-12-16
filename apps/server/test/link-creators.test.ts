import { describe, expect, it } from "vitest";
import { Browser, deactivate, firstPerson, invitedPerson, makeTestApp, markDeactivated, newKey, personId, register } from "./harness";

async function world() {
  const t = makeTestApp();
  const avery = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
  return { t, avery, casey, averyId: await personId(avery.browser), caseyId: await personId(casey.browser) };
}
const newInvite = async (b: Browser, t: { hilltop: string }) => (await (await b.post("/api/account/invites", { partyId: t.hilltop, displayName: "Drew" })).json()) as { token: string };

describe("links die with the Person who made them", () => {
  it("an Invite is refused once its creator is deactivated", async () => {
    const { t, avery, averyId } = await world();
    const invite = await newInvite(avery.browser, t);
    deactivate(t, averyId);
    const res = await register(new Browser(t.app), newKey(), { intent: "invite", token: invite.token });
    expect(res.status).toBe(410);
  });

  it("a recovery link is refused once its issuer is deactivated", async () => {
    const { t, avery, caseyId, averyId } = await world();
    const link = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    deactivate(t, averyId);
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: link.token })).status).toBe(410);
  });

  it("the accept step itself refuses a deactivated creator (options step passed earlier)", async () => {
    const { t, avery, averyId } = await world();
    const invite = await newInvite(avery.browser, t);
    const b = new Browser(t.app);
    const opts = await b.post("/api/auth/register/options", { intent: "invite", token: invite.token });
    expect(opts.status).toBe(200);
    markDeactivated(t, averyId);
    const res = await b.post("/api/auth/register/verify", { name: "x", response: newKey().register(await opts.json()) });
    expect(res.status).toBe(410);
  });

  it("the options step refuses a deactivated creator with no other layer in the way", async () => {
    const { t, avery, averyId } = await world();
    const invite = await newInvite(avery.browser, t);
    markDeactivated(t, averyId);
    expect((await new Browser(t.app).post("/api/auth/register/options", { intent: "invite", token: invite.token })).status).toBe(410);
  });

  it("the recovery accept step refuses a deactivated issuer", async () => {
    const { t, avery, caseyId, averyId } = await world();
    const link = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    const b = new Browser(t.app);
    const opts = await b.post("/api/auth/register/options", { intent: "recovery", token: link.token });
    expect(opts.status).toBe(200);
    markDeactivated(t, averyId);
    expect((await b.post("/api/auth/register/verify", { name: "x", response: newKey().register(await opts.json()) })).status).toBe(410);
  });

  it("the recovery options step refuses a deactivated issuer with no other layer in the way", async () => {
    const { t, avery, caseyId, averyId } = await world();
    const link = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    markDeactivated(t, averyId);
    expect((await new Browser(t.app).post("/api/auth/register/options", { intent: "recovery", token: link.token })).status).toBe(410);
  });
});
