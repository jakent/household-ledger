import { describe, expect, it } from "vitest";
import { householdDb } from "../src/db/household";
import { half, ledgerWorld, type LedgerWorld } from "./api-world";

const code = async (res: Response) => (await res.json()).code;

/**
 * One row per body or query route: a valid request, and a way to send it. Each is sent first with an
 * unknown field added (400, nothing changes), then as it is (succeeds), so the 400 is the unknown field's.
 */
interface Row {
  name: string;
  method: string;
  /** Put the unknown field in this kind of Share rule instead of the top level. */
  nested?: "fraction" | "amount";
  /** Builds the path and body from a world; may set up what the request needs. */
  prepare: (w: LedgerWorld) => Promise<{ path: string; body?: Record<string, unknown>; as?: "avery" | "casey" }> | { path: string; body?: Record<string, unknown>; as?: "avery" | "casey" };
}

const fraction = (t: { hilltop: string }, extra: Record<string, unknown> = {}) => ({ [t.hilltop]: { rule: "fraction", numerator: 1, denominator: 2, ...extra } });
const amount = (t: { hilltop: string }, extra: Record<string, unknown> = {}) => ({ [t.hilltop]: { rule: "amount", amountCents: 100, ...extra } });
const bothParties = (t: { riverside: string; hilltop: string }, rule: Record<string, unknown>) => ({ [t.riverside]: half, [t.hilltop]: rule });

const BODY_ROUTES: Row[] = [
  { name: "POST /api/categories", method: "POST", prepare: ({ t }) => ({ path: "/api/categories", body: { name: "Fun", shares: { [t.riverside]: half, [t.hilltop]: half } } }) },
  { name: "POST /api/categories (a fraction rule)", nested: "fraction", method: "POST", prepare: ({ t }) => ({ path: "/api/categories", body: { name: "Fun", shares: bothParties(t, { rule: "fraction", numerator: 1, denominator: 2 }) } }) },
  { name: "POST /api/categories (an amount rule)", nested: "amount", method: "POST", prepare: ({ t }) => ({ path: "/api/categories", body: { name: "Fun", shares: bothParties(t, { rule: "amount", amountCents: 100 }) } }) },
  { name: "PATCH /api/categories/:id", method: "PATCH", prepare: ({ groceries }) => ({ path: `/api/categories/${groceries.id}`, body: { name: "Food" } }) },
  { name: "PATCH /api/me/preferences", method: "PATCH", prepare: () => ({ path: "/api/me/preferences", body: { bold: true } }) },
  { name: "POST /api/entries (an Expense)", method: "POST", prepare: ({ t, groceries }) => ({ path: "/api/entries", body: { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, categoryId: groceries.id } }) },
  { name: "POST /api/entries (an Expense, fraction Shares)", nested: "fraction", method: "POST", prepare: ({ t }) => ({ path: "/api/entries", body: { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, shares: fraction(t) } }) },
  { name: "POST /api/entries (an Expense, amount Shares)", nested: "amount", method: "POST", prepare: ({ t }) => ({ path: "/api/entries", body: { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, shares: amount(t) } }) },
  { name: "POST /api/entries (a Settlement)", method: "POST", prepare: ({ t }) => ({ path: "/api/entries", body: { kind: "settlement", date: "2026-12-01", amountCents: 100, payerPartyId: t.hilltop, payeePartyId: t.riverside } }) },
  { name: "POST /api/entries/confirm", method: "POST", prepare: ({ draft }) => ({ path: "/api/entries/confirm", body: { ids: [draft().id] } }) },
  { name: "PATCH /api/entries/:id", method: "PATCH", prepare: async ({ expense }) => ({ path: `/api/entries/${(await expense()).id}`, body: { description: "Edited" } }) },
  { name: "PATCH /api/entries/:id (fraction Shares)", nested: "fraction", method: "PATCH", prepare: async ({ t, expense }) => ({ path: `/api/entries/${(await expense()).id}`, body: { shares: fraction(t) } }) },
  { name: "PATCH /api/entries/:id (amount Shares)", nested: "amount", method: "PATCH", prepare: async ({ t, expense }) => ({ path: `/api/entries/${(await expense()).id}`, body: { shares: amount(t) } }) },
  {
    name: "POST /api/entries/:id/restore", method: "POST",
    prepare: async ({ avery, expense }) => {
      const e = await expense();
      await avery.delete(`/api/entries/${e.id}`);
      return { path: `/api/entries/${e.id}/restore`, body: { duplicateReason: "again" } };
    },
  },
  { name: "PUT /api/entries/:id/schedule", method: "PUT", prepare: async ({ expense, schedule }) => ({ path: `/api/entries/${(await expense()).id}/schedule`, body: { scheduleId: schedule().id, dueDate: "2027-01-10" } }) },
  { name: "POST /api/entries/:id/notes", method: "POST", prepare: async ({ expense }) => ({ path: `/api/entries/${(await expense()).id}/notes`, body: { body: "A note" } }) },
  {
    name: "PATCH /api/notes/:id", method: "PATCH",
    prepare: async ({ avery, expense }) => {
      const e = await expense();
      const note = await (await avery.post(`/api/entries/${e.id}/notes`, { body: "first" })).json();
      return { path: `/api/notes/${note.id}`, body: { body: "second" } };
    },
  },
  { name: "POST /api/entries/:id/flag", method: "POST", prepare: async ({ expense }) => ({ path: `/api/entries/${(await expense()).id}/flag`, body: { note: "Was this ours?" } }) },
  {
    name: "POST /api/entries/:id/flag/resolve", method: "POST",
    prepare: async ({ avery, expense }) => {
      const e = await expense();
      await avery.post(`/api/entries/${e.id}/flag`, { note: "?" });
      return { path: `/api/entries/${e.id}/flag/resolve`, body: { note: "Yes" }, as: "casey" };
    },
  },
];

const QUERY_ROUTES = [
  ["GET /api/balance", "/api/balance"],
  ["GET /api/categories", "/api/categories"],
  ["GET /api/entries", "/api/entries"],
] as const;

describe("an unknown field is refused on every body and query", () => {
  it.each(BODY_ROUTES)("$name", async (row) => {
    const w = await ledgerWorld();
    const { path, body, as } = await row.prepare(w);
    const sender = w[as ?? "avery"];
    const send = (b: unknown) => sender.fetch(path, { method: row.method, json: b });
    const bogus = (b: Record<string, any>): Record<string, unknown> => {
      if (!row.nested) return { ...b, colour: "red" };
      const shares = Object.fromEntries(Object.entries(b.shares as Record<string, { rule: string }>).map(([id, r]) => [id, r.rule === row.nested ? { ...r, colour: "red" } : r]));
      return { ...b, shares };
    };
    const refused = await send(bogus(body ?? {}));
    expect(refused.status, `${row.name} with an unknown field`).toBe(400);
    expect(await code(refused)).toBe("invalid_input");
    const ok = await send(body ?? {});
    expect(ok.status, `${row.name} as it is`).toBeLessThan(300);
  });

  it.each(QUERY_ROUTES)("%s", async (_name, path) => {
    const { avery } = await ledgerWorld();
    expect((await avery.get(path)).status).toBe(200);
    const refused = await avery.get(`${path}?colour=red`);
    expect(refused.status).toBe(400);
    expect(await code(refused)).toBe("invalid_input");
  });
});

describe("Needs a look is capped at 200 of each", () => {
  /** The service writes quickly: 201 Drafts and 201 flagged Entries. */
  async function crowded() {
    const w = await ledgerWorld();
    const ui = householdDb(w.t.db, w.t.household.householdId, { personId: w.averyId, channel: "ui" });
    const agent = householdDb(w.t.db, w.t.household.householdId, { personId: w.averyId, channel: "mcp", agentName: "Claude" });
    const base = { amountCents: 100, payerPartyId: w.t.riverside, categoryId: w.groceries.id };
    const drafts: string[] = [];
    const flagged: string[] = [];
    for (let i = 0; i < 201; i++) {
      const date = `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
      drafts.push(agent.createExpense({ ...base, date }).id);
      const e = ui.createExpense({ ...base, date });
      flagged.push(e.id);
      // Casey flags so the same Person need not resolve: the flagger is not who reads the list.
      householdDb(w.t.db, w.t.household.householdId, { personId: w.caseyId, channel: "ui" }).raiseFlag(e.id, "?");
    }
    return { ...w, ui, drafts, flagged };
  }

  it("lists the newest 200 Drafts and the newest 200 flagged Entries", async () => {
    const { avery, drafts, flagged } = await crowded();
    const n = await (await avery.get("/api/needs-a-look")).json();
    expect(n.drafts).toHaveLength(200);
    expect(n.flagged).toHaveLength(200);
    const ids = (list: { id: string }[]) => list.map((e) => e.id);
    expect(ids(n.drafts)).not.toContain(drafts[0]);
    expect(ids(n.flagged)).not.toContain(flagged[0]);
  });

  it("leaves out discarded Drafts and deleted flagged Entries", async () => {
    const { avery, expense, draft } = await ledgerWorld();
    const d = draft();
    const keptDraft = draft();
    const e = await expense();
    const keptFlagged = await expense();
    await avery.post(`/api/entries/${e.id}/flag`, { note: "?" });
    await avery.post(`/api/entries/${keptFlagged.id}/flag`, { note: "?" });
    await avery.post(`/api/entries/${d.id}/discard`);
    await avery.delete(`/api/entries/${e.id}`);
    const n = await (await avery.get("/api/needs-a-look")).json();
    expect(n.drafts.map((x: { id: string }) => x.id)).toEqual([keptDraft.id]);
    expect(n.flagged.map((x: { id: string }) => x.id)).toEqual([keptFlagged.id]);
  });
});

describe("a bodiless request", () => {
  it("resolves a Flag with no body and no content type at all", async () => {
    const { avery, casey, expense } = await ledgerWorld();
    const e = await expense();
    await avery.post(`/api/entries/${e.id}/flag`, { note: "?" });
    const res = await casey.fetch(`/api/entries/${e.id}/flag/resolve`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ resolvedAt: expect.any(String), resolutionNoteId: null });
  });

  it("restores an Entry with no body and no content type at all", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    await avery.delete(`/api/entries/${e.id}`);
    const res = await avery.fetch(`/api/entries/${e.id}/restore`, { method: "POST" });
    expect(res.status).toBe(200);
    expect((await res.json()).deletedAt).toBeNull();
  });
});

describe("Content-Type on JSON bodies", () => {
  const entry = (t: { riverside: string }, categoryId: string) => ({ kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, categoryId });

  it.each([["text/plain"], ["text/plain; x=application/json"], ["application/jsonp"], ["application/x-www-form-urlencoded"], ["multipart/form-data; boundary=x"], [null]])("a body sent as %s is 415", async (type) => {
    const { t, avery, groceries } = await ledgerWorld();
    const headers: Record<string, string> = type ? { "content-type": type } : {};
    const res = await avery.fetch("/api/entries", { method: "POST", raw: JSON.stringify(entry(t, groceries.id)), headers: { ...headers, ...(type ? {} : { "content-type": "" }) } });
    expect(res.status).toBe(415);
    expect(await code(res)).toBe("unsupported_media_type");
    expect((await (await avery.get("/api/entries")).json()).entries).toEqual([]);
  });

  it.each([["application/json"], ["application/json; charset=utf-8"], ["APPLICATION/JSON"]])("%s is accepted", async (type) => {
    const { t, avery, groceries } = await ledgerWorld();
    const res = await avery.fetch("/api/entries", { method: "POST", raw: JSON.stringify(entry(t, groceries.id)), headers: { "content-type": type } });
    expect(res.status).toBe(201);
  });

  it("covers the household routes too", async () => {
    const { avery } = await ledgerWorld();
    const res = await avery.fetch("/api/me/preferences", { method: "PATCH", raw: JSON.stringify({ bold: true }), headers: { "content-type": "text/plain" } });
    expect(res.status).toBe(415);
    expect(await (await avery.get("/api/me/preferences")).json()).toMatchObject({ bold: false });
  });
});

describe("display preferences", () => {
  it("an empty patch returns the current preferences", async () => {
    const { avery } = await ledgerWorld();
    await avery.patch("/api/me/preferences", { textSize: 2, bold: true });
    const res = await avery.patch("/api/me/preferences", {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ textSize: 2, bold: true, highContrast: false });
  });
});

describe("filters over HTTP", () => {
  it("?includeArchived=false hides archived Categories, and =true shows them", async () => {
    const { avery, t, groceries } = await ledgerWorld();
    const old = await (await avery.post("/api/categories", { name: "Old", shares: { [t.riverside]: half, [t.hilltop]: half } })).json();
    await avery.post(`/api/categories/${old.id}/archive`);
    const names = async (q: string) => (await (await avery.get(`/api/categories${q}`)).json()).map((c: { name: string }) => c.name);
    expect(await names("?includeArchived=false")).toEqual([groceries.name]);
    expect(await names("")).toEqual([groceries.name]);
    expect(await names("?includeArchived=true")).toEqual([groceries.name, "Old"].sort());
  });

  it("assumeConfirmed skips blank ids: a,,b and ,a,", async () => {
    const { avery, draft } = await ledgerWorld();
    const a = draft({ amountCents: 4000 });
    const b = draft({ amountCents: 2000 });
    for (const list of [`${a.id},,${b.id}`, `,${a.id},${b.id},`]) {
      const res = await avery.get(`/api/balance?assumeConfirmed=${list}`);
      expect(res.status, list).toBe(200);
      expect((await res.json()).pairs).toEqual([expect.objectContaining({ cents: 3000 })]);
    }
    expect((await (await avery.get("/api/balance?assumeConfirmed=")).json()).pairs).toEqual([]);
  });

  it("a confirm list names 1 to 200 ids", async () => {
    const { avery } = await ledgerWorld();
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `x${i}`);
    expect((await avery.post("/api/entries/confirm", { ids: ids(201) })).status).toBe(400);
    const ok = await avery.post("/api/entries/confirm", { ids: ids(200) });
    expect(ok.status).toBe(200);
    expect((await ok.json()).results).toHaveLength(200);
  });

  it("a Category name is at most 60 characters", async () => {
    const { avery, t } = await ledgerWorld();
    const shares = { [t.riverside]: half, [t.hilltop]: half };
    expect((await avery.post("/api/categories", { name: "x".repeat(61), shares })).status).toBe(400);
    const ok = await avery.post("/api/categories", { name: "x".repeat(60), shares });
    expect(ok.status).toBe(201);
    expect((await avery.patch(`/api/categories/${(await ok.json()).id}`, { name: "y".repeat(61) })).status).toBe(400);
  });

  it("?scheduleId= lists the Entries linked to that Schedule", async () => {
    const { avery, expense, schedule } = await ledgerWorld();
    const s = schedule();
    const linked = await expense();
    await expense();
    await avery.put(`/api/entries/${linked.id}/schedule`, { scheduleId: s.id });
    const found = await (await avery.get(`/api/entries?scheduleId=${s.id}`)).json();
    expect(found.entries.map((e: { id: string }) => e.id)).toEqual([linked.id]);
    expect((await (await avery.get("/api/entries?scheduleId=nope")).json()).entries).toEqual([]);
  });
});
