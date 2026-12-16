import { describe, expect, it } from "vitest";
import { half, ledgerWorld } from "./api-world";

describe("POST /api/entries (an Expense)", () => {
  it("creates a confirmed Expense, Shares from the Category defaults, and returns it", async () => {
    const { t, avery, averyId, groceries } = await ledgerWorld();
    const res = await avery.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 8437, description: "Market", payerPartyId: t.riverside, categoryId: groceries.id });
    expect(res.status).toBe(201);
    const e = await res.json();
    expect(e).toMatchObject({ kind: "expense", status: "confirmed", amountCents: 8437, createdChannel: "ui", createdByPersonId: averyId, sourceAgent: null });
    expect(e.shares).toEqual(expect.arrayContaining([{ partyId: t.hilltop, rule: half, owedCents: 4218 }, { partyId: t.riverside, rule: "remainder", owedCents: 4219 }]));
  });

  it("takes explicit Shares as a fraction or an amount, over the Category's", async () => {
    const { t, avery, expense } = await ledgerWorld();
    const e = await expense(avery, { amountCents: 10000, shares: { [t.hilltop]: { rule: "amount", amountCents: 1000 } } });
    expect(e.shares.find((s: { partyId: string }) => s.partyId === t.hilltop)).toMatchObject({ rule: { rule: "amount", amountCents: 1000 }, owedCents: 1000 });
  });

  it("is refused as 400 when there are neither Shares nor a Category", async () => {
    const { t, avery } = await ledgerWorld();
    const res = await avery.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "no_shares_and_no_category" });
  });

  it("is a 404 for a Party that is not in the Household", async () => {
    const { avery, groceries } = await ledgerWorld();
    const res = await avery.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: "nope", categoryId: groceries.id });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/entries (a Settlement)", () => {
  it("records a Settlement with its method", async () => {
    const { t, avery } = await ledgerWorld();
    const res = await avery.post("/api/entries", { kind: "settlement", date: "2026-12-03", amountCents: 2500, payerPartyId: t.hilltop, payeePartyId: t.riverside, method: "venmo" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "settlement", status: "confirmed", settlementMethod: "venmo", payeePartyId: t.riverside, shares: [] });
  });

  it("refuses a method that is not Venmo, Zelle, cash or other", async () => {
    const { t, avery } = await ledgerWorld();
    const res = await avery.post("/api/entries", { kind: "settlement", date: "2026-12-03", amountCents: 2500, payerPartyId: t.hilltop, payeePartyId: t.riverside, method: "cheque" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });
});

describe("input validation at the edge", () => {
  const ok = (t: { riverside: string }, groceries: { id: string }) => ({ kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, categoryId: groceries.id });
  it.each([
    ["a fractional amount", { amountCents: 10.5 }],
    ["an amount as a string", { amountCents: "100" }],
    ["a date in another format", { date: "12/01/2026" }],
    ["an impossible date", { date: "2026-13-45" }],
    ["a numeric id", { payerPartyId: 5 }],
    ["an unknown field", { householdId: "other" }],
    ["a zero amount", { amountCents: 0 }],
    ["a negative amount", { amountCents: -5 }],
    ["an unknown kind", { kind: "gift" }],
    ["a Settlement field on an Expense", { payeePartyId: "x" }],
  ])("refuses %s as 400 invalid_input", async (_n, over) => {
    const { t, avery, groceries } = await ledgerWorld();
    const res = await avery.post("/api/entries", { ...ok(t, groceries), ...over });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });

  it("refuses a body that is not JSON, and one that is not an object", async () => {
    const { avery } = await ledgerWorld();
    for (const raw of ["{nope", "[]", "5", "null"]) {
      const res = await avery.fetch("/api/entries", { method: "POST", raw });
      expect(res.status).toBe(400);
    }
  });
});

describe("GET /api/entries/:id", () => {
  it("returns the Entry with Shares, Source, Notes, Flags and History", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    const detail = await (await avery.get(`/api/entries/${e.id}`)).json();
    expect(detail).toMatchObject({ id: e.id, sourceAgent: null, sourceChat: null, notes: [], flags: [], openFlag: null });
    expect(detail.history).toEqual([expect.objectContaining({ action: "create", channel: "ui" })]);
  });

  it("shows an agent's Draft with its Source", async () => {
    const { avery, draft } = await ledgerWorld();
    const d = draft({ sourceChat: "chat-1" });
    expect(await (await avery.get(`/api/entries/${d.id}`)).json()).toMatchObject({ status: "draft", sourceAgent: "Claude", sourceChat: "chat-1" });
  });

  it("is 404 for an unknown id", async () => {
    const { avery } = await ledgerWorld();
    const res = await avery.get("/api/entries/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_found" });
  });
});

describe("GET /api/entries (search)", () => {
  it("lists newest first, with a cursor to the next page", async () => {
    const { avery, expense } = await ledgerWorld();
    const ids: string[] = [];
    for (const day of ["01", "02", "03"]) ids.push((await expense(avery, { date: `2026-12-${day}` })).id);
    const page1 = await (await avery.get("/api/entries?limit=2")).json();
    expect(page1.entries.map((e: { id: string }) => e.id)).toEqual([ids[2], ids[1]]);
    expect(page1.nextCursor).toEqual(expect.any(String));
    const page2 = await (await avery.get(`/api/entries?limit=2&cursor=${encodeURIComponent(page1.nextCursor)}`)).json();
    expect(page2.entries.map((e: { id: string }) => e.id)).toEqual([ids[0]]);
    expect(page2.nextCursor).toBeNull();
  });

  it("filters by words, kind, status, flag, source, notes, Category and dates", async () => {
    const { t, avery, expense, draft } = await ledgerWorld();
    const market = await expense(avery, { description: "Market", date: "2026-11-05" });
    const pizza = await expense(avery, { description: "Pizza night", date: "2026-12-05" });
    const settlement = await (await avery.post("/api/entries", { kind: "settlement", date: "2026-12-06", amountCents: 100, payerPartyId: t.hilltop, payeePartyId: t.riverside })).json();
    const d = draft();
    await avery.post(`/api/entries/${pizza.id}/notes`, { body: "Great crust" });
    await avery.post(`/api/entries/${market.id}/flag`, { note: "Too much?" }).then(() => undefined);
    const ids = async (q: string) => (await (await avery.get(`/api/entries?${q}`)).json()).entries.map((e: { id: string }) => e.id).sort();
    expect(await ids("text=pizza")).toEqual([pizza.id]);
    expect(await ids("text=crust")).toEqual([pizza.id]);
    expect(await ids("kind=settlement")).toEqual([settlement.id]);
    expect(await ids("status=draft")).toEqual([d.id]);
    expect(await ids("hasOpenFlag=true")).toEqual([market.id]);
    expect(await ids("hasSourceAgent=true")).toEqual([d.id]);
    expect(await ids("hasNotes=true")).toEqual([market.id, pizza.id].sort()); // a Flag's Note is a Note
    expect(await ids("hasNotes=false")).toEqual([settlement.id, d.id].sort());
    expect(await ids("dateFrom=2026-12-01&dateTo=2026-12-05&kind=expense")).toEqual([pizza.id, d.id].sort());
    expect(await ids(`categoryId=${(await expense()).categoryId}&dateTo=2026-11-30`)).toEqual([market.id]);
  });

  it("leaves deleted Entries out unless asked", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    await avery.delete(`/api/entries/${e.id}`);
    expect((await (await avery.get("/api/entries")).json()).entries).toEqual([]);
    expect((await (await avery.get("/api/entries?includeDeleted=true")).json()).entries).toHaveLength(1);
  });

  it.each(["kind=gift", "hasNotes=maybe", "limit=abc", "dateFrom=yesterday", "colour=red", "cursor=garbage"])("refuses ?%s as 400 invalid_input", async (q) => {
    const { avery } = await ledgerWorld();
    const res = await avery.get(`/api/entries?${q}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });
});

describe("text limits on the wire", () => {
  const long = (n: number) => "x".repeat(n);
  const fields = async (res: Response) => {
    expect(res.status).toBe(400);
    return (await res.json()).details.fields;
  };

  it("names description past 200 characters on an Expense, a Settlement and an edit, and takes exactly 200", async () => {
    const { t, avery, expense } = await ledgerWorld();
    expect((await expense(avery, { description: long(200) })).description).toHaveLength(200);
    expect(await fields(await avery.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, categoryId: "c", description: long(201) }))).toEqual(["description"]);
    expect(await fields(await avery.post("/api/entries", { kind: "settlement", date: "2026-12-01", amountCents: 100, payerPartyId: t.hilltop, payeePartyId: t.riverside, description: long(201) }))).toEqual(["description"]);
    const e = await expense(avery);
    expect(await fields(await avery.patch(`/api/entries/${e.id}`, { description: long(201) }))).toEqual(["description"]);
  });

  it("names body or note past 2,000 characters on a Note, a Flag and its resolution", async () => {
    const { avery, casey, expense } = await ledgerWorld();
    const e = await expense(avery);
    expect((await avery.post(`/api/entries/${e.id}/notes`, { body: long(2000) })).status).toBe(201);
    expect(await fields(await avery.post(`/api/entries/${e.id}/notes`, { body: long(2001) }))).toEqual(["body"]);
    expect(await fields(await avery.post(`/api/entries/${e.id}/flag`, { note: long(2001) }))).toEqual(["note"]);
    expect((await avery.post(`/api/entries/${e.id}/flag`, { note: long(2000) })).status).toBe(201);
    expect(await fields(await casey.post(`/api/entries/${e.id}/flag/resolve`, { note: long(2001) }))).toEqual(["note"]);
  });
});
