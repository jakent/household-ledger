import { and, eq, inArray, ne } from "drizzle-orm";
import { TransactionRollbackError } from "drizzle-orm";
import { LedgerError } from "../../errors";
import * as t from "../schema";
import { householdPartyIds, inTransaction, type Ctx, type Tx } from "./context";
import { insertExpense, insertSettlement } from "./entries";
import { getBalance } from "./balance";
import type { LedgerBalance, NewExpense, NewSettlement } from "./types";

/** What the Splitwise import writes: Entries already resolved to ids, each with its raw row as `sourceImport`. */
export type ImportItem = ({ kind: "expense" } & NewExpense) | ({ kind: "settlement" } & NewSettlement);

const requireImporter = (ctx: Ctx) => {
  if (ctx.actor.channel !== "import") throw new LedgerError("not_permitted", "Only the import writes or undoes imported Entries.");
};

const importedIds = (tx: Tx, ctx: Ctx) =>
  tx.select({ id: t.entry.id }).from(t.entry).where(and(eq(t.entry.householdId, ctx.householdId), eq(t.entry.createdChannel, "import"))).all().map((r) => r.id);

/**
 * The Splitwise import (docs/spec/import.md): once only, all or nothing. `dryRun` does every write and check, reports the
 * resulting Balance, then rolls back, so a dry run fails exactly where the commit would.
 */
export const imports = {
  importEntries: (ctx: Ctx, items: ImportItem[], opts: { dryRun?: boolean } = {}): { count: number; balance: LedgerBalance } => {
    requireImporter(ctx);
    let result: { count: number; balance: LedgerBalance } | undefined;
    try {
      inTransaction(ctx, (tx) => {
        if (importedIds(tx, ctx).length) throw new LedgerError("already_imported", "This Household already has imported Entries; undo-import first (rehearsals only).");
        const parties = householdPartyIds(tx, ctx);
        for (const item of items) {
          if (item.kind === "settlement") insertSettlement(tx, ctx, item);
          else {
            // A Household Party the row does not mention owes nothing.
            const shares = { ...Object.fromEntries(parties.filter((p) => p !== item.payerPartyId).map((p) => [p, { rule: "amount" as const, amountCents: 0 }])), ...item.shares };
            insertExpense(tx, ctx, { ...item, shares });
          }
        }
        result = { count: items.length, balance: getBalance(ctx) };
        if (opts.dryRun) tx.rollback();
      });
    } catch (e) {
      if (!(e instanceof TransactionRollbackError)) throw e;
    }
    return result!;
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
