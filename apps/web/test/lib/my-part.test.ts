import { describe, expect, it } from "vitest";
import { myPart, myPartText } from "../../src/lib/my-part";
import { HILLTOP, RIVERSIDE, entry } from "../fakeApi";

describe("myPart", () => {
  const e = entry({ id: "e", amountCents: 10001 });
  it("is what the other Party owes when you paid", () => expect(myPart(e, RIVERSIDE)).toEqual({ direction: "owed_to_you", cents: 5000 }));
  it("is what you owe when the other Party paid", () => expect(myPart(e, HILLTOP)).toEqual({ direction: "you_owe", cents: 5000 }));
  it("is nothing for a Draft, a deleted Entry or a Settlement", () => {
    expect(myPart(entry({ id: "d", status: "draft" }), HILLTOP)).toBeNull();
    expect(myPart(entry({ id: "x", deletedAt: "2026-12-11T00:00:00Z" }), HILLTOP)).toBeNull();
    expect(myPart(entry({ id: "s", kind: "settlement", payeePartyId: HILLTOP, shares: [] }), HILLTOP)).toBeNull();
  });
  it("is nothing when your Share is zero", () => {
    expect(myPart(entry({ id: "z", shares: [{ partyId: HILLTOP, rule: { rule: "amount", amountCents: 0 }, owedCents: 0 }, { partyId: RIVERSIDE, rule: "remainder", owedCents: 10000 }] }), RIVERSIDE)).toBeNull();
  });
  it("words it", () => {
    expect(myPartText({ direction: "you_owe", cents: 2109 })).toBe("you owe $21.09");
    expect(myPartText({ direction: "owed_to_you", cents: 2109 })).toBe("owed to you $21.09");
  });
});
