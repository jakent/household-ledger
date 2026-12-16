import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { householdDb } from "../src/db/household";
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
  a: { browser: Browser; personId: string; partyId: string; deviceId: string; passkeyId: string; agentTokenId: string; inviteId: string; inviteToken: string; recoveryLinkId: string; entryId: string; draftId: string; flaggedId: string; deletedId: string; categoryId: string; noteId: string; scheduleId: string; hilltopId: string };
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
  const half = { rule: "fraction", numerator: 1, denominator: 2 };
  const category = await (await browser.post("/api/categories", { name: "Groceries", shares: { [t.riverside]: half, [t.hilltop]: half } })).json();
  const expense = async () => (await (await browser.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 8437, description: "Market", payerPartyId: t.riverside, categoryId: category.id })).json()).id as string;
  const entryId = await expense();
  const note = await (await browser.post(`/api/entries/${entryId}/notes`, { body: "private note" })).json();
  const flaggedId = await expense();
  await browser.post(`/api/entries/${flaggedId}/flag`, { note: "private flag" });
  const deletedId = await expense();
  await browser.delete(`/api/entries/${deletedId}`);
  const hdb = householdDb(t.db, t.household.householdId, { personId: me.person.id, channel: "mcp", agentName: "Claude" });
  const draftId = hdb.createExpense({ date: "2026-12-02", amountCents: 5000, payerPartyId: t.riverside, categoryId: category.id }).id;
  const scheduleId = householdDb(t.db, t.household.householdId, { personId: me.person.id, channel: "ui" }).createSchedule({ description: "Rent", amountCents: 100000, payerPartyId: t.riverside, categoryId: category.id, dayOfMonth: 10, firstDueDate: "2027-01-10" }).id;
  const intruder = await secondHousehold(t);
  return { t, a: { entryId, draftId, flaggedId, deletedId, categoryId: category.id, noteId: note.id, scheduleId, hilltopId: t.hilltop, browser, personId: me.person.id, partyId: t.riverside, deviceId: device.id, passkeyId: passkey.id, agentTokenId: token.id, inviteId: invite.id, inviteToken: invite.token, recoveryLinkId: recovery.id }, intruder };
}

const notFound = async (res: Response) => expect(res.status).toBe(404);
const stillWorks = async (w: World) => {
  expect((await w.a.browser.get("/api/me")).status).toBe(200);
  expect(await (await w.a.browser.get("/api/account/passkeys")).json()).toHaveLength(1);
};

/** Nothing of A's ledger shows in what the intruder reads, and A's data is unchanged after the intruder's writes. */
const leaks = (body: unknown) => expect(JSON.stringify(body)).not.toMatch(/Market|private|Groceries|Riverside|Hilltop|Avery|Casey|Rent/);
const aEntry = async (w: World, id = w.a.entryId) => (await (await w.a.browser.get(`/api/entries/${id}`)).json()) as Record<string, any>;

/**
 * What the intruder owns: a Party pair, a Category, an Entry and a Settlement of their own. A cross-Household
 * id is then tried in a request that is otherwise valid, so a 404 is the foreign id's and nothing else's.
 */
async function intruderOwn(w: World) {
  const half = { rule: "fraction", numerator: 1, denominator: 2 };
  const { person } = await (await w.intruder.get("/api/me")).json();
  const parties = (await (await w.intruder.get("/api/household")).json()).parties as { id: string; name: string }[];
  const elm = parties.find((p) => p.name === "Elm")!.id;
  const oak = parties.find((p) => p.name === "Oak")!.id;
  const category = await (await w.intruder.post("/api/categories", { name: "Pantry", shares: { [elm]: half, [oak]: half } })).json();
  const entry = await (await w.intruder.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 1200, description: "Own lunch", payerPartyId: elm, categoryId: category.id })).json();
  const settlement = await (await w.intruder.post("/api/entries", { kind: "settlement", date: "2026-12-01", amountCents: 300, payerPartyId: oak, payeePartyId: elm })).json();
  const expenseBody = (over: Record<string, unknown> = {}) => ({ kind: "expense", date: "2026-12-02", amountCents: 500, payerPartyId: elm, categoryId: category.id, ...over });
  const mine = async (id: string) => (await (await w.intruder.get(`/api/entries/${id}`)).json()) as Record<string, any>;
  return { personId: person.id as string, elm, oak, category, entry, settlement, expenseBody, mine };
}

function ledgerCases(): Record<string, (w: World) => Promise<void>> {
  return {
    "GET /api/household": async (w) => leaks(await (await w.intruder.get("/api/household")).json()),
    "GET /api/me/preferences": async (w) => {
      await w.a.browser.patch("/api/me/preferences", { textSize: 3 });
      expect((await (await w.intruder.get("/api/me/preferences")).json()).textSize).toBe(0);
    },
    "PATCH /api/me/preferences": async (w) => {
      await w.intruder.patch("/api/me/preferences", { textSize: 2, bold: true });
      expect(await (await w.a.browser.get("/api/me/preferences")).json()).toEqual({ textSize: 0, bold: false, highContrast: false });
    },
    "GET /api/categories": async (w) => leaks(await (await w.intruder.get("/api/categories?includeArchived=true")).json()),
    "POST /api/categories": async (w) => {
      const half = { rule: "fraction", numerator: 1, denominator: 2 };
      await notFound(await w.intruder.post("/api/categories", { name: "Sneak", shares: { [w.a.partyId]: half, [w.a.hilltopId]: half } }));
      expect((await (await w.a.browser.get("/api/categories")).json()).map((c: { name: string }) => c.name)).toEqual(["Groceries"]);
    },
    "PATCH /api/categories/:id": async (w) => {
      await notFound(await w.intruder.patch(`/api/categories/${w.a.categoryId}`, { name: "Hijacked" }));
      expect((await (await w.a.browser.get("/api/categories")).json())[0].name).toBe("Groceries");
    },
    "POST /api/categories/:id/archive": async (w) => {
      await notFound(await w.intruder.post(`/api/categories/${w.a.categoryId}/archive`));
      expect((await (await w.a.browser.get("/api/categories")).json())[0].archivedAt).toBeNull();
      expect((await w.a.browser.post(`/api/categories/${w.a.categoryId}/archive`)).status).toBe(409); // in use by the Schedule: the 404 above was isolation, not this
    },
    "POST /api/categories/:id/unarchive": async (w) => {
      // The Schedule uses Groceries, so archive a Category of its own.
      const half = { rule: "fraction", numerator: 1, denominator: 2 };
      const old = await (await w.a.browser.post("/api/categories", { name: "Old", shares: { [w.a.partyId]: half, [w.a.hilltopId]: half } })).json();
      await w.a.browser.post(`/api/categories/${old.id}/archive`);
      await notFound(await w.intruder.post(`/api/categories/${old.id}/unarchive`));
      expect((await (await w.a.browser.get("/api/categories?includeArchived=true")).json()).find((c: { id: string }) => c.id === old.id).archivedAt).not.toBeNull();
    },
    "GET /api/balance": async (w) => {
      expect(await (await w.intruder.get("/api/balance")).json()).toEqual({ pairs: [], draftCount: 0, openFlagCount: 0 });
      const own = await intruderOwn(w);
      const b = await (await w.intruder.get("/api/balance")).json();
      expect(b.draftCount + b.openFlagCount).toBe(0);
      for (const pair of b.pairs) expect([own.elm, own.oak]).toEqual(expect.arrayContaining([pair.debtorPartyId, pair.creditorPartyId]));
      await notFound(await w.intruder.get(`/api/balance?assumeConfirmed=${w.a.draftId}`));
    },
    "GET /api/needs-a-look": async (w) => expect(await (await w.intruder.get("/api/needs-a-look")).json()).toEqual({ drafts: [], flagged: [] }),
    "GET /api/entries": async (w) => {
      expect(await (await w.intruder.get("/api/entries?includeDeleted=true")).json()).toEqual({ entries: [], nextCursor: null });
      expect((await (await w.intruder.get("/api/entries?text=market")).json()).entries).toEqual([]);
      expect((await (await w.intruder.get(`/api/entries?categoryId=${w.a.categoryId}`)).json()).entries).toEqual([]);
      // With Entries of their own, a search still never reaches A's: the filters are meaningful, not vacuous.
      const own = await intruderOwn(w);
      const ids = async (q: string) => (await (await w.intruder.get(`/api/entries?${q}`)).json()).entries.map((e: { id: string }) => e.id).sort();
      expect(await ids("")).toEqual([own.entry.id, own.settlement.id].sort());
      expect(await ids(`categoryId=${own.category.id}`)).toEqual([own.entry.id]);
      expect(await ids(`categoryId=${w.a.categoryId}`)).toEqual([]);
      expect(await ids(`scheduleId=${w.a.scheduleId}`)).toEqual([]);
      expect(await ids("text=market")).toEqual([]);
      expect(await ids("includeDeleted=true&hasOpenFlag=true")).toEqual([]);
    },
    "POST /api/entries": async (w) => {
      const body = { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: w.a.partyId, categoryId: w.a.categoryId };
      await notFound(await w.intruder.post("/api/entries", body));
      await notFound(await w.intruder.post("/api/entries", { kind: "settlement", date: "2026-12-01", amountCents: 100, payerPartyId: w.a.partyId, payeePartyId: w.a.hilltopId }));
      expect((await (await w.a.browser.get("/api/entries")).json()).entries).toHaveLength(3);
      // Otherwise valid requests with one of A's ids inside: the intruder's own Party and Category are fine.
      const own = await intruderOwn(w);
      const before = (await (await w.intruder.get("/api/entries")).json()).entries.length;
      const create = (over: Record<string, unknown>) => w.intruder.post("/api/entries", own.expenseBody(over));
      expect((await create({})).status).toBe(201); // the control: only the foreign id differs below
      await notFound(await create({ categoryId: w.a.categoryId }));
      await notFound(await create({ scheduleId: w.a.scheduleId }));
      await notFound(await create({ paidByPersonId: w.a.personId }));
      await notFound(await create({ categoryId: undefined, shares: { [w.a.hilltopId]: { rule: "amount", amountCents: 100 } } }));
      await notFound(await create({ payerPartyId: w.a.partyId }));
      await notFound(await w.intruder.post("/api/entries", { kind: "settlement", date: "2026-12-01", amountCents: 100, payerPartyId: own.elm, payeePartyId: w.a.hilltopId }));
      expect((await (await w.intruder.get("/api/entries")).json()).entries).toHaveLength(before + 1);
      expect((await (await w.a.browser.get("/api/entries")).json()).entries).toHaveLength(3);
    },
    "POST /api/entries/confirm": async (w) => {
      const { results } = await (await w.intruder.post("/api/entries/confirm", { ids: [w.a.draftId] })).json();
      expect(results).toEqual([{ id: w.a.draftId, error: expect.objectContaining({ code: "not_found" }) }]);
      expect((await aEntry(w, w.a.draftId)).status).toBe("draft");
    },
    "GET /api/entries/:id": async (w) => {
      for (const id of [w.a.entryId, w.a.draftId, w.a.deletedId]) await notFound(await w.intruder.get(`/api/entries/${id}`));
    },
    "PATCH /api/entries/:id": async (w) => {
      await notFound(await w.intruder.patch(`/api/entries/${w.a.entryId}`, { description: "Hijacked" }));
      expect((await aEntry(w)).description).toBe("Market");
      // The intruder's own Entry, edited with one of A's ids in an otherwise valid patch.
      const own = await intruderOwn(w);
      expect((await w.intruder.patch(`/api/entries/${own.entry.id}`, { description: "Edited lunch" })).status).toBe(200); // the control
      for (const patch of [
        { categoryId: w.a.categoryId },
        { payerPartyId: w.a.partyId, reapplyCategoryDefaults: true },
        { paidByPersonId: w.a.personId },
        { shares: { [w.a.hilltopId]: { rule: "amount", amountCents: 100 } } },
      ]) await notFound(await w.intruder.patch(`/api/entries/${own.entry.id}`, patch));
      await notFound(await w.intruder.patch(`/api/entries/${own.settlement.id}`, { payeePartyId: w.a.partyId }));
      expect(await own.mine(own.entry.id)).toMatchObject({ description: "Edited lunch", categoryId: own.category.id, payerPartyId: own.elm, paidByPersonId: null });
      expect((await own.mine(own.settlement.id)).payeePartyId).toBe(own.elm);
    },
    "DELETE /api/entries/:id": async (w) => {
      await notFound(await w.intruder.delete(`/api/entries/${w.a.entryId}`));
      expect((await aEntry(w)).deletedAt).toBeNull();
    },
    "POST /api/entries/:id/confirm": async (w) => {
      await notFound(await w.intruder.post(`/api/entries/${w.a.draftId}/confirm`));
      expect((await aEntry(w, w.a.draftId)).status).toBe("draft");
    },
    "POST /api/entries/:id/discard": async (w) => {
      await notFound(await w.intruder.post(`/api/entries/${w.a.draftId}/discard`));
      expect((await aEntry(w, w.a.draftId)).deletedAt).toBeNull();
    },
    "POST /api/entries/:id/restore": async (w) => {
      await notFound(await w.intruder.post(`/api/entries/${w.a.deletedId}/restore`));
      expect((await aEntry(w, w.a.deletedId)).deletedAt).not.toBeNull();
    },
    "PUT /api/entries/:id/schedule": async (w) => {
      await notFound(await w.intruder.put(`/api/entries/${w.a.entryId}/schedule`, { scheduleId: w.a.scheduleId }));
      expect((await aEntry(w)).scheduleId).toBeNull();
      // The intruder's own Entry and A's Schedule.
      const own = await intruderOwn(w);
      await notFound(await w.intruder.put(`/api/entries/${own.entry.id}/schedule`, { scheduleId: w.a.scheduleId, dueDate: "2027-01-10" }));
      expect((await own.mine(own.entry.id)).scheduleId).toBeNull();
      expect((await (await w.a.browser.get(`/api/entries?scheduleId=${w.a.scheduleId}`)).json()).entries).toEqual([]);
    },
    "DELETE /api/entries/:id/schedule": async (w) => {
      await w.a.browser.put(`/api/entries/${w.a.entryId}/schedule`, { scheduleId: w.a.scheduleId });
      await notFound(await w.intruder.delete(`/api/entries/${w.a.entryId}/schedule`));
      expect((await aEntry(w)).scheduleId).toBe(w.a.scheduleId);
    },
    "POST /api/entries/:id/notes": async (w) => {
      await notFound(await w.intruder.post(`/api/entries/${w.a.entryId}/notes`, { body: "sneaky" }));
      expect((await aEntry(w)).notes).toHaveLength(1);
    },
    "PATCH /api/notes/:id": async (w) => {
      await notFound(await w.intruder.patch(`/api/notes/${w.a.noteId}`, { body: "hijacked" }));
      expect((await aEntry(w)).notes[0].body).toBe("private note");
    },
    "DELETE /api/notes/:id": async (w) => {
      await notFound(await w.intruder.delete(`/api/notes/${w.a.noteId}`));
      expect((await aEntry(w)).notes[0].deletedAt).toBeNull();
    },
    "POST /api/entries/:id/flag": async (w) => {
      await notFound(await w.intruder.post(`/api/entries/${w.a.entryId}/flag`, { note: "sneaky" }));
      expect((await aEntry(w)).openFlag).toBeNull();
    },
    "POST /api/entries/:id/flag/resolve": async (w) => {
      await notFound(await w.intruder.post(`/api/entries/${w.a.flaggedId}/flag/resolve`));
      expect((await aEntry(w, w.a.flaggedId)).openFlag).not.toBeNull();
    },
    ...scheduleCases(),
  };
}

const aSchedule = async (w: World) => (await (await w.a.browser.get(`/api/schedules/${w.a.scheduleId}`)).json()) as Record<string, any>;

/** The intruder's own Schedule, to aim A's ids at in otherwise valid requests. */
async function intruderSchedule(w: World) {
  const own = await intruderOwn(w);
  const body = (over: Record<string, unknown> = {}) => ({ description: "Own rent", amountCents: 70000, payerPartyId: own.elm, categoryId: own.category.id, dayOfMonth: 5, firstDueDate: "2027-01-05", ...over });
  const schedule = await (await w.intruder.post("/api/schedules", body())).json();
  const mine = async () => (await (await w.intruder.get(`/api/schedules/${schedule.id}`)).json()) as Record<string, any>;
  return { ...own, body, schedule, mine };
}

function scheduleCases(): Record<string, (w: World) => Promise<void>> {
  return {
    "GET /api/schedules": async (w) => {
      expect(await (await w.intruder.get("/api/schedules")).json()).toEqual([]);
      const own = await intruderSchedule(w);
      expect((await (await w.intruder.get("/api/schedules")).json()).map((s: { id: string }) => s.id)).toEqual([own.schedule.id]);
    },
    "POST /api/schedules": async (w) => {
      const own = await intruderSchedule(w);
      const create = (over: Record<string, unknown>) => w.intruder.post("/api/schedules", own.body(over));
      expect((await create({})).status).toBe(201); // the control: only the foreign id differs below
      await notFound(await create({ categoryId: w.a.categoryId }));
      await notFound(await create({ payerPartyId: w.a.partyId }));
      await notFound(await create({ shares: { [w.a.hilltopId]: { rule: "amount", amountCents: 100 } } }));
      await notFound(await w.intruder.post("/api/schedules", { description: "Sneak", amountCents: 100, payerPartyId: w.a.partyId, categoryId: w.a.categoryId, dayOfMonth: 1, firstDueDate: "2027-01-01" }));
      expect((await (await w.intruder.get("/api/schedules")).json()).length).toBe(2);
      expect((await (await w.a.browser.get("/api/schedules")).json()).length).toBe(1);
    },
    "GET /api/schedules/:id": async (w) => notFound(await w.intruder.get(`/api/schedules/${w.a.scheduleId}`)),
    "PATCH /api/schedules/:id": async (w) => {
      await notFound(await w.intruder.patch(`/api/schedules/${w.a.scheduleId}`, { description: "Hijacked" }));
      expect((await aSchedule(w)).description).toBe("Rent");
      const own = await intruderSchedule(w);
      const url = `/api/schedules/${own.schedule.id}`;
      expect((await w.intruder.patch(url, { description: "Edited rent" })).status).toBe(200); // the control
      for (const patch of [
        { categoryId: w.a.categoryId },
        { payerPartyId: w.a.partyId, shares: { [own.oak]: { rule: "fraction", numerator: 1, denominator: 2 } } },
        { shares: { [w.a.hilltopId]: { rule: "amount", amountCents: 100 } } },
      ]) await notFound(await w.intruder.patch(url, patch));
      expect(await own.mine()).toMatchObject({ description: "Edited rent", categoryId: own.category.id, payerPartyId: own.elm });
    },
    "DELETE /api/schedules/:id": async (w) => {
      await notFound(await w.intruder.delete(`/api/schedules/${w.a.scheduleId}`));
      expect((await aSchedule(w)).deletedAt).toBeNull();
    },
    "POST /api/schedules/:id/pause": async (w) => {
      await notFound(await w.intruder.post(`/api/schedules/${w.a.scheduleId}/pause`));
      expect((await aSchedule(w)).pausedAt).toBeNull();
    },
    "POST /api/schedules/:id/resume": async (w) => {
      await w.a.browser.post(`/api/schedules/${w.a.scheduleId}/pause`);
      await notFound(await w.intruder.post(`/api/schedules/${w.a.scheduleId}/resume`));
      expect((await aSchedule(w)).pausedAt).not.toBeNull();
    },
    "POST /api/schedules/:id/skip": async (w) => {
      await notFound(await w.intruder.post(`/api/schedules/${w.a.scheduleId}/skip`, { dueDate: "2027-01-10" }));
      expect((await aSchedule(w)).skips).toEqual([]);
    },
    "POST /api/schedules/:id/unskip": async (w) => {
      await w.a.browser.post(`/api/schedules/${w.a.scheduleId}/skip`, { dueDate: "2027-01-10" });
      await notFound(await w.intruder.post(`/api/schedules/${w.a.scheduleId}/unskip`, { dueDate: "2027-01-10" }));
      expect((await aSchedule(w)).skips).toEqual(["2027-01-10"]);
    },
  };
}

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
  },  ...ledgerCases(),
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
