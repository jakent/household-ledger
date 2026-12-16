import { describe, expect, it } from "vitest";
import { half, mcpWorld, type McpWorld } from "./mcp-harness";

const item = (w: McpWorld, over: Record<string, unknown> = {}) => ({
  date: "2026-12-12", amount_cents: 10000, description: "Electric", payer_party_id: w.t.riverside, paid_by_person_id: w.averyId, category_id: w.utilities.id, ...over,
});
const draft = async (w: McpWorld, over: Record<string, unknown> = {}) => (await w.asAvery.call("draft_expenses", { items: [item(w, over)] })).items[0].entry_id as string;
const entryOf = (w: McpWorld, id: string) => w.asAvery.call("get_entry", { entry_id: id });

describe("confirm", () => {
  it("confirms as the token's Person, reports each id, and returns the Balance after", async () => {
    const w = await mcpWorld();
    const id = await draft(w);
    const res = await w.asCasey.call("confirm", { entry_ids: [id, "NOSUCH"] });
    expect(res.results[0]).toMatchObject({ entry_id: id, ok: true, entry: { id, status: "confirmed" } });
    expect(res.results[1]).toMatchObject({ entry_id: "NOSUCH", ok: false, error: { code: "not_found" } });
    expect(res.balance.pairs).toEqual([{ debtor_party_id: w.t.hilltop, creditor_party_id: w.t.riverside, cents: 5000, text: "Hilltop owes Riverside $50.00", you_owe_cents: 5000, you_text: "You (Hilltop) owe Riverside $50.00" }]);
    expect(res.balance.your_party_id).toBe(w.t.hilltop);

    expect(await entryOf(w, id)).toMatchObject({ status: "confirmed", confirmed_by_person_id: w.caseyId, created_by_person_id: w.averyId });
    expect((await w.asAvery.call("get_balance")).pairs[0].cents).toBe(5000);
  });

  it("refuses an Entry that is already confirmed, without stopping the rest", async () => {
    const w = await mcpWorld();
    const [a, b] = [await draft(w), await draft(w)];
    await w.asAvery.call("confirm", { entry_ids: [a] });
    const res = await w.asAvery.call("confirm", { entry_ids: [a, b] });
    expect(res.results.map((r: any) => r.ok)).toEqual([false, true]);
    expect(res.results[0].error.code).toBe("not_a_draft");
  });
});

describe("discard", () => {
  it("deletes a Draft, frees its YNAB id, and refuses a confirmed Entry", async () => {
    const w = await mcpWorld();
    const id = await draft(w, { ynab_transaction_id: "y-1" });
    const confirmed = w.ui.createExpense({ date: "2026-12-01", amountCents: 500, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    const res = await w.asAvery.call("discard", { entry_ids: [id, confirmed.id] });
    expect(res.results[0]).toMatchObject({ entry_id: id, ok: true });
    expect(res.results[1]).toMatchObject({ ok: false, error: { code: "not_a_draft" } });

    expect((await entryOf(w, id)).deleted_at).toEqual(expect.any(String));
    expect((await w.asAvery.call("search_entries", { status: "draft" })).entries).toEqual([]);
    expect((await w.asAvery.call("check_ynab_transactions", { ids: ["y-1"] })).results[0].entry).toBeNull();
    expect((await entryOf(w, confirmed.id)).deleted_at).toBeNull();
    // The id can be drafted again.
    expect((await w.asAvery.call("draft_expenses", { items: [item(w, { ynab_transaction_id: "y-1" })] })).items[0].ok).toBe(true);
  });
});

describe("edit_draft", () => {
  it("changes the amount and re-resolves the Shares", async () => {
    const w = await mcpWorld();
    const id = await draft(w);
    const res = await w.asAvery.call("edit_draft", { entry_id: id, amount_cents: 20000, description: "Electric, December" });
    expect(res.preview.text).toContain("Hilltop owes $100.00");
    const e = await entryOf(w, id);
    expect(e).toMatchObject({ amount_cents: 20000, description: "Electric, December", status: "draft" });
    expect(e.shares.find((s: any) => s.party_id === w.t.hilltop).owed_cents).toBe(10000);
  });

  it("links to a Schedule with its Due date, then unlinks", async () => {
    const w = await mcpWorld();
    const schedule = w.ui.createSchedule({ description: "Power", amountCents: 10000, payerPartyId: w.t.riverside, categoryId: w.utilities.id, dayOfMonth: 12, firstDueDate: "2026-12-12" });
    const id = await draft(w);
    const linked = await w.asAvery.call("edit_draft", { entry_id: id, schedule_id: schedule.id, due_date: "2026-12-12" });
    expect(linked.preview.text).toContain('Linked to Schedule "Power", Due date 2026-12-12');
    expect(await entryOf(w, id)).toMatchObject({ schedule_id: schedule.id, due_date: "2026-12-12" });
    await w.asAvery.call("edit_draft", { entry_id: id, schedule_id: null });
    expect(await entryOf(w, id)).toMatchObject({ schedule_id: null, due_date: null });
  });

  it("reapplies the Category defaults after a payer change", async () => {
    const w = await mcpWorld();
    const id = await draft(w);
    const refused = await w.asAvery.call("edit_draft", { entry_id: id, payer_party_id: w.t.hilltop, paid_by_person_id: null });
    expect(refused.error.code).toBe("payer_change_needs_shares");
    await w.asAvery.call("edit_draft", { entry_id: id, payer_party_id: w.t.hilltop, reapply_category_defaults: true });
    const e = await entryOf(w, id);
    expect(e.payer_party_id).toBe(w.t.hilltop);
    expect(e.paid_by_person_id).toBeNull();
    expect(e.shares.find((s: any) => s.party_id === w.t.riverside)).toMatchObject({ owed_cents: 5000, rule: { rule: "fraction", numerator: 1, denominator: 2 } });
  });
});

describe("draft_settlement", () => {
  it("drafts a payment from the payer Party to the payee Party with its method, and counts it once confirmed", async () => {
    const w = await mcpWorld();
    const res = await w.asAvery.call("draft_settlement", { date: "2026-12-12", amount_cents: 5000, payer_party_id: w.t.hilltop, payee_party_id: w.t.riverside, method: "zelle", description: "Zelle" });
    expect(res.preview.text.split("\n")[0]).toBe(`Draft ${res.entry_id}: Settlement $50.00 "Zelle", Hilltop paid Riverside (zelle), 2026-12-12`);
    expect(await entryOf(w, res.entry_id)).toMatchObject({
      kind: "settlement", status: "draft", payer_party_id: w.t.hilltop, payee_party_id: w.t.riverside, settlement_method: "zelle", amount_cents: 5000, source_agent: "Claude phone",
    });
    await w.asAvery.call("confirm", { entry_ids: [res.entry_id] });
    // Hilltop paid Riverside with nothing owed, so Riverside now owes Hilltop.
    expect((await w.asAvery.call("get_balance")).pairs).toEqual([
      { debtor_party_id: w.t.riverside, creditor_party_id: w.t.hilltop, cents: 5000, text: "Riverside owes Hilltop $50.00", you_owe_cents: 5000, you_text: "You (Riverside) owe Hilltop $50.00" },
    ]);
  });
});

describe("notes and flags", () => {
  it("add_note writes a Note as the token's Person on the mcp channel", async () => {
    const w = await mcpWorld();
    const id = await draft(w);
    await w.asCasey.call("add_note", { entry_id: id, body: "Looks right to me" });
    const [note] = (await entryOf(w, id)).notes;
    expect(note).toMatchObject({ body: "Looks right to me", author_person_id: w.caseyId, channel: "mcp", entry_id: id });
  });

  it("resolve_flag resolves the open Flag as the token's Person, with a resolution Note", async () => {
    const w = await mcpWorld();
    const e = w.ui.createExpense({ date: "2026-12-01", amountCents: 20000, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    await w.asCasey.call("raise_flag", { entry_id: e.id, note: "Amount looks high" });
    expect((await w.asAvery.call("get_balance")).open_flag_count).toBe(1);
    const res = await w.asAvery.call("resolve_flag", { entry_id: e.id, note: "Checked the bill" });
    expect(res).toMatchObject({ resolved_by_person_id: w.averyId, resolved_at: expect.any(String) });
    const after = await entryOf(w, e.id);
    expect(after.flags[0]).toMatchObject({ resolved_by_person_id: w.averyId, resolved_at: expect.any(String) });
    expect(after.notes.find((n: any) => n.id === after.flags[0].resolution_note_id)).toMatchObject({ body: "Checked the bill", author_person_id: w.averyId });
    expect((await w.asAvery.call("get_balance")).open_flag_count).toBe(0);
  });
});

describe("search_entries filters", () => {
  it("filters by open Flag, Category and deleted", async () => {
    const w = await mcpWorld();
    const groceries = w.ui.createCategory({ name: "Groceries", shares: { [w.t.riverside]: half, [w.t.hilltop]: half } });
    const flagged = w.ui.createExpense({ date: "2026-12-01", amountCents: 100, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    const plain = w.ui.createExpense({ date: "2026-12-02", amountCents: 200, payerPartyId: w.t.riverside, categoryId: groceries.id });
    const gone = await draft(w);
    await w.asCasey.call("raise_flag", { entry_id: flagged.id, note: "wrong" });
    await w.asAvery.call("discard", { entry_ids: [gone] });
    const ids = async (args: Record<string, unknown>) => (await w.asAvery.call("search_entries", args)).entries.map((e: any) => e.id).sort();

    expect(await ids({ has_open_flag: true })).toEqual([flagged.id]);
    expect(await ids({ has_open_flag: false })).toEqual([plain.id]);
    expect(await ids({ category_id: groceries.id })).toEqual([plain.id]);
    expect(await ids({})).toEqual([flagged.id, plain.id].sort());
    expect(await ids({ include_deleted: true })).toEqual([flagged.id, plain.id, gone].sort());
  });
});
