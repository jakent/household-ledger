import { describe, expect, it } from "vitest";
import { expensePatch, newExpenseBody, newSettlementBody, settlementPatch, type ExpenseValues } from "../../src/lib/entry-values";
import { AVERY, GROCERIES, HILLTOP, RIVERSIDE, entry } from "../fakeApi";

const half = { rule: "fraction", numerator: 1, denominator: 2 } as const;
const base = (over: Partial<ExpenseValues> = {}): ExpenseValues => ({
  date: "2026-12-10", amountCents: 10000, description: "Groceries", payerPartyId: RIVERSIDE, paidByPersonId: AVERY, categoryId: GROCERIES,
  shares: { [HILLTOP]: half }, sharesOverridden: false, note: "", ...over,
});

describe("expensePatch", () => {
  const e = entry({ id: "e1" });
  it("is empty when nothing changed", () => expect(expensePatch(e, base())).toEqual({}));
  it("names only the fields that changed", () => {
    expect(expensePatch(e, base({ amountCents: 9000, description: "Shop" }))).toEqual({ amountCents: 9000, description: "Shop" });
  });
  it("sends the Shares and paying Person again when the payer changes", () => {
    const v = base({ payerPartyId: HILLTOP, paidByPersonId: null, shares: { [RIVERSIDE]: half } });
    expect(expensePatch(e, v)).toEqual({ payerPartyId: HILLTOP, paidByPersonId: null, shares: { [RIVERSIDE]: half } });
  });
  it("sends the Shares when they differ from the stored ones", () => {
    const third = { rule: "fraction", numerator: 1, denominator: 3 } as const;
    expect(expensePatch(e, base({ shares: { [HILLTOP]: third }, sharesOverridden: true }))).toEqual({ shares: { [HILLTOP]: third } });
  });
  it("leaves the Shares out when the Person re-typed the same ones", () => {
    expect(expensePatch(e, base({ sharesOverridden: true }))).toEqual({});
  });
  it("clears the Category with null", () => expect(expensePatch(e, base({ categoryId: null }))).toEqual({ categoryId: null }));
});

describe("newExpenseBody", () => {
  it("omits empty optional fields and the Shares the Category supplies", () => {
    expect(newExpenseBody(base({ description: "" }))).toEqual({ kind: "expense", date: "2026-12-10", amountCents: 10000, payerPartyId: RIVERSIDE, paidByPersonId: AVERY, categoryId: GROCERIES });
  });
  it("sends the Shares when overridden or when there is no Category", () => {
    expect((newExpenseBody(base({ sharesOverridden: true })) as { shares: unknown }).shares).toEqual({ [HILLTOP]: half });
    expect((newExpenseBody(base({ categoryId: null })) as { shares: unknown }).shares).toEqual({ [HILLTOP]: half });
  });
});

describe("settlements", () => {
  const s = entry({ id: "s1", kind: "settlement", payerPartyId: HILLTOP, payeePartyId: RIVERSIDE, settlementMethod: "zelle", amountCents: 5000, shares: [], categoryId: null });
  const v = { date: "2026-12-10", amountCents: 5000, payerPartyId: HILLTOP, payeePartyId: RIVERSIDE, method: "zelle" as const };
  it("patches only the amount and leaves the method alone", () => expect(settlementPatch(s, { ...v, amountCents: 4000 })).toEqual({ amountCents: 4000 }));
  it("keeps no method as no method", () => expect(settlementPatch({ ...s, settlementMethod: null }, { ...v, method: null })).toEqual({}));
  it("changes the method, or clears it", () => {
    expect(settlementPatch(s, { ...v, method: "cash" })).toEqual({ settlementMethod: "cash" });
    expect(settlementPatch(s, { ...v, method: null })).toEqual({ settlementMethod: null });
  });
  it("builds the new Settlement, leaving out an empty method", () => {
    expect(newSettlementBody(v)).toEqual({ kind: "settlement", date: "2026-12-10", amountCents: 5000, payerPartyId: HILLTOP, payeePartyId: RIVERSIDE, method: "zelle" });
    expect("method" in newSettlementBody({ ...v, method: null })).toBe(false);
  });
});
