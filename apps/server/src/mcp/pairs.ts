import { formatCents, type PairBalance } from "@hl/shared";

/**
 * One pair of Parties as the tools report it: neutral (debtor, creditor, cents, a sentence) and from the
 * caller's side (`youOweCents`, signed: positive means the caller's Party owes, negative means it is owed;
 * and `youText`). A pair the caller's Party is not in has no caller side: `youOweCents` is null.
 */
export function describePair(parties: Record<string, string>, youPartyId: string, p: PairBalance) {
  const name = (id: string) => parties[id] ?? id;
  const text = `${name(p.debtorPartyId)} owes ${name(p.creditorPartyId)} ${formatCents(p.cents)}`;
  const base = { debtorPartyId: p.debtorPartyId, creditorPartyId: p.creditorPartyId, cents: p.cents, text };
  const youDebtor = p.debtorPartyId === youPartyId;
  const youCreditor = p.creditorPartyId === youPartyId;
  if (!youDebtor && !youCreditor) return { ...base, youOweCents: null, youText: text };

  const other = name(youDebtor ? p.creditorPartyId : p.debtorPartyId);
  if (p.cents === 0) return { ...base, youOweCents: 0, youText: `You're square with ${other}` };
  return youDebtor
    ? { ...base, youOweCents: p.cents, youText: `You (${name(youPartyId)}) owe ${other} ${formatCents(p.cents)}` }
    : { ...base, youOweCents: -p.cents, youText: `${other} owes you (${name(youPartyId)}) ${formatCents(p.cents)}` };
}
