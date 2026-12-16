import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

function setup() {
  const w = makeWorld();
  const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const agent = w.as("Casey", "mcp", "Claude");
  const base = { date: "2026-01-04", amountCents: 4237, description: "Electric", payerPartyId: w.riverside, categoryId: cat.id };
  return { w, cat, agent, base };
}

describe("the YNAB duplicate rule", () => {
  it("refuses a YNAB id held by another live Entry, naming it", () => {
    const { w, base } = setup();
    const first = w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    const err = refusal(() => w.importer.createExpense({ ...base, ynabTransactionId: "y1" }));
    expect(err.code).toBe("duplicate_ynab_transaction");
    expect(err.details.entry).toEqual({ id: first.id, kind: "expense", status: "confirmed", date: "2026-01-04", amountCents: 4237, description: "Electric" });
  });

  it("counts Drafts as holders, for Settlements too", () => {
    const { w, agent, base } = setup();
    agent.createExpense({ ...base, ynabTransactionId: "y1" });
    expect(refusal(() => w.importer.createSettlement({ date: "2026-01-04", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside, ynabTransactionId: "y1" })).code).toBe("duplicate_ynab_transaction");
  });

  it("accepts a repeat with a duplicate_reason and records it in History", () => {
    const { w, base } = setup();
    w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    const second = w.importer.createExpense({ ...base, ynabTransactionId: "y1", duplicateReason: "Two separate charges" });
    expect(second.duplicateReason).toBe("Two separate charges");
    expect(w.avery.getHistory({ kind: "entry", id: second.id })[0]!.reason).toBe("Two separate charges");
  });

  it("does not store a reason when nothing held the id", () => {
    const { w, base } = setup();
    expect(w.importer.createExpense({ ...base, ynabTransactionId: "y9", duplicateReason: "just in case" }).duplicateReason).toBeNull();
  });

  it("ignores discarded and deleted Entries", () => {
    const { w, agent, base } = setup();
    const draft = agent.createExpense({ ...base, ynabTransactionId: "y1" });
    agent.discardEntry(draft.id);
    const confirmed = w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    w.avery.deleteEntry(confirmed.id);
    expect(w.importer.createExpense({ ...base, ynabTransactionId: "y1" }).ynabTransactionId).toBe("y1");
  });

  it("checks a batch of ids, in order, with the holding Entry or null", () => {
    const { w, base } = setup();
    const e = w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    expect(w.avery.checkYnabTransactions(["y2", "y1"])).toEqual([
      { ynabTransactionId: "y2", entry: null },
      { ynabTransactionId: "y1", entry: { id: e.id, kind: "expense", status: "confirmed", date: "2026-01-04", amountCents: 4237, description: "Electric" } },
    ]);
  });

  it("enforces it when an edit sets a YNAB id", () => {
    const { w, base } = setup();
    w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    const other = w.avery.createExpense(base);
    expect(refusal(() => w.importer.editEntry(other.id, { ynabTransactionId: "y1" })).code).toBe("duplicate_ynab_transaction");
    expect(w.importer.editEntry(other.id, { ynabTransactionId: "y1", duplicateReason: "second charge" }).duplicateReason).toBe("second charge");
  });
});

describe("near-duplicate warning", () => {
  it("finds other live Entries with the same amount within 3 days", () => {
    const { w, base } = setup();
    const near = w.avery.createExpense({ ...base, date: "2026-01-01" });
    w.avery.createExpense({ ...base, date: "2025-12-31" });
    w.avery.createExpense({ ...base, date: "2026-01-02", amountCents: 4238 });
    const gone = w.avery.createExpense({ ...base, date: "2026-01-05" });
    w.avery.deleteEntry(gone.id);
    const self = w.avery.createExpense(base);
    expect(w.avery.findNearDuplicates({ amountCents: 4237, date: "2026-01-04", exceptEntryId: self.id }).map((e) => e.id)).toEqual([near.id]);
  });
});

describe("editing in a duplicate reason", () => {
  it("records the reason in History", () => {
    const { w, base } = setup();
    w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    const other = w.avery.createExpense(base);
    w.importer.editEntry(other.id, { ynabTransactionId: "y1", duplicateReason: "second charge" });
    expect(w.avery.getHistory({ kind: "entry", id: other.id }).at(-1)).toMatchObject({ action: "edit", reason: "second charge" });
  });
});
