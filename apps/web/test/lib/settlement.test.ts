import { describe, expect, it } from "vitest";
import { settlementPayee, settlementPrefill } from "../../src/lib/settlement";
import { HILLTOP, RIVERSIDE } from "../fakeApi";

describe("settlementPrefill", () => {
  const parties = [{ id: RIVERSIDE }, { id: HILLTOP }];
  it("sends the whole Balance from the debtor when you owe", () => {
    expect(settlementPrefill([{ debtorPartyId: RIVERSIDE, creditorPartyId: HILLTOP, cents: 4237 }], RIVERSIDE, parties)).toEqual({ fromPartyId: RIVERSIDE, toPartyId: HILLTOP, cents: 4237 });
  });
  it("sends it from the other Party when they owe", () => {
    expect(settlementPrefill([{ debtorPartyId: HILLTOP, creditorPartyId: RIVERSIDE, cents: 1000 }], RIVERSIDE, parties)).toEqual({ fromPartyId: HILLTOP, toPartyId: RIVERSIDE, cents: 1000 });
  });
  it("starts empty from you to the other Party when square", () => {
    expect(settlementPrefill([], RIVERSIDE, parties)).toEqual({ fromPartyId: RIVERSIDE, toPartyId: HILLTOP, cents: null });
  });
  it("ignores pairs that do not involve you", () => {
    expect(settlementPrefill([{ debtorPartyId: "x", creditorPartyId: "y", cents: 5 }], RIVERSIDE, parties).cents).toBeNull();
  });
});

describe("settlementPayee", () => {
  const initial = { fromPartyId: RIVERSIDE, toPartyId: "party-third" };
  const ids = [RIVERSIDE, HILLTOP, "party-third"];
  it("keeps the Balance's counterpart while the sender is unchanged", () => expect(settlementPayee(ids, RIVERSIDE, initial)).toBe("party-third"));
  it("is another Party once the sender changes", () => expect(settlementPayee(ids, HILLTOP, initial)).toBe(RIVERSIDE));
});
