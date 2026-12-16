import { describe, expect, it } from "vitest";
import { resolveShares, type ShareRule } from "../src/index";

const half: ShareRule = { rule: "fraction", numerator: 1, denominator: 2 };
const third: ShareRule = { rule: "fraction", numerator: 1, denominator: 3 };

function owed(r: ReturnType<typeof resolveShares>) {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`);
  return r.owedCents;
}

describe("resolveShares", () => {
  it("splits evenly with a fraction and the payer takes the rest", () => {
    const r = resolveShares({ amountCents: 10000, payerPartyId: "riverside", partyIds: ["riverside", "hilltop"], rules: { hilltop: half } });
    expect(owed(r)).toEqual({ riverside: 5000, hilltop: 5000 });
  });

  it("rounds a non-payer down and gives the payer the remainder", () => {
    const r = resolveShares({ amountCents: 1001, payerPartyId: "riverside", partyIds: ["riverside", "hilltop"], rules: { hilltop: half } });
    expect(owed(r)).toEqual({ riverside: 501, hilltop: 500 });
  });

  it("rounds each non-payer down on its own", () => {
    const r = resolveShares({
      amountCents: 1000,
      payerPartyId: "a",
      partyIds: ["a", "b", "c"],
      rules: { b: third, c: third },
    });
    expect(owed(r)).toEqual({ a: 334, b: 333, c: 333 });
  });

  it("uses an exact amount rule as given", () => {
    const r = resolveShares({
      amountCents: 12000,
      payerPartyId: "hilltop",
      partyIds: ["riverside", "hilltop"],
      rules: { riverside: { rule: "amount", amountCents: 4500 } },
    });
    expect(owed(r)).toEqual({ riverside: 4500, hilltop: 7500 });
  });

  it("ignores the payer's own rule", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], rules: { a: third, b: half } });
    expect(owed(r)).toEqual({ a: 500, b: 500 });
  });

  it("lets the payer owe nothing when the non-payers take it all", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], rules: { b: { rule: "fraction", numerator: 1, denominator: 1 } } });
    expect(owed(r)).toEqual({ a: 0, b: 1000 });
  });

  it("always sums to the amount", () => {
    for (let amount = 1; amount < 400; amount += 7) {
      const r = resolveShares({ amountCents: amount, payerPartyId: "a", partyIds: ["a", "b", "c"], rules: { b: third, c: { rule: "fraction", numerator: 2, denominator: 7 } } });
      expect(Object.values(owed(r)).reduce((s, n) => s + n, 0)).toBe(amount);
    }
  });

  it("refuses when non-payers owe more than the amount", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], rules: { b: { rule: "amount", amountCents: 1001 } } });
    expect(r).toEqual({ ok: false, error: { code: "non_payers_exceed_amount" } });
  });

  it("refuses when a non-payer has no rule", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b", "c"], rules: { b: half } });
    expect(r).toEqual({ ok: false, error: { code: "missing_rule", partyId: "c" } });
  });

  it.each<[string, ShareRule]>([
    ["zero denominator", { rule: "fraction", numerator: 0, denominator: 0 }],
    ["numerator above denominator", { rule: "fraction", numerator: 3, denominator: 2 }],
    ["negative numerator", { rule: "fraction", numerator: -1, denominator: 2 }],
    ["fractional numerator", { rule: "fraction", numerator: 0.5, denominator: 2 }],
    ["negative amount", { rule: "amount", amountCents: -1 }],
    ["fractional amount", { rule: "amount", amountCents: 1.5 }],
  ])("refuses an invalid rule: %s", (_name, rule) => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], rules: { b: rule } });
    expect(r).toEqual({ ok: false, error: { code: "invalid_rule", partyId: "b" } });
  });

  it("refuses a payer that is not a Party of the Household", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "z", partyIds: ["a", "b"], rules: {} });
    expect(r).toEqual({ ok: false, error: { code: "payer_not_in_parties" } });
  });

  it("refuses an amount that is not a positive whole number of cents", () => {
    for (const amountCents of [0, -5, 1.5]) {
      const r = resolveShares({ amountCents, payerPartyId: "a", partyIds: ["a", "b"], rules: { b: half } });
      expect(r).toEqual({ ok: false, error: { code: "invalid_amount" } });
    }
  });

  it("refuses duplicate Parties", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b", "b"], rules: { b: half } });
    expect(r).toEqual({ ok: false, error: { code: "duplicate_party", partyId: "b" } });
  });

  it("refuses a rule for a Party that is not in the Household", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], rules: { b: half, z: half } });
    expect(r).toEqual({ ok: false, error: { code: "unknown_party", partyId: "z" } });
  });

  it("refuses non-payer fractions that add to more than the whole", () => {
    const twoThirds: ShareRule = { rule: "fraction", numerator: 2, denominator: 3 };
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b", "c"], rules: { b: twoThirds, c: twoThirds } });
    expect(r).toEqual({ ok: false, error: { code: "non_payers_exceed_amount" } });
  });

  it("accepts an amount rule exactly equal to the total", () => {
    const r = resolveShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], rules: { b: { rule: "amount", amountCents: 1000 } } });
    expect(owed(r)).toEqual({ a: 0, b: 1000 });
  });

  it("mixes amount and fraction rules across three Parties", () => {
    const r = resolveShares({ amountCents: 10001, payerPartyId: "a", partyIds: ["a", "b", "c"], rules: { b: { rule: "amount", amountCents: 2500 }, c: half } });
    expect(owed(r)).toEqual({ a: 2501, b: 2500, c: 5000 });
  });

  it("splits an odd-cent amount in thirds with the payer in the middle", () => {
    const r = resolveShares({ amountCents: 1001, payerPartyId: "b", partyIds: ["a", "b", "c"], rules: { a: third, c: third } });
    expect(owed(r)).toEqual({ a: 333, b: 335, c: 333 });
  });
});

describe("limits", () => {
  const parties = ["a", "b"];
  it("an amount over 100,000,000,000 cents is invalid_amount", () => {
    expect(resolveShares({ amountCents: 100_000_000_001, payerPartyId: "a", partyIds: parties, rules: { b: half } })).toEqual({ ok: false, error: { code: "invalid_amount" } });
    expect(resolveShares({ amountCents: 100_000_000_000, payerPartyId: "a", partyIds: parties, rules: { b: half } }).ok).toBe(true);
  });
});
