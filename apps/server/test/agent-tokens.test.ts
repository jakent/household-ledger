import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { DAY, firstPerson, invitedPerson, makeTestApp } from "./harness";

const bearer = (token: string | undefined) => new Request("https://ledger.example.test/mcp", { headers: token ? { authorization: `Bearer ${token}` } : {} });

async function world() {
  const t = makeTestApp();
  const { browser } = await firstPerson(t, "Avery");
  const auth = createAuth({ db: t.db, config: t.config, now: () => t.clock.now });
  const created = await (await browser.post("/api/account/agent-tokens", { name: "Claude on phone" })).json();
  return { t, browser, auth, created };
}

describe("agent tokens", () => {
  it("are created with a name, shown once, and stored only as a hash", async () => {
    const { t, browser, created } = await world();
    expect(created).toMatchObject({ name: "Claude on phone", token: expect.any(String) });
    const list = await (await browser.get("/api/account/agent-tokens")).json();
    expect(list).toEqual([{ id: created.id, name: "Claude on phone", createdAt: expect.any(String), lastUsedAt: null, revokedAt: null }]);
    expect(JSON.stringify(list)).not.toContain(created.token);
    const row = t.db.$client.prepare("select token_hash from agent_token").get() as { token_hash: string };
    expect(row.token_hash).not.toContain(created.token);
  });

  it("authenticate an agent as the Person who made the token, under the token's name", async () => {
    const { auth, created, browser } = await world();
    const me = await (await browser.get("/api/me")).json();
    expect(auth.identity.authenticateAgent(bearer(created.token))).toEqual({ person: expect.objectContaining({ id: me.person.id, householdId: me.person.householdId }), agentName: "Claude on phone" });
  });

  it("do not authenticate without, or with the wrong, token", async () => {
    const { auth } = await world();
    expect(auth.identity.authenticateAgent(bearer(undefined))).toBeNull();
    expect(auth.identity.authenticateAgent(bearer("wrong"))).toBeNull();
    expect(auth.identity.authenticateAgent(new Request("https://x.test", { headers: { authorization: "Basic abc" } }))).toBeNull();
  });

  it("record when they were last used", async () => {
    const { t, auth, created, browser } = await world();
    t.clock.now += 3 * DAY;
    auth.identity.authenticateAgent(bearer(created.token));
    const [row] = await (await browser.get("/api/account/agent-tokens")).json();
    expect(row.lastUsedAt).toBe(new Date(t.clock.now).toISOString());
  });

  it("have no expiry, and revoking one stops it at once", async () => {
    const { t, auth, created, browser } = await world();
    // Stays within the cookie library's 400-days-from-the-real-clock cap on the test browser's session cookie.
    for (let i = 0; i < 6; i++) {
      t.clock.now += 50 * DAY;
      await browser.get("/api/me"); // keeps the browser's own session alive; the token needs no such thing
    }
    expect(auth.identity.authenticateAgent(bearer(created.token))).not.toBeNull();
    expect((await browser.delete(`/api/account/agent-tokens/${created.id}`)).status).toBe(200);
    expect(auth.identity.authenticateAgent(bearer(created.token))).toBeNull();
    const [row] = await (await browser.get("/api/account/agent-tokens")).json();
    expect(row.revokedAt).not.toBeNull();
  });

  it("can only be listed and revoked by their owner", async () => {
    const { t, browser, created } = await world();
    const { browser: casey } = await invitedPerson(t, browser, t.hilltop, "Casey");
    expect(await (await casey.get("/api/account/agent-tokens")).json()).toEqual([]);
    expect((await casey.delete(`/api/account/agent-tokens/${created.id}`)).status).toBe(404);
  });

  it("need a name", async () => {
    const { browser } = await world();
    expect((await browser.post("/api/account/agent-tokens", { name: " " })).status).toBe(400);
  });
});
