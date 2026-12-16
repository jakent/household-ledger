import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";

describe("Balance", () => {
  it("derives from confirmed, non-deleted Entries and counts Drafts and open Flags", () => {
    const w = makeWorld();
    const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
    const mk = (amountCents: number, payerPartyId: string, as = w.avery) => as.createExpense({ date: "2026-01-04", amountCents, payerPartyId, categoryId: cat.id });
    expect(w.avery.getBalance()).toEqual({ pairs: [], draftCount: 0, openFlagCount: 0 });

    mk(1000, w.riverside); // Hilltop owes 500
    const gone = mk(4000, w.riverside);
    w.avery.deleteEntry(gone.id);
    w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-01-04", amountCents: 9000, payerPartyId: w.riverside, categoryId: cat.id });
    w.as("Casey").createSettlement({ date: "2026-01-05", amountCents: 700, payerPartyId: w.hilltop, payeePartyId: w.riverside });
    const flagged = mk(200, w.hilltop); // Riverside owes 100
    w.avery.raiseFlag(flagged.id, "check this");

    const b = w.avery.getBalance();
    // 500 - 700 + (-100): Hilltop is overpaid by 300, so Riverside owes Hilltop 300
    expect(b.pairs).toEqual([{ debtorPartyId: w.riverside, creditorPartyId: w.hilltop, cents: 300 }]);
    expect(b.draftCount).toBe(1);
    expect(b.openFlagCount).toBe(1);
  });

  it("ignores another Household entirely", async () => {
    const { makeOtherHousehold } = await import("./fixtures");
    const w = makeWorld();
    const other = makeOtherHousehold(w.db);
    other.hdb.createSettlement({ date: "2026-01-05", amountCents: 700, payerPartyId: other.elm, payeePartyId: other.oak });
    expect(w.avery.getBalance().pairs).toEqual([]);
    expect(other.hdb.getBalance().pairs).toHaveLength(1);
  });

  it("can show the Balance as if some Drafts were confirmed, without confirming them", () => {
    const w = makeWorld();
    const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
    const agent = w.as("Casey", "mcp", "Claude");
    const d = agent.createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id });
    const confirmed = w.avery.createExpense({ date: "2026-01-04", amountCents: 400, payerPartyId: w.riverside, categoryId: cat.id });
    const after = w.avery.getBalance({ assumeConfirmed: [d.id, confirmed.id] });
    expect(after.pairs).toEqual([{ debtorPartyId: w.hilltop, creditorPartyId: w.riverside, cents: 700 }]);
    expect(after.draftCount).toBe(1);
    expect(w.avery.getBalance().pairs).toEqual([{ debtorPartyId: w.hilltop, creditorPartyId: w.riverside, cents: 200 }]);
  });

  it("refuses unknown, other-Household or deleted Entries in assumeConfirmed", async () => {
    const { makeOtherHousehold } = await import("./fixtures");
    const { refusal } = await import("./helpers");
    const w = makeWorld();
    const other = makeOtherHousehold(w.db);
    expect(refusal(() => w.avery.getBalance({ assumeConfirmed: [other.entry.id] })).code).toBe("not_found");
    expect(refusal(() => w.avery.getBalance({ assumeConfirmed: ["nope"] })).code).toBe("not_found");
  });
});
