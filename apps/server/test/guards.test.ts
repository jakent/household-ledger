import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { Browser, DAY, deactivate, firstPerson, invitedPerson, makeTestApp, markDeactivated, newKey, personId, register, SETUP_TOKEN, signIn, type TestApp } from "./harness";

const MIN = 60 * 1000;
const bearer = (token: string) => new Request("https://ledger.example.test/mcp", { headers: { authorization: `Bearer ${token}` } });
const reactivate = (t: TestApp, id: string) => t.db.$client.prepare("update person set deactivated_at = null where id = ?").run(id);

describe("Origin check on every write verb", () => {
  async function setup() {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const [pk] = await (await browser.get("/api/account/passkeys")).json();
    return { t, browser, pk };
  }
  it.each([
    ["PATCH", "foreign Origin", "https://evil.example"],
    ["PATCH", "missing Origin", null],
    ["DELETE", "foreign Origin", "https://evil.example"],
    ["DELETE", "missing Origin", null],
  ] as const)("%s with a %s is refused", async (method, _label, origin) => {
    const { browser, pk } = await setup();
    const res = await browser.fetch(`/api/account/passkeys/${pk.id}`, { method, json: method === "PATCH" ? { name: "Hijacked" } : undefined, origin });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "not_permitted" });
    const [after] = await (await browser.get("/api/account/passkeys")).json();
    expect(after.name).toBe("iPhone");
  });
});

describe("signing out is server side", () => {
  it("a replayed old cookie is a 401", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const old = browser.cookies.get("hl_session")!;
    await browser.post("/api/auth/logout");
    const thief = new Browser(t.app);
    thief.cookies.set("hl_session", old);
    expect((await thief.get("/api/me")).status).toBe(401);
  });
});

describe("challenges", () => {
  it("cannot be replayed once used", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    const b = new Browser(t.app);
    const opts = await (await b.post("/api/auth/login/options")).json();
    const challenge = b.cookies.get("hl_challenge")!;
    expect((await b.post("/api/auth/login/verify", { response: key.login(opts) })).status).toBe(200);
    // A fresh, genuinely valid answer (higher counter) to the same challenge: only the challenge's single use can refuse it.
    b.cookies.set("hl_challenge", challenge);
    expect((await b.post("/api/auth/login/verify", { response: key.login(opts) })).status).toBe(401);
  });

  it("expire after 5 minutes", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    const b = new Browser(t.app);
    const opts = await (await b.post("/api/auth/login/options")).json();
    t.clock.now += 5 * MIN + 1;
    expect((await b.post("/api/auth/login/verify", { response: key.login(opts) })).status).toBe(401);
  });

  it("are still good at exactly 5 minutes", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    const b = new Browser(t.app);
    const opts = await (await b.post("/api/auth/login/options")).json();
    t.clock.now += 5 * MIN;
    expect((await b.post("/api/auth/login/verify", { response: key.login(opts) })).status).toBe(200);
  });

  it("a registration challenge cannot answer a sign-in", async () => {
    const t = makeTestApp();
    const { browser, key } = await firstPerson(t);
    const opts = await (await browser.post("/api/auth/register/options", { intent: "addPasskey" })).json();
    const res = await browser.post("/api/auth/login/verify", { response: key.login(opts) });
    expect(res.status).toBe(401);
  });

  it("a sign-in challenge cannot answer a registration", async () => {
    const t = makeTestApp();
    const b = new Browser(t.app);
    const opts = await (await b.post("/api/auth/login/options")).json();
    const res = await b.post("/api/auth/register/verify", { name: "x", response: newKey().register({ challenge: opts.challenge, user: { id: "x" } }) });
    expect(res.status).toBe(400);
  });
});

describe("user verification is required", () => {
  it("sign-in with the UV flag clear is refused", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    key.userVerified = false;
    expect((await signIn(new Browser(t.app), key)).status).toBe(401);
  });

  it("registration with the UV flag clear is refused", async () => {
    const t = makeTestApp();
    const key = newKey();
    key.userVerified = false;
    const res = await register(new Browser(t.app), key, { intent: "setup", setupToken: SETUP_TOKEN, partyId: t.riverside, displayName: "Avery" });
    expect(res.status).toBe(400);
    expect((t.db.$client.prepare("select count(*) as n from person").get() as { n: number }).n).toBe(0);
  });
});

describe("the sign counter", () => {
  it("a cloned authenticator replaying an older counter is refused", async () => {
    const t = makeTestApp();
    const { key } = await firstPerson(t);
    expect((await signIn(new Browser(t.app), key)).status).toBe(200);
    expect((await signIn(new Browser(t.app), key)).status).toBe(200);
    key.rewindCounterTo(1); // the replay carries 2, below the stored 3
    expect((await signIn(new Browser(t.app), key)).status).toBe(401);
  });
});

describe("concurrency", () => {
  it("two simultaneous recovery accepts: exactly one wins", async () => {
    const t = makeTestApp();
    const avery = await firstPerson(t);
    const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
    const link = await (await avery.browser.post("/api/account/recovery-links", { personId: await personId(casey.browser) })).json();
    const [b1, b2] = [new Browser(t.app), new Browser(t.app)];
    const [o1, o2] = await Promise.all([b1.post("/api/auth/register/options", { intent: "recovery", token: link.token }), b2.post("/api/auth/register/options", { intent: "recovery", token: link.token })]);
    const [r1, r2] = await Promise.all([
      b1.post("/api/auth/register/verify", { name: "A", response: newKey().register(await o1.json()) }),
      b2.post("/api/auth/register/verify", { name: "B", response: newKey().register(await o2.json()) }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 410]);
    expect((t.db.$client.prepare("select count(*) as n from passkey").get() as { n: number }).n).toBe(3);
  });

  it("setup race: two options, two verifies, exactly one first Person", async () => {
    const t = makeTestApp();
    const [b1, b2] = [new Browser(t.app), new Browser(t.app)];
    const intent = (name: string) => ({ intent: "setup", setupToken: SETUP_TOKEN, partyId: t.riverside, displayName: name });
    const [o1, o2] = await Promise.all([b1.post("/api/auth/register/options", intent("Avery")), b2.post("/api/auth/register/options", intent("Blake"))]);
    const [r1, r2] = await Promise.all([
      b1.post("/api/auth/register/verify", { name: "A", response: newKey().register(await o1.json()) }),
      b2.post("/api/auth/register/verify", { name: "B", response: newKey().register(await o2.json()) }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect((t.db.$client.prepare("select count(*) as n from person").get() as { n: number }).n).toBe(1);
  });
});

describe("deactivation, one layer at a time", () => {
  async function world() {
    const t = makeTestApp();
    const avery = await firstPerson(t, "Avery");
    const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
    return { t, avery, casey, caseyId: await personId(casey.browser), averyId: await personId(avery.browser) };
  }

  it("the session check alone: a deactivated Person's live session is a 401", async () => {
    const { t, casey, caseyId } = await world();
    markDeactivated(t, caseyId);
    expect((await casey.browser.get("/api/me")).status).toBe(401);
  });

  it("sessions are deleted (Person reactivated by hand to isolate the layer)", async () => {
    const { t, casey, caseyId } = await world();
    deactivate(t, caseyId);
    reactivate(t, caseyId);
    expect((await casey.browser.get("/api/me")).status).toBe(401);
  });

  it("passkeys are deleted", async () => {
    const { t, casey, caseyId } = await world();
    deactivate(t, caseyId);
    reactivate(t, caseyId);
    expect((await signIn(new Browser(t.app), casey.key)).status).toBe(401);
    expect((t.db.$client.prepare("select count(*) as n from passkey where person_id = ?").get(caseyId) as { n: number }).n).toBe(0);
  });

  it("sign-in's own deactivated check, passkey rows left in place", async () => {
    const { t, casey, caseyId } = await world();
    markDeactivated(t, caseyId);
    expect((await signIn(new Browser(t.app), casey.key)).status).toBe(401);
  });

  it("agent tokens are revoked", async () => {
    const { t, casey, caseyId } = await world();
    const { token } = await (await casey.browser.post("/api/account/agent-tokens", { name: "bot" })).json();
    const auth = createAuth({ db: t.db, config: t.config, now: () => t.clock.now });
    expect(auth.identity.authenticateAgent(bearer(token))).not.toBeNull();
    deactivate(t, caseyId);
    reactivate(t, caseyId);
    expect(auth.identity.authenticateAgent(bearer(token))).toBeNull();
  });

  it("an agent token's own deactivated check, token left unrevoked", async () => {
    const { t, casey, caseyId } = await world();
    const { token } = await (await casey.browser.post("/api/account/agent-tokens", { name: "bot" })).json();
    markDeactivated(t, caseyId);
    expect(createAuth({ db: t.db, config: t.config, now: () => t.clock.now }).identity.authenticateAgent(bearer(token))).toBeNull();
  });

  it("links bound to the Person are cancelled (a 7-day recovery link, Person reactivated)", async () => {
    const { t, avery, caseyId } = await world();
    const link = await (await avery.browser.post("/api/account/recovery-links", { personId: caseyId })).json();
    deactivate(t, caseyId);
    reactivate(t, caseyId);
    expect((await register(new Browser(t.app), newKey(), { intent: "recovery", token: link.token })).status).toBe(410);
  });

  it("links the Person created are cancelled (a 7-day Invite, creator reactivated)", async () => {
    const { t, casey, caseyId } = await world();
    const invite = await (await casey.browser.post("/api/account/invites", { partyId: t.hilltop, displayName: "Drew" })).json();
    deactivate(t, caseyId);
    reactivate(t, caseyId);
    expect((await register(new Browser(t.app), newKey(), { intent: "invite", token: invite.token })).status).toBe(410);
  });
});

describe("Invite expiry is checked when it is accepted", () => {
  it("and already when options are asked for", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const invite = await (await browser.post("/api/account/invites", { partyId: t.hilltop, displayName: "Casey" })).json();
    t.clock.now += 7 * DAY + 1;
    expect((await new Browser(t.app).post("/api/auth/register/options", { intent: "invite", token: invite.token })).status).toBe(410);
  });

  it("options before expiry, verify after: refused", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const invite = await (await browser.post("/api/account/invites", { partyId: t.hilltop, displayName: "Casey" })).json();
    const b = new Browser(t.app);
    t.clock.now += 7 * DAY - MIN; // inside the link's life, so options are offered
    const opts = await b.post("/api/auth/register/options", { intent: "invite", token: invite.token });
    expect(opts.status).toBe(200);
    t.clock.now += MIN + 1; // past it, but inside the challenge's 5 minutes
    expect((await b.post("/api/auth/register/verify", { name: "x", response: newKey().register(await opts.json()) })).status).toBe(410);
  });
  it("the same for a recovery link", async () => {
    const t = makeTestApp();
    const avery = await firstPerson(t);
    const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
    const link = await (await avery.browser.post("/api/account/recovery-links", { personId: await personId(casey.browser) })).json();
    const b = new Browser(t.app);
    t.clock.now += 7 * DAY - MIN;
    const opts = await b.post("/api/auth/register/options", { intent: "recovery", token: link.token });
    expect(opts.status).toBe(200);
    t.clock.now += MIN + 1;
    expect((await b.post("/api/auth/register/verify", { name: "x", response: newKey().register(await opts.json()) })).status).toBe(410);
  });
});
