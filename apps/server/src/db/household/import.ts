import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { TransactionRollbackError } from "drizzle-orm";
import { LedgerError } from "../../errors";
import * as t from "../schema";
import { householdPartyIds, inTransaction, requireSchedule, type Ctx, type Tx } from "./context";
import { entries, insertExpense, insertSettlement } from "./entries";
import { getBalance } from "./balance";
import type { NewExpense, NewSettlement } from "./types";

/** What the Splitwise import writes: Entries already resolved to ids, each with its raw row as `sourceImport`. */
export type ImportItem = ({ kind: "expense" } & NewExpense) | ({ kind: "settlement" } & NewSettlement);

const requireImporter = (ctx: Ctx) => {
  if (ctx.actor.channel !== "import") throw new LedgerError("not_permitted", "Only the import writes or undoes imported Entries.");
};

const importedIds = (tx: Tx, ctx: Ctx) =>
  tx.select({ id: t.entry.id }).from(t.entry).where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.createdChannel, "import"))).all().map((r) => r.id);

/** What `linkImportedToSchedule` found (and, unless a dry run, linked). */
export interface LinkImportedResult {
  /** Imported Expenses matching the text that were not yet linked: what was (or would be) linked. */
  matched: number;
  /** Matching imported Expenses already linked to a Schedule, left alone. */
  alreadyLinked: number;
  totalCents: number;
  firstDate: string | null;
  lastDate: string | null;
}

/**
 * The Splitwise import (docs/spec/import.md): once only, all or nothing. `dryRun` does every write and check, reports the
 * resulting Balance, then rolls back, so a dry run fails exactly where the commit would.
 */
export const imports = {
  importEntries: (ctx: Ctx, items: ImportItem[], opts: { dryRun?: boolean; expectedNets?: Record<string, number> } = {}): { count: number; nets: Record<string, number> } => {
    requireImporter(ctx);
    let result: { count: number; nets: Record<string, number> } | undefined;
    try {
      inTransaction(ctx, (tx) => {
        if (importedIds(tx, ctx).length) throw new LedgerError("already_imported", "This Household already has imported Entries; undo-import first (rehearsals only).");
        const parties = householdPartyIds(tx, ctx);
        const netsOf = () => {
          const n: Record<string, number> = Object.fromEntries(parties.map((p) => [p, 0]));
          for (const pair of getBalance(ctx).pairs) {
            n[pair.creditorPartyId] = (n[pair.creditorPartyId] ?? 0) + pair.cents;
            n[pair.debtorPartyId] = (n[pair.debtorPartyId] ?? 0) - pair.cents;
          }
          return n;
        };
        const before = netsOf(); // Entries already in the ledger (manual ones, before go-live) are not the import's to reconcile.
        for (const item of items) {
          if (item.kind === "settlement") insertSettlement(tx, ctx, item);
          else {
            // A Household Party the row does not mention owes nothing.
            const shares = { ...Object.fromEntries(parties.filter((p) => p !== item.payerPartyId).map((p) => [p, { rule: "amount" as const, amountCents: 0 }])), ...item.shares };
            insertExpense(tx, ctx, { ...item, shares });
          }
        }
        // What was written, not what was planned: each Party's net from the Balance the stored rows derive.
        const after = netsOf();
        const nets = Object.fromEntries(parties.map((p) => [p, after[p]! - before[p]!]));
        result = { count: items.length, nets };
        const expected = opts.expectedNets;
        if (expected && Object.keys({ ...nets, ...expected }).some((p) => (nets[p] ?? 0) !== (expected[p] ?? 0))) {
          throw new LedgerError("import_failed", "Reconciliation mismatch: the Balance derived from the written Entries differs from the Total balance row.", { nets });
        }
        if (opts.dryRun) tx.rollback();
      });
    } catch (e) {
      if (!(e instanceof TransactionRollbackError)) throw e;
    }
    return result!;
  },

  /**
   * Links imported Expenses whose description contains `text` (case-insensitive) to a Schedule, with no Due date, so
   * its paid so far counts them but no month is held. Confirmed, live, unlinked Expenses of the import channel only
   * (Settlements never match). All links in one transaction, each in History; a dry run writes nothing.
   */
  linkImportedToSchedule: (ctx: Ctx, scheduleId: string, text: string, opts: { dryRun?: boolean } = {}): LinkImportedResult => {
    requireImporter(ctx);
    const needle = text.trim().toLowerCase();
    if (!needle) throw new LedgerError("invalid_input", "The description text to match is required.");
    return inTransaction(ctx, (tx) => {
      requireSchedule(tx, ctx, scheduleId);
      const matches = tx.select().from(t.entry)
        .where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.createdChannel, "import"), eq(t.entry.kind, "expense"), eq(t.entry.status, "confirmed"), isNull(t.entry.deletedAt)))
        .orderBy(asc(t.entry.date), asc(t.entry.id)).all()
        .filter((e) => e.description.toLowerCase().includes(needle));
      const free = matches.filter((e) => e.scheduleId === null);
      if (!opts.dryRun) for (const e of free) entries.linkSchedule(ctx, e.id, scheduleId);
      return {
        matched: free.length,
        alreadyLinked: matches.length - free.length,
        totalCents: free.reduce((sum, e) => sum + e.amountCents, 0),
        firstDate: free[0]?.date ?? null,
        lastDate: free[free.length - 1]?.date ?? null,
      };
    });
  },

  /**
   * Hard-deletes every imported Entry with its Shares, Notes, Flags and History, in one transaction; refused once any
   * non-import Entry exists. These are the only deletions of History in the codebase (`layers.test.ts`).
   */
  undoImport: (ctx: Ctx): { deleted: number } => {
    requireImporter(ctx);
    return inTransaction(ctx, (tx) => {
      const other = tx.select({ id: t.entry.id }).from(t.entry)
        .where(and(eq(t.entry.householdId, ctx.householdId), ne(t.entry.createdChannel, "import"))).limit(1).get();
      if (other) throw new LedgerError("import_undo_refused", "A non-import Entry exists, so the import can no longer be undone.");
      const ids = importedIds(tx, ctx);
      if (!ids.length) return { deleted: 0 };
      const noteIds = tx.select({ id: t.note.id }).from(t.note).where(inArray(t.note.entryId, ids)).all().map((n) => n.id);
      if (noteIds.length) tx.delete(t.history).where(and(eq(t.history.householdId, ctx.householdId), eq(t.history.subjectKind, "note"), inArray(t.history.subjectId, noteIds))).run();
      tx.delete(t.history).where(and(eq(t.history.householdId, ctx.householdId), eq(t.history.subjectKind, "entry"), inArray(t.history.subjectId, ids))).run();
      tx.delete(t.flag).where(inArray(t.flag.entryId, ids)).run();
      tx.delete(t.note).where(inArray(t.note.entryId, ids)).run();
      tx.delete(t.share).where(inArray(t.share.entryId, ids)).run();
      tx.delete(t.entry).where(inArray(t.entry.id, ids)).run();
      return { deleted: ids.length };
    });
  },
};
