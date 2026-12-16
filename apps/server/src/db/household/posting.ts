import { postable } from "@hl/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { monotonicFactory } from "ulid";
import { LedgerError } from "../../errors";
import type { Db } from "../client";
import * as t from "../schema";
import type { Ctx, Tx } from "./context";
import { insertExpense } from "./entries";
import { factsOf, householdToday, linkedExpenses, linkedFacts, scheduleSnapshot } from "./schedules";

// Monotonic, so ids sort in write order.
const nextId = monotonicFactory();

export interface PostDueOptions {
  /** UTC ISO timestamp of the moment being served: the clock's seam. */
  now?: () => string;
  newId?: () => string;
}

export interface PostedDue {
  householdId: string;
  scheduleId: string;
  dueDate: string;
  entryId: string;
}

export interface FailedDue {
  householdId: string;
  scheduleId: string;
  dueDate: string;
  code: string;
  message: string;
}

export interface PostDueResult {
  posted: PostedDue[];
  /** A Due date that could not be posted (its Shares no longer resolve, say); its Schedule waits there, the others go on. */
  failures: FailedDue[];
}

/**
 * Posts every postable Due date of every Schedule in every Household, oldest
 * first, one transaction per Expense. It keeps no state: each Expense is decided
 * inside its own write transaction from what is stored right then, so a rerun,
 * a restart or a second instance finds the date taken and posts nothing.
 */
export function postDue(db: Db, opts: PostDueOptions = {}): PostDueResult {
  const result: PostDueResult = { posted: [], failures: [] };
  const now = opts.now ?? (() => new Date().toISOString());
  const households = db.select({ id: t.household.id }).from(t.household).orderBy(asc(t.household.id)).all();
  for (const { id: householdId } of households) {
    const ctx: Ctx = { db, householdId, actor: { channel: "schedule", personId: null }, now, newId: opts.newId ?? nextId };
    const scheduleIds = db.select({ id: t.schedule.id }).from(t.schedule)
      .where(and(eq(t.schedule.householdId, householdId), isNull(t.schedule.deletedAt)))
      .orderBy(asc(t.schedule.createdAt), asc(t.schedule.id)).all();
    for (const { id: scheduleId } of scheduleIds) {
      try {
        for (;;) {
          const posted = ctx.db.transaction((tx) => postOldestDue(tx, ctx, scheduleId), { behavior: "immediate" });
          if (!posted) break;
          result.posted.push(posted);
        }
      } catch (e) {
        if (!(e instanceof LedgerError)) throw e;
        result.failures.push({ householdId, scheduleId, dueDate: String(e.details.dueDate ?? ""), code: e.code, message: e.message });
      }
    }
  }
  return result;
}

/** Posts the oldest postable Due date of one Schedule, or returns null when there is none. */
function postOldestDue(tx: Tx, ctx: Ctx, scheduleId: string): PostedDue | null {
  const row = tx.select().from(t.schedule).where(eq(t.schedule.id, scheduleId)).get();
  if (!row || row.deletedAt) return null;
  const schedule = scheduleSnapshot(tx, row);
  const [due] = postable(factsOf(schedule), linkedFacts(linkedExpenses(tx, scheduleId)), householdToday(tx, ctx));
  if (!due) return null;
  try {
    const entry = insertExpense(tx, ctx, {
      date: due.dueDate, amountCents: due.amountCents, description: schedule.description, payerPartyId: schedule.payerPartyId,
      categoryId: schedule.categoryId, shares: schedule.shares, scheduleId, dueDate: due.dueDate,
    });
    return { householdId: ctx.householdId, scheduleId, dueDate: due.dueDate, entryId: entry.id };
  } catch (e) {
    if (e instanceof LedgerError) throw new LedgerError(e.code, e.message, { ...e.details, dueDate: due.dueDate });
    throw e;
  }
}
