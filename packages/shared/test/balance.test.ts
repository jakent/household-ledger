import { describe, expect, it } from "vitest";
import { balanceView, deriveBalances, type BalanceEntry } from "../src/index";

const expense = (payer: string, shares: Record<string, number>, over: Partial<BalanceEntry> = {}): BalanceEntry => ({
  kind: "expense",
  status: "confirmed",
  deletedAt: null,
  payerPartyId: payer,
  shares: Object.entries(shares).map(([partyId, owedCents]) => ({ partyId, owedCents })),
  ...over,
}) as BalanceEntry;

const settlement = (from: string, to: string, amountCents: number, over: Partial<BalanceEntry> = {}): BalanceEntry => ({
  kind: "settlement",
  status: "confirmed",
  deletedAt: null,
  payerPartyId: from,
  payeePartyId: to,
  amountCents,
  ...over,
}) as BalanceEntry;

describe("deriveBalances", () => {
  it("is empty with no entries", () => {
    expect(deriveBalances([])).toEqual([]);
  });

  it("makes each other Party owe the payer its Share", () => {
    const b = deriveBalances([expense("riverside", { riverside: 6000, hilltop: 4000 })]);
    expect(b).toEqual([{ debtorPartyId: "hilltop", creditorPartyId: "riverside", cents: 4000 }]);
  });

  it("nets Expenses paid in both directions", () => {
    const b = deriveBalances([
      expense("riverside", { riverside: 5000, hilltop: 5000 }),
      expense("hilltop", { riverside: 1500, hilltop: 8500 }),
    ]);
    expect(b).toEqual([{ debtorPartyId: "hilltop", creditorPartyId: "riverside", cents: 3500 }]);
  });

  it("reduces what is owed by a Settlement", () => {
    const b = deriveBalances([
      expense("riverside", { riverside: 5000, hilltop: 5000 }),
      settlement("hilltop", "riverside", 2000),
    ]);
    expect(b).toEqual([{ debtorPartyId: "hilltop", creditorPartyId: "riverside", cents: 3000 }]);
  });

  it("flips the direction when a Settlement goes past zero", () => {
    const b = deriveBalances([
      expense("riverside", { riverside: 5000, hilltop: 5000 }),
      settlement("hilltop", "riverside", 7000),
    ]);
    expect(b).toEqual([{ debtorPartyId: "riverside", creditorPartyId: "hilltop", cents: 2000 }]);
  });

  it("leaves out pairs that are square", () => {
    const b = deriveBalances([expense("riverside", { riverside: 5000, hilltop: 5000 }), settlement("hilltop", "riverside", 5000)]);
    expect(b).toEqual([]);
  });

  it("counts only confirmed, non-deleted Entries", () => {
    const b = deriveBalances([
      expense("riverside", { riverside: 0, hilltop: 1000 }, { status: "draft" }),
      expense("riverside", { riverside: 0, hilltop: 2000 }, { deletedAt: "2026-01-01T00:00:00.000Z" }),
      settlement("hilltop", "riverside", 4000, { status: "draft" }),
      expense("riverside", { riverside: 0, hilltop: 300 }),
    ]);
    expect(b).toEqual([{ debtorPartyId: "hilltop", creditorPartyId: "riverside", cents: 300 }]);
  });

  it("keeps each pair separate with three Parties", () => {
    const b = deriveBalances([expense("a", { a: 100, b: 200, c: 300 }), settlement("c", "b", 50)]);
    // c owed b nothing, so c's Settlement to b flips: b now owes c.
    expect(b).toEqual([
      { debtorPartyId: "b", creditorPartyId: "a", cents: 200 },
      { debtorPartyId: "c", creditorPartyId: "a", cents: 300 },
      { debtorPartyId: "b", creditorPartyId: "c", cents: 50 },
    ]);
  });
});

describe("deriveBalances with several payers", () => {
  it("nets Expenses from different payers within one pair across three Parties", () => {
    const b = deriveBalances([
      expense("a", { a: 100, b: 400, c: 500 }),
      expense("b", { a: 250, b: 50, c: 200 }),
      expense("c", { a: 0, b: 100, c: 900 }),
    ]);
    // a-b: b owes a 400, a owes b 250 -> b owes a 150. a-c: c owes a 500. b-c: c owes b 200, b owes c 100 -> c owes b 100.
    expect(b).toEqual([
      { debtorPartyId: "b", creditorPartyId: "a", cents: 150 },
      { debtorPartyId: "c", creditorPartyId: "a", cents: 500 },
      { debtorPartyId: "c", creditorPartyId: "b", cents: 100 },
    ]);
  });

  it("throws on a negative owed amount", () => {
    expect(() => deriveBalances([expense("a", { a: 100, b: -5 })])).toThrow(/negative/i);
  });
});

describe("balanceView", () => {
  const balances = deriveBalances([expense("a", { a: 100, b: 200, c: 300 }), settlement("b", "c", 50)]);

  it("says who owes this Party and whom it owes", () => {
    expect(balanceView(balances, "a")).toEqual([
      { otherPartyId: "b", direction: "owes_you", cents: 200 },
      { otherPartyId: "c", direction: "owes_you", cents: 300 },
    ]);
    expect(balanceView(balances, "b")).toEqual([
      { otherPartyId: "a", direction: "you_owe", cents: 200 },
      { otherPartyId: "c", direction: "owes_you", cents: 50 },
    ]);
  });

  it("is empty for a Party with nothing outstanding", () => {
    expect(balanceView([], "a")).toEqual([]);
  });
});
