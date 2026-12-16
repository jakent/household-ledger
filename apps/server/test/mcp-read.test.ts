import { describe, expect, it } from "vitest";
import { mcpWorld } from "./mcp-harness";

describe("get_household", () => {
  it("lists Parties with People, Categories with default Shares, the time zone, and the caller", async () => {
    const w = await mcpWorld();
    const h = await w.asAvery.call("get_household");
    expect(h.time_zone).toBe("America/New_York");
    expect(h.parties.map((p: any) => p.name).sort()).toEqual(["Hilltop", "Riverside"]);
    const riverside = h.parties.find((p: any) => p.name === "Riverside");
    expect(riverside.people).toEqual([{ id: w.averyId, display_name: "Avery" }]);
    expect(h.categories).toEqual([
      { id: w.utilities.id, name: "Utilities", shares: expect.arrayContaining([{ party_id: w.t.hilltop, fraction: "1/2" }]) },
    ]);
    expect(h.you).toEqual({ person_id: w.averyId, display_name: "Avery", party_id: w.t.riverside, agent_name: "Claude phone" });
  });
});

describe("get_balance", () => {
  it("reports each pair from confirmed Entries, with the Draft and open Flag counts", async () => {
    const w = await mcpWorld();
    w.ui.createExpense({ date: "2026-12-01", amountCents: 20000, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    await w.asAvery.call("draft_expenses", { items: [{ date: "2026-12-02", amount_cents: 1000, payer_party_id: w.t.riverside, category_id: w.utilities.id }] });
    const b = await w.asAvery.call("get_balance");
    expect(b).toEqual({
      your_party_id: w.t.riverside,
      pairs: [{ debtor_party_id: w.t.hilltop, creditor_party_id: w.t.riverside, cents: 10000, text: "Hilltop owes Riverside $100.00", you_owe_cents: -10000, you_text: "Hilltop owes you (Riverside) $100.00" }],
      draft_count: 1,
      open_flag_count: 0,
    });
  });

  it("is signed from the caller's Party: positive when they owe", async () => {
    const w = await mcpWorld();
    w.ui.createExpense({ date: "2026-12-01", amountCents: 20000, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    const b = await w.asCasey.call("get_balance");
    expect(b.your_party_id).toBe(w.t.hilltop);
    expect(b.pairs).toEqual([{ debtor_party_id: w.t.hilltop, creditor_party_id: w.t.riverside, cents: 10000, text: "Hilltop owes Riverside $100.00", you_owe_cents: 10000, you_text: "You (Hilltop) owe Riverside $100.00" }]);
  });

  it("is square when nothing is confirmed", async () => {
    const w = await mcpWorld();
    expect((await w.asAvery.call("get_balance")).pairs).toEqual([]);
  });
});

describe("get_entry", () => {
  it("returns the Entry with Shares, Source, Notes, Flags and History", async () => {
    const w = await mcpWorld();
    const e = w.ui.confirmEntry(w.agent.createExpense({ date: "2026-12-01", amountCents: 20000, description: "Water", payerPartyId: w.t.riverside, categoryId: w.utilities.id, ynabTransactionId: "y1" }).id);
    const note = w.ui.addNote(e.id, "looks right");
    const got = await w.asAvery.call("get_entry", { entry_id: e.id });
    expect(got).toMatchObject({ id: e.id, status: "confirmed", amount_cents: 20000, description: "Water", ynab_transaction_id: "y1" });
    expect(got.shares).toContainEqual({ party_id: w.t.hilltop, rule: { rule: "fraction", numerator: 1, denominator: 2 }, owed_cents: 10000 });
    expect(got.notes).toEqual([expect.objectContaining({ id: note.id, body: "looks right", channel: "ui" })]);
    expect(got.flags).toEqual([]);
    expect(got.history.map((h: any) => h.action)).toContain("create");
  });

  it("is not_found for an unknown id", async () => {
    const w = await mcpWorld();
    expect((await w.asAvery.call("get_entry", { entry_id: "NOPE" })).error.code).toBe("not_found");
  });
});

describe("search_entries", () => {
  it("searches by words and filters, newest first, with a cursor", async () => {
    const w = await mcpWorld();
    for (const [d, desc] of [["2026-12-01", "Water bill"], ["2026-12-02", "Electric bill"], ["2026-12-03", "Groceries"]] as const) {
      w.ui.createExpense({ date: d, amountCents: 1000, description: desc, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    }
    const bills = await w.asAvery.call("search_entries", { query: "bill" });
    expect(bills.entries.map((e: any) => e.description)).toEqual(["Electric bill", "Water bill"]);
    expect(bills.next_cursor).toBeNull();
    const first = await w.asAvery.call("search_entries", { limit: 2 });
    expect(first.entries).toHaveLength(2);
    const rest = await w.asAvery.call("search_entries", { limit: 2, cursor: first.next_cursor });
    expect(rest.entries.map((e: any) => e.description)).toEqual(["Water bill"]);
    expect((await w.asAvery.call("search_entries", { date_from: "2026-12-03" })).entries).toHaveLength(1);
    expect((await w.asAvery.call("search_entries", { status: "draft" })).entries).toEqual([]);
  });
});

describe("check_ynab_transactions", () => {
  it("returns the live Entry holding each id, or null", async () => {
    const w = await mcpWorld();
    const e = w.ui.confirmEntry(w.agent.createExpense({ date: "2026-12-01", amountCents: 1234, description: "Water", payerPartyId: w.t.riverside, categoryId: w.utilities.id, ynabTransactionId: "held" }).id);
    const res = await w.asAvery.call("check_ynab_transactions", { ids: ["held", "free"] });
    expect(res.results).toEqual([
      { ynab_transaction_id: "held", entry: { id: e.id, kind: "expense", status: "confirmed", date: "2026-12-01", amount_cents: 1234, description: "Water" } },
      { ynab_transaction_id: "free", entry: null },
    ]);
  });
});

describe("list_schedules", () => {
  it("lists each Schedule with its preview", async () => {
    const w = await mcpWorld();
    w.ui.createSchedule({ description: "Internet", amountCents: 6000, payerPartyId: w.t.riverside, categoryId: w.utilities.id, dayOfMonth: 15, firstDueDate: "2026-12-15" });
    const { schedules } = await w.asAvery.call("list_schedules");
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({ description: "Internet", amount_cents: 6000, paid_so_far_cents: 0, ended: false, next: { due_date: "2026-12-15", amount_cents: 6000 } });
  });
});
