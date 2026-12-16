import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { loadConfig } from "../src/config";
import { openDb } from "../src/db/client";
import { runOperator } from "../src/operator";
import { LedgerError } from "../src/errors";
import { Browser, DAY, newKey, register, signIn, SETUP_TOKEN, testEnv } from "./harness";

const HOUR = 60 * 60 * 1000;

function fresh() {
  const config = loadConfig(testEnv);
  const db = openDb(":memory:", resolve(import.meta.dirname, "../drizzle"));
  const clock = { now: Date.parse("2026-12-04T12:00:00Z") };
  const op = (...argv: string[]) => runOperator(argv, { db, config, now: () => clock.now });
  const app = createApp({ config, db, now: () => clock.now, log: () => {} });
  return { db, config, clock, op, app };
}
const create = ["create-household", "--name", "Test Household", "--time-zone", "America/New_York", "--party", "Riverside", "--party", "Hilltop"];

describe("operator create-household", () => {
  it("creates the Household and its Parties, ready for the setup token", async () => {
    const { op, app } = fresh();
    expect(op(...create)).toMatch(/Test Household/);
    const status = await (await app.request("/api/auth/status", { headers: { "x-setup-token": SETUP_TOKEN } })).json();
    expect(status.needsSetup).toBe(true);
    expect(status.parties.map((p: { name: string }) => p.name)).toEqual(["Hilltop", "Riverside"]);
    const browser = new Browser(app);
    const res = await register(browser, newKey(), { intent: "setup", setupToken: SETUP_TOKEN, partyId: status.parties[0].id, displayName: "Avery" });
    expect(res.status).toBe(200);
  });

  it.each([
    ["a bad time zone", ["create-household", "--name", "H", "--time-zone", "Mars/Base", "--party", "A", "--party", "B"]],
    ["fewer than two Parties", ["create-household", "--name", "H", "--time-zone", "UTC", "--party", "A"]],
    ["no name", ["create-household", "--time-zone", "UTC", "--party", "A", "--party", "B"]],
    ["an unknown command", ["frobnicate"]],
  ])("refuses %s", (_what, argv) => {
    const { op } = fresh();
    expect(() => op(...argv)).toThrow(LedgerError);
  });

  it("refuses to create a second Household", () => {
    const { op } = fresh();
    op(...create);
    expect(() => op(...create)).toThrow(/already/i);
  });
});

async function withPerson() {
  const t = fresh();
  t.op(...create);
  const status = await (await t.app.request("/api/auth/status", { headers: { "x-setup-token": SETUP_TOKEN } })).json();
  const browser = new Browser(t.app);
  const key = newKey();
  await register(browser, key, { intent: "setup", setupToken: SETUP_TOKEN, partyId: status.parties[0].id, displayName: "Avery" });
  const personId = (await (await browser.get("/api/me")).json()).person.id as string;
  return { ...t, browser, key, personId };
}

describe("operator recovery-link", () => {
  it("prints a link that adds a passkey to the Person, once, within the hour", async () => {
    const { op, app, browser, personId, clock } = await withPerson();
    const out = op("recovery-link", personId);
    const token = /token=([\w-]+)/.exec(out)![1]!;
    expect(out).toContain("https://ledger.example.test/recover#token=");
    const phone = new Browser(app);
    expect((await register(phone, newKey(), { intent: "recovery", token }, "New phone")).status).toBe(200);
    expect(await (await phone.get("/api/me")).json()).toMatchObject({ person: { id: personId } });
    expect((await register(new Browser(app), newKey(), { intent: "recovery", token })).status).toBe(410);
    expect((await browser.get("/api/me")).status).toBe(200);

    const later = /token=([\w-]+)/.exec(op("recovery-link", personId))![1]!;
    clock.now += HOUR + 1;
    expect((await register(new Browser(app), newKey(), { intent: "recovery", token: later })).status).toBe(410);
  });

  it("records it as an operator link with no creating Person", async () => {
    const { op, db, personId } = await withPerson();
    op("recovery-link", personId);
    expect(db.$client.prepare("select kind, created_by_person_id from invite").get()).toEqual({ kind: "operator_recovery", created_by_person_id: null });
  });

  it("refuses an unknown Person", async () => {
    const { op } = await withPerson();
    expect(() => op("recovery-link", "nobody")).toThrow(/not found/i);
  });
});

describe("operator deactivate", () => {
  it("revokes sessions, passkeys and tokens, and a deactivated Person cannot come back", async () => {
    const { op, app, db, config, browser, key, personId, clock } = await withPerson();
    const agent = await (await browser.post("/api/account/agent-tokens", { name: "Claude" })).json();
    const link = /token=([\w-]+)/.exec(op("recovery-link", personId))![1]!;
    op("deactivate", personId);
    clock.now += DAY;
    expect((await browser.get("/api/me")).status).toBe(401);
    expect((await signIn(new Browser(app), key)).status).toBe(401);
    expect((await register(new Browser(app), newKey(), { intent: "recovery", token: link })).status).toBe(410);
    const auth = createAuth({ db, config, now: () => clock.now });
    expect(auth.identity.authenticateAgent(new Request("https://x.test", { headers: { authorization: `Bearer ${agent.token}` } }))).toBeNull();
    expect(() => op("recovery-link", personId)).toThrow(/not found/i);
  });
});
