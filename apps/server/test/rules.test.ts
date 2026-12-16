import { describe, expect, it } from "vitest";
import { columnsToRule, ruleToColumns } from "../src/db/rules";

describe("rule columns", () => {
  it("stores a fraction in numerator and denominator", () => {
    expect(ruleToColumns({ rule: "fraction", numerator: 1, denominator: 2 })).toEqual({ rule: "fraction", numerator: 1, denominator: 2, amountCents: null });
  });
  it("stores an amount in amount_cents", () => {
    expect(ruleToColumns({ rule: "amount", amountCents: 4500 })).toEqual({ rule: "amount", numerator: null, denominator: null, amountCents: 4500 });
  });
  it("stores the payer's remainder with no numbers", () => {
    expect(ruleToColumns("remainder")).toEqual({ rule: "remainder", numerator: null, denominator: null, amountCents: null });
  });
  it("reads every shape back", () => {
    for (const rule of [{ rule: "fraction", numerator: 2, denominator: 3 }, { rule: "amount", amountCents: 0 }, "remainder"] as const) {
      expect(columnsToRule(ruleToColumns(rule))).toEqual(rule);
    }
  });
  it("refuses columns that fit no shape", () => {
    expect(() => columnsToRule({ rule: "fraction", numerator: null, denominator: 2, amountCents: null })).toThrow();
    expect(() => columnsToRule({ rule: "amount", numerator: null, denominator: null, amountCents: null })).toThrow();
  });
});
