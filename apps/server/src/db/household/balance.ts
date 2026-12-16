import { deriveBalances, MAX_PAGE, type BalanceEntry } from "@hl/shared";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import * as t from "../schema";
import { LedgerError } from "../../errors";
import { inTransaction, requireLiveEntryRow, type Ctx } from "./context";
import type { BalanceOptions, LedgerBalance } from "./types";

/**
 * The Household's Balance (confirmed, non-deleted Entries only), plus how many Drafts and open Flags await a Person.
 * `assumeConfirmed` shows the Balance as if those Drafts were confirmed (nothing is written); draftCount stays real.
 */
export function getBalance(ctx: Ctx, opts: BalanceOptions = {}): LedgerBalance {
  return inTransaction(ctx, (tx) => {
    const assumed = opts.assumeConfirmed ?? [];
    if (assumed.length > MAX_PAGE) throw new LedgerError("invalid_input", `assumeConfirmed names at most ${MAX_PAGE} Drafts.`);
    for (const id of assumed) requireLiveEntryRow(tx, ctx, id);
    const counts = or(eq(t.entry.status, "confirmed"), assumed.length ? inArray(t.entry.id, assumed) : undefined);
    const confirmed = tx.select().from(t.entry)
      .where(and(eq(t.entry.householdId, ctx.householdId), counts, isNull(t.entry.deletedAt))).all();
    const sharesByEntry = new Map<string, { partyId: string; owedCents: number }[]>();
    for (const s of tx.select({ entryId: t.share.entryId, partyId: t.share.partyId, owedCents: t.share.owedCents })
      .from(t.share).innerJoin(t.entry, eq(t.share.entryId, t.entry.id))
      .where(and(eq(t.entry.householdId, ctx.householdId), counts, isNull(t.entry.deletedAt))).all()) {
      const list = sharesByEntry.get(s.entryId) ?? [];
      list.push({ partyId: s.partyId, owedCents: s.owedCents });
      sharesByEntry.set(s.entryId, list);
    }
    const entries = confirmed.map((e): BalanceEntry =>
      e.kind === "settlement"
        ? { kind: "settlement", status: "confirmed", deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, payeePartyId: e.payeePartyId!, amountCents: e.amountCents }
        : { kind: "expense", status: "confirmed", deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, shares: sharesByEntry.get(e.id) ?? [] });
    const draftCount = tx.select({ id: t.entry.id }).from(t.entry)
      .where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.status, "draft"), isNull(t.entry.deletedAt))).all().length;
    const openFlagCount = tx.select({ id: t.flag.id }).from(t.flag).innerJoin(t.entry, eq(t.flag.entryId, t.entry.id))
      .where(and(eq(t.entry.householdId, ctx.householdId), isNull(t.entry.deletedAt), isNull(t.flag.resolvedAt))).all().length;
    return { pairs: deriveBalances(entries), draftCount, openFlagCount };
  });
}
