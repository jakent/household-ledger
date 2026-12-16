import { deriveBalances, type BalanceEntry } from "@hl/shared";
import { and, eq, isNull } from "drizzle-orm";
import * as t from "../schema";
import { inTransaction, type Ctx } from "./context";
import type { LedgerBalance } from "./types";

/** The Household's Balance (confirmed, non-deleted Entries only), plus how many Drafts and open Flags await a Person. */
export function getBalance(ctx: Ctx): LedgerBalance {
  return inTransaction(ctx, (tx) => {
    const confirmed = tx.select().from(t.entry)
      .where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.status, "confirmed"), isNull(t.entry.deletedAt))).all();
    const sharesByEntry = new Map<string, { partyId: string; owedCents: number }[]>();
    for (const s of tx.select({ entryId: t.share.entryId, partyId: t.share.partyId, owedCents: t.share.owedCents })
      .from(t.share).innerJoin(t.entry, eq(t.share.entryId, t.entry.id))
      .where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.status, "confirmed"), isNull(t.entry.deletedAt))).all()) {
      const list = sharesByEntry.get(s.entryId) ?? [];
      list.push({ partyId: s.partyId, owedCents: s.owedCents });
      sharesByEntry.set(s.entryId, list);
    }
    const entries = confirmed.map((e): BalanceEntry =>
      e.kind === "settlement"
        ? { kind: "settlement", status: e.status, deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, payeePartyId: e.payeePartyId!, amountCents: e.amountCents }
        : { kind: "expense", status: e.status, deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, shares: sharesByEntry.get(e.id) ?? [] });
    const draftCount = tx.select({ id: t.entry.id }).from(t.entry)
      .where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.status, "draft"), isNull(t.entry.deletedAt))).all().length;
    const openFlagCount = tx.select({ id: t.flag.id }).from(t.flag).innerJoin(t.entry, eq(t.flag.entryId, t.entry.id))
      .where(and(eq(t.entry.householdId, ctx.householdId), isNull(t.entry.deletedAt), isNull(t.flag.resolvedAt))).all().length;
    return { pairs: deriveBalances(entries), draftCount, openFlagCount };
  });
}
