import { describe, expect, it } from "vitest";
import { describePair } from "../src/mcp/pairs";

const parties = { A: "Riverside", B: "Hilltop", C: "Elm" };

describe("describePair", () => {
  it("is positive and says 'You owe' when the caller's Party is the debtor", () => {
    expect(describePair(parties, "B", { debtorPartyId: "B", creditorPartyId: "A", cents: 1500 })).toEqual({
      debtorPartyId: "B", creditorPartyId: "A", cents: 1500, text: "Hilltop owes Riverside $15.00", youOweCents: 1500, youText: "You (Hilltop) owe Riverside $15.00",
    });
  });

  it("is negative and says 'owes you' when the caller's Party is the creditor", () => {
    expect(describePair(parties, "A", { debtorPartyId: "B", creditorPartyId: "A", cents: 1500 })).toMatchObject({
      youOweCents: -1500, youText: "Hilltop owes you (Riverside) $15.00",
    });
  });

  it("says square for a settled pair, from either side", () => {
    expect(describePair(parties, "A", { debtorPartyId: "B", creditorPartyId: "A", cents: 0 })).toMatchObject({ youOweCents: 0, youText: "You're square with Hilltop" });
    expect(describePair(parties, "B", { debtorPartyId: "B", creditorPartyId: "A", cents: 0 })).toMatchObject({ youOweCents: 0, youText: "You're square with Riverside" });
  });

  it("leaves a pair that does not involve the caller neutral", () => {
    expect(describePair(parties, "C", { debtorPartyId: "B", creditorPartyId: "A", cents: 1500 })).toMatchObject({ youOweCents: null, youText: "Hilltop owes Riverside $15.00" });
  });
});
