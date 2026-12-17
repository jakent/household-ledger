import { describe, expect, it } from "vitest";
import { Browser, firstPerson, invitedPerson, makeTestApp, SETUP_TOKEN } from "./harness";

/** The account and passkey routes parse their bodies as the ledger routes do: JSON only (415), no unknown fields (400). */
async function world() {
  const t = makeTestApp();
  const { browser } = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, browser, t.hilltop, "Casey");
  const caseyId = (await (await casey.browser.get("/api/me")).json()).person.id as string;
  const [passkey] = await (await browser.get("/api/account/passkeys")).json();
  return { t, browser, caseyId, passkeyId: passkey.id as string };
}

type Case = { name: string; method: "POST" | "PATCH"; path: (w: Awaited<ReturnType<typeof world>>) => string; body: (w: Awaited<ReturnType<typeof world>>) => Record<string, unknown>; anonymous?: boolean };
const cases: Case[] = [
  { name: "rename a passkey", method: "PATCH", path: (w) => `/api/account/passkeys/${w.passkeyId}`, body: () => ({ name: "Renamed" }) },
  { name: "create an Invite", method: "POST", path: () => "/api/account/invites", body: (w) => ({ partyId: w.t.hilltop, displayName: "Drew" }) },
  { name: "create a recovery link", method: "POST", path: () => "/api/account/recovery-links", body: (w) => ({ personId: w.caseyId }) },
  { name: "create an agent token", method: "POST", path: () => "/api/account/agent-tokens", body: () => ({ name: "Claude phone" }) },
  { name: "begin registration (add a passkey)", method: "POST", path: () => "/api/auth/register/options", body: () => ({ intent: "addPasskey" }) },
  { name: "begin registration (setup)", method: "POST", path: () => "/api/auth/register/options", body: (w) => ({ intent: "setup", setupToken: SETUP_TOKEN, partyId: w.t.riverside, displayName: "Eve" }), anonymous: true },
  { name: "begin registration (invite)", method: "POST", path: () => "/api/auth/register/options", body: () => ({ intent: "invite", token: "x" }), anonymous: true },
  { name: "begin registration (recovery)", method: "POST", path: () => "/api/auth/register/options", body: () => ({ intent: "recovery", token: "x" }), anonymous: true },
  { name: "finish registration", method: "POST", path: () => "/api/auth/register/verify", body: () => ({ name: "iPhone", response: { id: "x" } }), anonymous: true },
  { name: "finish sign-in", method: "POST", path: () => "/api/auth/login/verify", body: () => ({ response: { id: "x" } }), anonymous: true },
];

describe.each(cases)("$name", (c) => {
  const send = (w: Awaited<ReturnType<typeof world>>, init: { json?: unknown; raw?: string; type?: string }) => {
    const b = c.anonymous ? new Browser(w.t.app) : w.browser;
    return b.fetch(c.path(w), { method: c.method, json: init.json, raw: init.raw, headers: init.type ? { "content-type": init.type } : undefined });
  };

  it.each(["text/plain", "text/plain; x=application/json", "application/x-www-form-urlencoded"])("refuses a body sent as %s with 415", async (type) => {
    const w = await world();
    const res = await send(w, { raw: JSON.stringify(c.body(w)), type });
    expect(res.status).toBe(415);
    expect((await res.json()).code).toBe("unsupported_media_type");
  });

  it("refuses an unknown field with 400 invalid_input", async () => {
    const w = await world();
    const res = await send(w, { json: { ...c.body(w), colour: "red" } });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_input");
  });

  it("refuses malformed JSON with 400 invalid_input", async () => {
    const w = await world();
    const res = await send(w, { raw: "{not json" });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_input");
  });
});

describe("a refused body changes nothing", () => {
  it("an Invite with an unknown field is not created", async () => {
    const w = await world();
    await w.browser.post("/api/account/invites", { partyId: w.t.hilltop, displayName: "Drew", colour: "red" });
    expect(await (await w.browser.get("/api/account/invites")).json()).toEqual([]);
  });
});
