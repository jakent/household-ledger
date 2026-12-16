import { and, asc, eq, isNull } from "drizzle-orm";
import type { ShareRule } from "@hl/shared";
import { LedgerError } from "../../errors";
import { ruleToColumns } from "../rules";
import * as t from "../schema";
import { householdPartyIds, inTransaction, requireCategory, requireParty, type Ctx, type Tx } from "./context";
import { recordHistory } from "./history";
import { categoryRules, sameRules } from "./shares";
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

  /** Changing defaults never touches an existing Expense: its Shares were resolved when it was written. An edit that changes nothing writes nothing. */
  edit: (ctx: Ctx, id: string, patch: { name?: string; shares?: SharesInput }): CategoryView =>
    inTransaction(ctx, (tx) => {
      const row = requireCategory(tx, ctx, id);
      const before = view(tx, row);
      if (patch.name !== undefined) checkName(patch.name);
      if (patch.shares) checkShares(tx, ctx, patch.shares);
      const name = patch.name?.trim();
      const renamed = name !== undefined && name !== row.name;
      const reshared = patch.shares !== undefined && !sameRules(patch.shares, before.shares);
      if (!renamed && !reshared) return before;
      if (renamed) tx.update(t.category).set({ name }).where(eq(t.category.id, id)).run();
      if (reshared) writeShares(tx, id, patch.shares!);
      const after = view(tx, requireCategory(tx, ctx, id));
      recordHistory(tx, ctx, { subjectKind: "category", subjectId: id, action: "edit", before, after });
      return after;
    }),

  /** Refused while a live Schedule posts into it. Archiving an archived Category changes nothing. */
  archive: (ctx: Ctx, id: string): CategoryView =>
    inTransaction(ctx, (tx) => {
      const row = requireCategory(tx, ctx, id);
      if (row.archivedAt) return view(tx, row);
      const user = tx.select({ id: t.schedule.id }).from(t.schedule).where(and(eq(t.schedule.categoryId, id), isNull(t.schedule.deletedAt))).get();
      if (user) throw new LedgerError("category_in_use", `Schedule ${user.id} still uses this Category.`, { scheduleId: user.id });
      return setArchived(tx, ctx, row, ctx.now(), "archive");
    }),

  unarchive: (ctx: Ctx, id: string): CategoryView =>
    inTransaction(ctx, (tx) => {
      const row = requireCategory(tx, ctx, id);
      return row.archivedAt ? setArchived(tx, ctx, row, null, "unarchive") : view(tx, row);
    }),
};

function setArchived(tx: Tx, ctx: Ctx, row: typeof t.category.$inferSelect, archivedAt: string | null, action: "archive" | "unarchive"): CategoryView {
  const before = view(tx, row);
  tx.update(t.category).set({ archivedAt }).where(eq(t.category.id, row.id)).run();
  const after = view(tx, requireCategory(tx, ctx, row.id));
  recordHistory(tx, ctx, { subjectKind: "category", subjectId: row.id, action, before, after });
  return after;
}
