import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { Browser, firstPerson, invitedPerson, makeTestApp, privateRoutes, secondHousehold, type TestApp } from "./harness";

/**
 * Household isolation over HTTP (docs/spec/auth.md § Rules the code enforces).
 *
 * Every private route needs an entry in CASES: a function that calls it as a
 * Person of a second Household, aimed at the first Household's ids, and checks
 * it neither reveals nor changes them. Adding a route without a case fails
 * "every private route has an isolation case". M2b adds its ledger routes here.
 */
interface World {
  t: TestApp;
  /** Household A, which the intruder targets. */
  a: { browser: Browser; personId: string; partyId: string; deviceId: string; passkeyId: string; agentTokenId: string; inviteId: string; inviteToken: string; recoveryLinkId: string };
  /** A Person of Household B, signed in. */
  intruder: Browser;
}

async function world(): Promise<World> {
  const t = makeTestApp();
  const { browser } = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, browser, t.hilltop, "Casey");
  const me = await (await browser.get("/api/me")).json();
  const [device] = await (await browser.get("/api/account/devices")).json();
  const [passkey] = await (await browser.get("/api/account/passkeys")).json();
  const token = await (await browser.post("/api/account/agent-tokens", { name: "Claude" })).json();
  const invite = await (await browser.post("/api/account/invites", { partyId: t.riverside, displayName: "Pending" })).json();
  const caseyId = (await (await casey.browser.get("/api/me")).json()).person.id;
  const recovery = await (await browser.post("/api/account/recovery-links", { personId: caseyId })).json();
  const intruder = await secondHousehold(t);
  return { t, a: { browser, personId: me.person.id, partyId: t.riverside, deviceId: device.id, passkeyId: passkey.id, agentTokenId: token.id, inviteId: invite.id, inviteToken: invite.token, recoveryLinkId: recovery.id }, intruder };
}

const notFound = async (res: Response) => expect(res.status).toBe(404);
const stillWorks = async (w: World) => {
  expect((await w.a.browser.get("/api/me")).status).toBe(200);
  expect(await (await w.a.browser.get("/api/account/passkeys")).json()).toHaveLength(1);
};

const CASES: Record<string, (w: World) => Promise<void>> = {
  "GET /api/me": async (w) => {
    const me = await (await w.intruder.get("/api/me")).json();
    expect(me.person.id).not.toBe(w.a.personId);
    expect(me.household.name).toBe("Other Household");
  },
  "GET /api/account/household": async (w) => {
    const h = await (await w.intruder.get("/api/account/household")).json();
    expect(JSON.stringify(h)).not.toMatch(/Avery|Casey|Riverside|Hilltop/);
  },
  "GET /api/account/devices": async (w) => {
    expect(JSON.stringify(await (await w.intruder.get("/api/account/devices")).json())).not.toContain(w.a.deviceId);
  },
  "DELETE /api/account/devices/:id": async (w) => {
    await notFound(await w.intruder.delete(`/api/account/devices/${w.a.deviceId}`));
    await stillWorks(w);
  },
  "GET /api/account/passkeys": async (w) => {
    expect(JSON.stringify(await (await w.intruder.get("/api/account/passkeys")).json())).not.toContain(w.a.passkeyId);
  },
  "PATCH /api/account/passkeys/:id": async (w) => {
    await notFound(await w.intruder.patch(`/api/account/passkeys/${w.a.passkeyId}`, { name: "hijacked" }));
    expect((await (await w.a.browser.get("/api/account/passkeys")).json())[0].name).not.toBe("hijacked");
  },
  "DELETE /api/account/passkeys/:id": async (w) => {
    await notFound(await w.intruder.delete(`/api/account/passkeys/${w.a.passkeyId}`));
    await stillWorks(w);
  },
  "GET /api/account/agent-tokens": async (w) => {
    expect(JSON.stringify(await (await w.intruder.get("/api/account/agent-tokens")).json())).not.toContain(w.a.agentTokenId);
  },
  "POST /api/account/agent-tokens": async (w) => {
    const made = await (await w.intruder.post("/api/account/agent-tokens", { name: "mine" })).json();
    const auth = createAuth({ db: w.t.db, config: w.t.config, now: () => w.t.clock.now });
    const who = auth.identity.authenticateAgent(new Request("https://x.test", { headers: { authorization: `Bearer ${made.token}` } }));
    expect(who?.person.householdId).not.toBe(w.t.household.householdId);
  },
  "DELETE /api/account/agent-tokens/:id": async (w) => {
    await notFound(await w.intruder.delete(`/api/account/agent-tokens/${w.a.agentTokenId}`));
    const [row] = await (await w.a.browser.get("/api/account/agent-tokens")).json();
    expect(row.revokedAt).toBeNull();
  },
  "GET /api/account/invites": async (w) => {
    expect(JSON.stringify(await (await w.intruder.get("/api/account/invites")).json())).not.toContain(w.a.inviteId);
  },
  "POST /api/account/invites": async (w) => {
    await notFound(await w.intruder.post("/api/account/invites", { partyId: w.a.partyId, displayName: "Sneak" }));
  },
  "DELETE /api/account/invites/:id": async (w) => {
    await notFound(await w.intruder.delete(`/api/account/invites/${w.a.inviteId}`));
    expect(await (await w.a.browser.get("/api/account/invites")).json()).toHaveLength(1);
  },
  "GET /api/account/recovery-links": async (w) => {
    expect(await (await w.intruder.get("/api/account/recovery-links")).json()).toEqual([]);
  },
  "DELETE /api/account/recovery-links/:id": async (w) => {
    await notFound(await w.intruder.delete(`/api/account/recovery-links/${w.a.recoveryLinkId}`));
    expect(await (await w.a.browser.get("/api/account/recovery-links")).json()).toHaveLength(1);
  },
  "POST /api/account/recovery-links": async (w) => {
    await notFound(await w.intruder.post("/api/account/recovery-links", { personId: w.a.personId }));
  },
};

describe("Household isolation over HTTP", () => {
  it("every private route has an isolation case", () => {
    expect(privateRoutes().filter((r) => !(r in CASES))).toEqual([]);
    expect(Object.keys(CASES).filter((r) => !privateRoutes().includes(r))).toEqual([]);
  });

  it.each(Object.keys(CASES))("%s, as a Person of another Household", async (route) => {
    await CASES[route]!(await world());
  });
});
