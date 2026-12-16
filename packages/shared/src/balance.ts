/** Balance derivation (docs/spec/ledger.md, "Balance"). Never stored. */

export interface ResolvedShare {
  partyId: string;
  owedCents: number;
}

export type BalanceEntry =
  | {
      kind: "expense";
      status: "draft" | "confirmed";
      deletedAt: string | null;
      payerPartyId: string;
      /** One row per Party, the payer's included (its row is ignored here). */
      shares: readonly ResolvedShare[];
    }
  | {
      kind: "settlement";
      status: "draft" | "confirmed";
      deletedAt: string | null;
      /** The sending Party. */
      payerPartyId: string;
      payeePartyId: string;
      amountCents: number;
    };

/** `debtorPartyId` owes `creditorPartyId` `cents` (always positive). */
export interface PairBalance {
  debtorPartyId: string;
  creditorPartyId: string;
  cents: number;
}

/**
 * What each pair of Parties owes, from confirmed, non-deleted Entries; square pairs are left out.
 * Throws on a negative owed amount: Shares are never negative, so that is corrupt data.
 */
export function deriveBalances(entries: readonly BalanceEntry[]): PairBalance[] {
  // Net per ordered pair, keyed with the lower id first: positive means the higher id owes the lower.
  const net = new Map<string, number>();
  const owe = (debtor: string, creditor: string, cents: number) => {
    if (debtor === creditor || cents === 0) return;
    const [lo, hi] = debtor < creditor ? [debtor, creditor] : [creditor, debtor];
    const key = `${lo}\u0000${hi}`;
    // Positive: hi owes lo.
    net.set(key, (net.get(key) ?? 0) + (debtor === hi ? cents : -cents));
  };

  for (const e of entries) {
    if (e.status !== "confirmed" || e.deletedAt !== null) continue;
    if (e.kind === "expense") {
      for (const s of e.shares) {
        if (s.owedCents < 0) throw new Error(`Negative owed amount for Party ${s.partyId}`);
        owe(s.partyId, e.payerPartyId, s.owedCents);
      }
    } else {
      owe(e.payeePartyId, e.payerPartyId, e.amountCents);
    }
  }

  const result: PairBalance[] = [];
  for (const [key, cents] of [...net].sort(([x], [y]) => (x < y ? -1 : 1))) {
    if (cents === 0) continue;
    const [lo, hi] = key.split("\u0000") as [string, string];
    result.push(
      cents > 0
        ? { debtorPartyId: hi, creditorPartyId: lo, cents }
        : { debtorPartyId: lo, creditorPartyId: hi, cents: -cents },
    );
  }
  return result;
}

export interface BalanceViewRow {
  otherPartyId: string;
  /** `owes_you`: the other Party owes this one; `you_owe`: this Party owes the other. */
  direction: "owes_you" | "you_owe";
  cents: number;
}

/** One Party's view of the pair balances. */
export function balanceView(balances: readonly PairBalance[], partyId: string): BalanceViewRow[] {
  const rows: BalanceViewRow[] = [];
  for (const b of balances) {
    if (b.creditorPartyId === partyId) rows.push({ otherPartyId: b.debtorPartyId, direction: "owes_you", cents: b.cents });
    else if (b.debtorPartyId === partyId) rows.push({ otherPartyId: b.creditorPartyId, direction: "you_owe", cents: b.cents });
  }
  return rows.sort((x, y) => (x.otherPartyId < y.otherPartyId ? -1 : 1));
}
