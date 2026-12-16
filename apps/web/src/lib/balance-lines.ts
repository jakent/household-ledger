import { balanceView, formatCents, type PairBalance } from "@hl/shared";
import type { Labels } from "./labels";

export interface BalanceLine { text: string; amount: string; direction: "you_owe" | "owes_you"; cents: number; otherPartyId: string }

/** What the signed-in Person's Party owes or is owed, one line per other Party; none means square. */
export function balanceLines(pairs: readonly PairBalance[], myPartyId: string, labels: Labels): BalanceLine[] {
  return balanceView(pairs, myPartyId).map((r) => ({
    text: r.direction === "you_owe" ? `You owe ${labels.party(r.otherPartyId)}` : `${labels.party(r.otherPartyId)} owes you`,
    amount: formatCents(r.cents), direction: r.direction, cents: r.cents, otherPartyId: r.otherPartyId,
  }));
}
