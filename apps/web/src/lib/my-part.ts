import { balanceView, deriveBalances, formatCents, type EntryView } from "@hl/shared";

export interface MyPart { direction: "you_owe" | "owed_to_you"; cents: number }

/** What one Expense means for the caller's Party, by the Balance rules; none for a Draft, a deleted Entry, a Settlement or a zero Share. */
export function myPart(e: EntryView, myPartyId: string): MyPart | null {
  if (e.kind !== "expense") return null;
  const pairs = deriveBalances([{ kind: "expense", status: e.status, deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, shares: e.shares.map((s) => ({ partyId: s.partyId, owedCents: s.owedCents })) }]);
  const rows = balanceView(pairs, myPartyId);
  const sum = (direction: "you_owe" | "owes_you") => rows.filter((r) => r.direction === direction).reduce((n, r) => n + r.cents, 0);
  const owe = sum("you_owe");
  const owed = sum("owes_you");
  if (owe > 0) return { direction: "you_owe", cents: owe };
  if (owed > 0) return { direction: "owed_to_you", cents: owed };
  return null;
}

export const myPartText = (p: MyPart) => `${p.direction === "you_owe" ? "you owe" : "owed to you"} ${formatCents(p.cents)}`;
