import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

function worldWithCategories() {
  const w = makeWorld();
  const groceries = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const cleaning = w.avery.createCategory({
    name: "Cleaning",
    shares: { [w.riverside]: half, [w.hilltop]: { rule: "amount", amountCents: 4000 } },
  });
  return { w, groceries, cleaning };
}

describe("creating an Expense", () => {
  it("resolves Shares from the Category defaults, the payer taking the remainder", () => {
    const { w, groceries } = worldWithCategories();
    const e = w.avery.createExpense({ date: "2026-01-04", amountCents: 8437, description: "Groceries", payerPartyId: w.riverside, categoryId: groceries.id });
    expect(e.status).toBe("confirmed");
    expect(e.createdChannel).toBe("ui");
    expect(e.confirmedByPersonId).toBe(w.person("Avery"));
    expect(e.shares).toEqual([
      { partyId: w.riverside, rule: "remainder", owedCents: 4219 },
      { partyId: w.hilltop, rule: half, owedCents: 4218 },
    ].sort((a, b) => (a.partyId < b.partyId ? -1 : 1)));
  });

  it("uses explicit Shares over the Category defaults", () => {
    const { w, cleaning } = worldWithCategories();
    const e = w.avery.createExpense({ date: "2026-01-04", amountCents: 10000, payerPartyId: w.riverside, categoryId: cleaning.id, shares: { [w.hilltop]: { rule: "amount", amountCents: 1000 } } });
    expect(e.shares.find((s) => s.partyId === w.hilltop)!.owedCents).toBe(1000);
    expect(e.shares.find((s) => s.partyId === w.riverside)!.owedCents).toBe(9000);
  });

  it("refuses with no Shares and no Category", () => {
    const w = makeWorld();
    expect(refusal(() => w.avery.createExpense({ date: "2026-01-04", amountCents: 500, payerPartyId: w.riverside })).code).toBe("no_shares_and_no_category");
  });

  it("refuses Shares that exceed the amount", () => {
    const w = makeWorld();
    const err = refusal(() => w.avery.createExpense({ date: "2026-01-04", amountCents: 500, payerPartyId: w.riverside, shares: { [w.hilltop]: { rule: "amount", amountCents: 501 } } }));
    expect(err.code).toBe("invalid_shares");
  });

  it("refuses a bad amount or date as invalid_input", () => {
    const { w, groceries } = worldWithCategories();
    const base = { payerPartyId: w.riverside, categoryId: groceries.id };
    expect(refusal(() => w.avery.createExpense({ ...base, date: "2026-01-04", amountCents: 0 })).code).toBe("invalid_input");
    expect(refusal(() => w.avery.createExpense({ ...base, date: "2026-02-30", amountCents: 100 })).code).toBe("invalid_input");
  });

  it("writes a Draft with the agent as Source when the channel is mcp", () => {
    const { w, groceries } = worldWithCategories();
    const e = w.as("Casey", "mcp", "Claude (phone)").createExpense({ date: "2026-01-04", amountCents: 2000, payerPartyId: w.hilltop, categoryId: groceries.id, sourceChat: "December review" });
    expect(e).toMatchObject({ status: "draft", createdChannel: "mcp", sourceAgent: "Claude (phone)", sourceChat: "December review", confirmedAt: null, confirmedByPersonId: null });
  });

  it("creates confirmed Entries for the schedule and import channels with no person", () => {
    const { w, groceries } = worldWithCategories();
    const e = w.as(null, "import").createExpense({ date: "2026-01-04", amountCents: 2000, payerPartyId: w.hilltop, categoryId: groceries.id });
    expect(e).toMatchObject({ status: "confirmed", createdByPersonId: null, confirmedByPersonId: null, createdChannel: "import" });
    expect(e.confirmedAt).not.toBeNull();
  });
});

describe("creating a Settlement", () => {
  it("stores a confirmed Settlement with no Shares", () => {
    const w = makeWorld();
    const s = w.as("Casey").createSettlement({ date: "2026-01-30", amountCents: 5000, payerPartyId: w.hilltop, payeePartyId: w.riverside, method: "venmo" });
    expect(s).toMatchObject({ kind: "settlement", status: "confirmed", payeePartyId: w.riverside, settlementMethod: "venmo", shares: [] });
  });

  it("refuses paying your own Party", () => {
    const w = makeWorld();
    expect(refusal(() => w.avery.createSettlement({ date: "2026-01-30", amountCents: 5000, payerPartyId: w.hilltop, payeePartyId: w.hilltop })).code).toBe("invalid_input");
  });
});
