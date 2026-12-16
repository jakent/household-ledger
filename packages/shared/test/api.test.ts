import { describe, expect, it } from "vitest";
import { BalanceQuery, EntryPatch, EntrySearchQuery, NewCategory, NewExpense, NewSettlement, RestoreEntry } from "../src/index";

const expense = { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: "p1", categoryId: "c1" };
const settlement = { kind: "settlement", date: "2026-12-01", amountCents: 100, payerPartyId: "p1", payeePartyId: "p2" };
const ok = (r: { success: boolean }) => r.success;

describe("a Person's Entries have no Source", () => {
  it.each(["sourceChat", "ynabTransactionId", "duplicateReason"])("%s is refused on a new Expense, a new Settlement and an edit", (field) => {
    expect(ok(NewExpense.safeParse({ ...expense, [field]: "x" }))).toBe(false);
    expect(ok(NewSettlement.safeParse({ ...settlement, [field]: "x" }))).toBe(false);
    expect(ok(EntryPatch.safeParse({ [field]: "x" }))).toBe(false);
  });

  it("a restore may still give a duplicateReason", () => {
    expect(ok(RestoreEntry.safeParse({ duplicateReason: "x" }))).toBe(true);
  });
});

describe("bounds", () => {
  it("an amount is 1 to 100,000,000,000 cents", () => {
    for (const amountCents of [0, 100_000_000_001]) {
      expect(ok(NewExpense.safeParse({ ...expense, amountCents })), `expense ${amountCents}`).toBe(false);
      expect(ok(NewSettlement.safeParse({ ...settlement, amountCents })), `settlement ${amountCents}`).toBe(false);
      expect(ok(EntryPatch.safeParse({ amountCents })), `patch ${amountCents}`).toBe(false);
    }
    expect(ok(NewExpense.safeParse({ ...expense, amountCents: 100_000_000_000 }))).toBe(true);
    expect(ok(NewExpense.safeParse({ ...expense, amountCents: 1 }))).toBe(true);
  });

  const shares = (rule: unknown) => ({ name: "x", shares: { a: rule } });
  it("a fraction's numerator and denominator are at most 1,000,000", () => {
    expect(ok(NewCategory.safeParse(shares({ rule: "fraction", numerator: 1_000_001, denominator: 1_000_001 })))).toBe(false);
    expect(ok(NewCategory.safeParse(shares({ rule: "fraction", numerator: 1, denominator: 1_000_001 })))).toBe(false);
    expect(ok(NewCategory.safeParse(shares({ rule: "fraction", numerator: 1_000_001, denominator: 1_000_000 })))).toBe(false);
    expect(ok(NewCategory.safeParse(shares({ rule: "fraction", numerator: 1_000_000, denominator: 1_000_000 })))).toBe(true);
  });

  it("a Share amount is at most 100,000,000,000 cents", () => {
    expect(ok(NewCategory.safeParse(shares({ rule: "amount", amountCents: 100_000_000_001 })))).toBe(false);
    expect(ok(NewCategory.safeParse(shares({ rule: "amount", amountCents: 100_000_000_000 })))).toBe(true);
  });

  it("limit is an integer 1 to 200", () => {
    for (const limit of ["0", "201", "1.5", "-1", ""]) expect(ok(EntrySearchQuery.safeParse({ limit })), limit).toBe(false);
    for (const limit of ["1", "200"]) expect(ok(EntrySearchQuery.safeParse({ limit })), limit).toBe(true);
  });

  it("assumeConfirmed names at most 200 Drafts", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`).join(",");
    expect(ok(BalanceQuery.safeParse({ assumeConfirmed: ids(201) }))).toBe(false);
    expect(ok(BalanceQuery.safeParse({ assumeConfirmed: ids(200) }))).toBe(true);
  });

  it("dates are real calendar dates, in every request that takes one", () => {
    for (const bad of ["2026-02-30", "2026-13-01", "2026-00-10"]) {
      expect(ok(EntrySearchQuery.safeParse({ dateFrom: bad })), `dateFrom ${bad}`).toBe(false);
      expect(ok(EntrySearchQuery.safeParse({ dateTo: bad })), `dateTo ${bad}`).toBe(false);
      expect(ok(NewExpense.safeParse({ ...expense, date: bad })), `date ${bad}`).toBe(false);
    }
    expect(ok(EntrySearchQuery.safeParse({ dateFrom: "2028-02-29" }))).toBe(true);
  });
});
