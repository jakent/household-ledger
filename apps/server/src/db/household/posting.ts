import { postable, type LinkedEntry, type Posting, type ScheduleFacts } from "@hl/shared";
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
  /** The posting decision: a seam for tests; defaults to `postable`. */
  plan?: (facts: ScheduleFacts, linked: LinkedEntry[], today: string) => Posting[];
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
 * first, one transaction per Expense. It keeps no state.
 *
 * Why two runs can never post a Due date twice: each Expense is decided and
 * written inside one `BEGIN IMMEDIATE` transaction, which takes SQLite's single
 * write lock before reading anything. The Schedule, its linked Expenses and
 * today's date are all read inside that transaction, so a second run (another
 * connection, process or instance) either waits for the lock and then sees the
 * date already taken, or got it first. There is no window between "decide" and
 * "write" for a stale decision. The (Schedule, Due date) unique index is the
 * backstop, not the mechanism. Any trouble with one Schedule is reported in
 * `failures` and never stops the run.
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
      let last: string | null = null;
      try {
        for (;;) {
          const posted = ctx.db.transaction((tx) => postOldestDue(tx, ctx, scheduleId, last, opts.plan ?? postable), { behavior: "immediate" });
          if (!posted) break;
          last = posted.dueDate;
          result.posted.push(posted);
        }
      } catch (e) {
        // One Schedule's trouble never stops the run: report it and go on.
        if (e instanceof LedgerError) {
          result.failures.push({ householdId, scheduleId, dueDate: String(e.details.dueDate ?? ""), code: e.code, message: e.message });
        } else {
          result.failures.push({ householdId, scheduleId, dueDate: "", code: "internal", message: "Unexpected error while posting." });
        }
      }
    }
  }
  return result;
}

/** Posts the oldest postable Due date of one Schedule, or returns null when there is none. */
function postOldestDue(tx: Tx, ctx: Ctx, scheduleId: string, after: string | null, plan: NonNullable<PostDueOptions["plan"]>): PostedDue | null {
  const row = tx.select().from(t.schedule).where(eq(t.schedule.id, scheduleId)).get();
  if (!row || row.deletedAt) return null;
  const schedule = scheduleSnapshot(tx, row);
  const [due] = plan(factsOf(tx, schedule), linkedFacts(linkedExpenses(tx, scheduleId)), householdToday(tx, ctx));
  if (!due) return null;
  // Each posting takes its date, so the next one must be later; if not, something is wrong and looping would never end.
  if (after !== null && due.dueDate <= after) throw new Error(`Posting did not advance past ${after}.`);
  try {
    const entry = insertExpense(tx, ctx, {
      date: due.dueDate, amountCents: due.amountCents, description: schedule.description, payerPartyId: schedule.payerPartyId,
      categoryId: schedule.categoryId, shares: schedule.shares, scheduleId, dueDate: due.dueDate,
    });
    tx.insert(t.schedulePosting).values({ scheduleId, month: due.dueDate.slice(0, 7), dueDate: due.dueDate, entryId: entry.id, postedAt: ctx.now() }).run();
    return { householdId: ctx.householdId, scheduleId, dueDate: due.dueDate, entryId: entry.id };
  } catch (e) {
    if (e instanceof LedgerError) throw new LedgerError(e.code, e.message, { ...e.details, dueDate: due.dueDate });
    throw e;
  }
}
