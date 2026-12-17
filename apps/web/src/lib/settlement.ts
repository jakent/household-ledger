import { balanceView, type PairBalance } from "@hl/shared";

export interface SettlementStart { fromPartyId: string; toPartyId: string; cents: number | null }

/** The Settlement that brings your Balance to square: the full amount, from whoever owes (none when square). */
export function settlementPrefill(pairs: readonly PairBalance[], myPartyId: string, parties: readonly { id: string }[]): SettlementStart {
  const row = balanceView(pairs, myPartyId)[0];
  if (row) {
    return row.direction === "you_owe"
      ? { fromPartyId: myPartyId, toPartyId: row.otherPartyId, cents: row.cents }
      : { fromPartyId: row.otherPartyId, toPartyId: myPartyId, cents: row.cents };
  }
  return { fromPartyId: myPartyId, toPartyId: parties.find((p) => p.id !== myPartyId)!.id, cents: null };
}

/** The payee: the Balance's own counterpart until the sender changes, then any other Party. */
export function settlementPayee(partyIds: readonly string[], from: string, start: Pick<SettlementStart, "fromPartyId" | "toPartyId">): string {
  return from === start.fromPartyId ? start.toPartyId : partyIds.find((id) => id !== from)!;
}
