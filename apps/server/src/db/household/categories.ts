import { and, asc, eq, isNull } from "drizzle-orm";
import type { ShareRule } from "@hl/shared";
import { LedgerError } from "../../errors";
import { ruleToColumns } from "../rules";
import * as t from "../schema";
import { householdPartyIds, inTransaction, requireCategory, requireParty, type Ctx, type Tx } from "./context";
import { recordHistory } from "./history";
import { categoryRules } from "./shares";
import type { CategoryView, SharesInput } from "./types";

function view(tx: Tx, row: typeof t.category.$inferSelect): CategoryView {
  return { id: row.id, name: row.name, archivedAt: row.archivedAt, shares: categoryRules(tx, row.id) };
}

const validRule = (r: ShareRule) =>
  r.rule === "amount"
    ? Number.isSafeInteger(r.amountCents) && r.amountCents >= 0
    : Number.isSafeInteger(r.numerator) && Number.isSafeInteger(r.denominator) && r.denominator > 0 && r.numerator >= 0 && r.numerator <= r.denominator;

/** One rule for every Party of the Household, and no others. */
function checkShares(tx: Tx, ctx: Ctx, shares: SharesInput) {
  for (const partyId of Object.keys(shares)) requireParty(tx, ctx, partyId);
  const parties = householdPartyIds(tx, ctx);
  const given = Object.keys(shares).sort();
  if (given.length !== parties.length || given.some((id, i) => id !== parties[i])) {
    throw new LedgerError("invalid_shares", "A Category's default Shares need exactly one rule for each Party of the Household.");
  }
  if (!Object.values(shares).every(validRule)) throw new LedgerError("invalid_shares", "A default Share rule is not valid.");
}

function checkName(name: string) {
  if (!name.trim()) throw new LedgerError("invalid_input", "A Category needs a name.");
}

function writeShares(tx: Tx, categoryId: string, shares: SharesInput) {
  tx.delete(t.categoryShare).where(eq(t.categoryShare.categoryId, categoryId)).run();
  tx.insert(t.categoryShare).values(Object.entries(shares).map(([partyId, rule]) => ({ categoryId, partyId, ...ruleToColumns(rule) }))).run();
}

export const categories = {
  list: (ctx: Ctx, opts: { includeArchived?: boolean } = {}): CategoryView[] =>
    inTransaction(ctx, (tx) =>
      tx.select().from(t.category)
        .where(and(eq(t.category.householdId, ctx.householdId), opts.includeArchived ? undefined : isNull(t.category.archivedAt)))
        .orderBy(asc(t.category.name), asc(t.category.id)).all().map((r) => view(tx, r))),

  create: (ctx: Ctx, input: { name: string; shares: SharesInput }): CategoryView =>
    inTransaction(ctx, (tx) => {
      checkName(input.name);
      checkShares(tx, ctx, input.shares);
      const id = ctx.newId();
      tx.insert(t.category).values({ id, householdId: ctx.householdId, name: input.name.trim() }).run();
      writeShares(tx, id, input.shares);
      const after = view(tx, requireCategory(tx, ctx, id));
      recordHistory(tx, ctx, { subjectKind: "category", subjectId: id, action: "create", before: null, after });
      return after;
    }),

  /** Changing defaults never touches an existing Expense: its Shares were resolved when it was written. */
  edit: (ctx: Ctx, id: string, patch: { name?: string; shares?: SharesInput }): CategoryView =>
    inTransaction(ctx, (tx) => {
      const row = requireCategory(tx, ctx, id);
      const before = view(tx, row);
      if (patch.name !== undefined) {
        checkName(patch.name);
        tx.update(t.category).set({ name: patch.name.trim() }).where(eq(t.category.id, id)).run();
      }
      if (patch.shares) {
        checkShares(tx, ctx, patch.shares);
        writeShares(tx, id, patch.shares);
      }
      const after = view(tx, requireCategory(tx, ctx, id));
      recordHistory(tx, ctx, { subjectKind: "category", subjectId: id, action: "edit", before, after });
      return after;
    }),

  /** Archiving an archived Category changes nothing. Recorded as an `edit` (there is no archive action). */
  archive: (ctx: Ctx, id: string): CategoryView =>
    inTransaction(ctx, (tx) => {
      const row = requireCategory(tx, ctx, id);
      if (row.archivedAt) return view(tx, row);
      const before = view(tx, row);
      tx.update(t.category).set({ archivedAt: ctx.now() }).where(eq(t.category.id, id)).run();
      const after = view(tx, requireCategory(tx, ctx, id));
      recordHistory(tx, ctx, { subjectKind: "category", subjectId: id, action: "edit", before, after });
      return after;
    }),
};
