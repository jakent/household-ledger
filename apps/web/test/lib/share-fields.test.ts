import { describe, expect, it } from "vitest";
import { previewShares, ruleFromField } from "../../src/lib/share-fields";

describe("ruleFromField", () => {
  it("refuses a fraction with denominator 0", () => expect(ruleFromField({ mode: "fraction", num: "1", den: "0", amount: "" })).toBeNull());
  it("accepts a denominator of 1", () => expect(ruleFromField({ mode: "fraction", num: "1", den: "1", amount: "" })).toEqual({ rule: "fraction", numerator: 1, denominator: 1 }));
  it("accepts an exact amount of 0", () => expect(ruleFromField({ mode: "amount", num: "", den: "", amount: "0" })).toEqual({ rule: "amount", amountCents: 0 }));
  it("refuses an amount that is not a number", () => expect(ruleFromField({ mode: "amount", num: "", den: "", amount: "abc" })).toBeNull());
  it("previews a Share of 0 as owing nothing", () => {
    expect(previewShares({ amountCents: 1000, payerPartyId: "a", partyIds: ["a", "b"], fields: { b: { mode: "amount", num: "", den: "", amount: "0" } } })).toMatchObject({ ok: true, owed: { b: 0 } });
  });
});
