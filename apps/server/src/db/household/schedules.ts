import {
  describeSchedule, isDate, isDueDate, localToday, nextPostFrom, resolveShares,
  type EndCondition, type LinkedEntry, type ScheduleFacts,
} from "@hl/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { LedgerError } from "../../errors";
import { columnsToRule, ruleToColumns } from "../rules";
import * as t from "../schema";
import {
  assertAmount, assertDate, inTransaction, householdPartyIds, requireCategory, requireParty, requireSchedule, requireScheduleRowAnyState, requireUsableCategory, type Ctx, type Tx,
} from "./context";
import { recordHistory } from "./history";
import { categoryRules, resolveOrThrow } from "./shares";
import type { NewSchedule, SchedulePatch, ScheduleSnapshot, ScheduleView, SharesInput } from "./types";
import { toSummary } from "./views";

type ScheduleRow = typeof t.schedule.$inferSelect;
type Action = (typeof t.history.$inferInsert)["action"];

/** Schedules are written by a Person in the UI; agents and the clock only read them. */
function requireUi(ctx: Ctx) {
  if (ctx.actor.channel !== "ui") throw new LedgerError("not_permitted", "Schedules are changed by a Person in the app.");
}

const invalid = (message: string) => new LedgerError("invalid_input", message);

function assertDescription(description: string) {
  if (!description.trim()) throw invalid("A Schedule needs a description.");
}

function assertDay(dayOfMonth: number) {
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) throw invalid("The day of the month is 1 to 28.");
}

function assertEnd(end: EndCondition) {
  if (end.kind === "count" && !(Number.isSafeInteger(end.count) && end.count >= 1)) throw invalid("A count end needs at least 1 Expense.");
  if (end.kind === "total" && !(Number.isSafeInteger(end.totalCents) && end.totalCents > 0)) throw invalid("A total end needs a positive amount in cents.");
  if (end.kind === "date") assertDate(end.date, "end date");
  if (!["none", "count", "date", "total"].includes(end.kind)) throw invalid("Unknown end condition.");
}

const endToColumns = (end: EndCondition) => ({
  endKind: end.kind,
  endCount: end.kind === "count" ? end.count : null,
  endDate: end.kind === "date" ? end.date : null,
  endTotalCents: end.kind === "total" ? end.totalCents : null,
});

function columnsToEnd(r: ScheduleRow): EndCondition {
  switch (r.endKind) {
    case "count": return { kind: "count", count: r.endCount! };
    case "date": return { kind: "date", date: r.endDate! };
    case "total": return { kind: "total", totalCents: r.endTotalCents! };
    default: return { kind: "none" };
  }
}

/** Only the non-paying Parties carry a rule: the payer takes the remainder. */
function withoutPayer(rules: SharesInput, payerPartyId: string): SharesInput {
  return Object.fromEntries(Object.entries(rules).filter(([partyId]) => partyId !== payerPartyId));
}

export function scheduleSnapshot(tx: Tx, row: ScheduleRow): ScheduleSnapshot {
  const shares: SharesInput = {};
  for (const r of tx.select().from(t.scheduleShare).where(eq(t.scheduleShare.scheduleId, row.id)).all()) {
    shares[r.partyId] = columnsToRule(r) as SharesInput[string];
  }
  const skips = tx.select().from(t.scheduleSkip).where(eq(t.scheduleSkip.scheduleId, row.id)).orderBy(asc(t.scheduleSkip.dueDate)).all().map((s) => s.dueDate);
  return {
    id: row.id, description: row.description, amountCents: row.amountCents, payerPartyId: row.payerPartyId,
    categoryId: row.categoryId, dayOfMonth: row.dayOfMonth, firstDueDate: row.firstDueDate, postFrom: row.postFrom,
    end: columnsToEnd(row), pausedAt: row.pausedAt, skips, shares,
    createdAt: row.createdAt, updatedAt: row.updatedAt, deletedAt: row.deletedAt,
  };
}

export const factsOf = (s: ScheduleSnapshot): ScheduleFacts => ({
  firstDueDate: s.firstDueDate, dayOfMonth: s.dayOfMonth, amountCents: s.amountCents, postFrom: s.postFrom,
  end: s.end, paused: s.pausedAt !== null, skips: s.skips,
});

/** The live Expenses linked to a Schedule, oldest first. */
export function linkedExpenses(tx: Tx, scheduleId: string) {
  return tx.select().from(t.entry)
    .where(and(eq(t.entry.scheduleId, scheduleId), isNull(t.entry.deletedAt)))
    .orderBy(asc(t.entry.date), asc(t.entry.id)).all();
}

export const linkedFacts = (rows: ReturnType<typeof linkedExpenses>): LinkedEntry[] =>
  rows.map((e) => ({ dueDate: e.dueDate, status: e.status, amountCents: e.amountCents }));

/** Today's local date in the Household's time zone. */
export function householdToday(tx: Tx, ctx: Ctx, at = ctx.now()): string {
  const h = tx.select({ tz: t.household.timeZone }).from(t.household).where(eq(t.household.id, ctx.householdId)).get()!;
  return localToday(at, h.tz);
}

function scheduleView(tx: Tx, ctx: Ctx, row: ScheduleRow): ScheduleView {
  const snapshot = scheduleSnapshot(tx, row);
  const linked = linkedExpenses(tx, row.id);
  const derived = describeSchedule(factsOf(snapshot), linkedFacts(linked), householdToday(tx, ctx));
  return { ...snapshot, ...derived, blockedReason: blockedReason(tx, ctx, snapshot, derived.next?.amountCents ?? null), expenses: linked.map(toSummary) };
}

/** Whether the next posting could be written: its Shares must still resolve for its (possibly shortened) amount. */
function blockedReason(tx: Tx, ctx: Ctx, s: ScheduleSnapshot, nextAmountCents: number | null): ScheduleView["blockedReason"] {
  if (nextAmountCents === null) return null;
  const r = resolveShares({ amountCents: nextAmountCents, payerPartyId: s.payerPartyId, partyIds: householdPartyIds(tx, ctx), rules: s.shares });
  return r.ok ? null : "invalid_shares";
}

const sameEnd = (a: EndCondition, b: EndCondition) => {
  const x = endToColumns(a);
  const y = endToColumns(b);
  return x.endKind === y.endKind && x.endCount === y.endCount && x.endDate === y.endDate && x.endTotalCents === y.endTotalCents;
};

/** The latest Due date any live linked Entry (a Draft included) holds, or null if none does. */
const latestHeldDue = (linked: ReturnType<typeof linkedExpenses>) =>
  linked.reduce<string | null>((latest, e) => (e.dueDate !== null && (latest === null || e.dueDate > latest) ? e.dueDate : latest), null);

function insertShares(tx: Tx, scheduleId: string, rules: SharesInput) {
  tx.delete(t.scheduleShare).where(eq(t.scheduleShare.scheduleId, scheduleId)).run();
  const rows = Object.entries(rules).map(([partyId, rule]) => ({ scheduleId, partyId, ...ruleToColumns(rule) }));
  if (rows.length) tx.insert(t.scheduleShare).values(rows as (typeof t.scheduleShare.$inferInsert)[]).run();
}

/** Loads, mutates, reloads and records History in one go, like `changeEntry`. */
function changeSchedule(tx: Tx, ctx: Ctx, id: string, action: Action, mutate: (at: string) => void): ScheduleView {
  const row = requireSchedule(tx, ctx, id);
  const before = scheduleSnapshot(tx, row);
  const at = ctx.now();
  mutate(at);
  const after = scheduleSnapshot(tx, requireScheduleRow(tx, id));
  recordHistory(tx, ctx, { subjectKind: "schedule", subjectId: id, action, before, after, at });
  return scheduleView(tx, ctx, requireScheduleRow(tx, id));
}

/** The row even if the change just deleted it. */
const requireScheduleRow = (tx: Tx, id: string) => tx.select().from(t.schedule).where(eq(t.schedule.id, id)).get()!;

export const schedules = {
  create: (ctx: Ctx, input: NewSchedule): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      assertDescription(input.description);
      assertAmount(input.amountCents);
      assertDay(input.dayOfMonth);
      assertDate(input.firstDueDate, "firstDueDate");
      if (!isDueDate({ firstDueDate: input.firstDueDate, dayOfMonth: input.dayOfMonth }, input.firstDueDate)) {
        throw new LedgerError("invalid_due_date", `The first Due date must fall on day ${input.dayOfMonth} of a month.`);
      }
      const end = input.end ?? { kind: "none" };
      assertEnd(end);
      requireParty(tx, ctx, input.payerPartyId);
      requireUsableCategory(tx, ctx, input.categoryId);
      const rules = withoutPayer(input.shares ?? categoryRules(tx, input.categoryId), input.payerPartyId);
      resolveOrThrow(tx, ctx, input.amountCents, input.payerPartyId, rules);

      const id = ctx.newId();
      const at = ctx.now();
      tx.insert(t.schedule).values({
        id, householdId: ctx.householdId, description: input.description.trim(), amountCents: input.amountCents,
        payerPartyId: input.payerPartyId, categoryId: input.categoryId, dayOfMonth: input.dayOfMonth,
        firstDueDate: input.firstDueDate, postFrom: input.firstDueDate, ...endToColumns(end), createdAt: at, updatedAt: at,
      }).run();
      insertShares(tx, id, rules);
      recordHistory(tx, ctx, { subjectKind: "schedule", subjectId: id, action: "create", before: null, after: scheduleSnapshot(tx, requireScheduleRow(tx, id)), at });
      return scheduleView(tx, ctx, requireScheduleRow(tx, id));
    }),

  get: (ctx: Ctx, id: string): ScheduleView => inTransaction(ctx, (tx) => scheduleView(tx, ctx, requireSchedule(tx, ctx, id))),

  list: (ctx: Ctx): ScheduleView[] =>
    inTransaction(ctx, (tx) =>
      tx.select().from(t.schedule)
        .where(and(eq(t.schedule.householdId, ctx.householdId), isNull(t.schedule.deletedAt)))
        .orderBy(asc(t.schedule.createdAt), asc(t.schedule.id)).all().map((row) => scheduleView(tx, ctx, row))),

  /** An edit that changes nothing writes nothing. */
  edit: (ctx: Ctx, id: string, patch: SchedulePatch): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      const row = requireSchedule(tx, ctx, id);
      const current = scheduleSnapshot(tx, row);
      const today = householdToday(tx, ctx);

      if (patch.description !== undefined) assertDescription(patch.description);
      if (patch.amountCents !== undefined) assertAmount(patch.amountCents);
      if (patch.dayOfMonth !== undefined) assertDay(patch.dayOfMonth);
      if (patch.end) assertEnd(patch.end);
      if (patch.payerPartyId) requireParty(tx, ctx, patch.payerPartyId);
      if (patch.categoryId && patch.categoryId !== row.categoryId) requireUsableCategory(tx, ctx, patch.categoryId);
      else if (patch.categoryId) requireCategory(tx, ctx, patch.categoryId);

      const payer = patch.payerPartyId ?? row.payerPartyId;
      const amount = patch.amountCents ?? row.amountCents;
      const day = patch.dayOfMonth ?? row.dayOfMonth;
      if (payer !== row.payerPartyId && !patch.shares) {
        throw new LedgerError("payer_change_needs_shares", "Changing the payer needs Shares again.");
      }
      const rules = withoutPayer(patch.shares ?? current.shares, payer);
      if (patch.shares || patch.amountCents !== undefined || payer !== row.payerPartyId) resolveOrThrow(tx, ctx, amount, payer, rules);

      const sharesChanged = JSON.stringify(sortedRules(rules)) !== JSON.stringify(sortedRules(current.shares));
      const set: Partial<typeof t.schedule.$inferInsert> = {};
      if (patch.description !== undefined && patch.description.trim() !== row.description) set.description = patch.description.trim();
      if (amount !== row.amountCents) set.amountCents = amount;
      if (payer !== row.payerPartyId) set.payerPartyId = payer;
      if (patch.categoryId && patch.categoryId !== row.categoryId) set.categoryId = patch.categoryId;
      if (day !== row.dayOfMonth) set.dayOfMonth = day;
      const endChanged = patch.end !== undefined && !sameEnd(patch.end, current.end);
      if (endChanged) Object.assign(set, endToColumns(patch.end!));
      if (Object.keys(set).length === 0 && !sharesChanged) return scheduleView(tx, ctx, row);

      const linked = linkedExpenses(tx, id);
      const endedBefore = describeSchedule(factsOf(current), linkedFacts(linked), today).ended;
      const futureOnly = set.amountCents !== undefined || set.payerPartyId !== undefined || set.categoryId !== undefined || set.dayOfMonth !== undefined || sharesChanged;
      const postFrom = nextPostFrom({ kind: "edit", futureOnly, endChanged, endedBefore }, { firstDueDate: row.firstDueDate, dayOfMonth: day, postFrom: row.postFrom, latestHeldDue: latestHeldDue(linked) }, today);
      if (postFrom !== row.postFrom) set.postFrom = postFrom;

      return changeSchedule(tx, ctx, id, "edit", (at) => {
        tx.update(t.schedule).set({ ...set, updatedAt: at }).where(eq(t.schedule.id, id)).run();
        if (sharesChanged) insertShares(tx, id, rules);
        if (day !== row.dayOfMonth) {
          for (const skip of current.skips) {
            if (!isDueDate({ firstDueDate: row.firstDueDate, dayOfMonth: day }, skip)) {
              tx.delete(t.scheduleSkip).where(and(eq(t.scheduleSkip.scheduleId, id), eq(t.scheduleSkip.dueDate, skip))).run();
            }
          }
        }
      });
    }),

  pause: (ctx: Ctx, id: string): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      const row = requireSchedule(tx, ctx, id);
      if (row.pausedAt) return scheduleView(tx, ctx, row);
      return changeSchedule(tx, ctx, id, "pause", (at) => {
        tx.update(t.schedule).set({ pausedAt: at, updatedAt: at }).where(eq(t.schedule.id, id)).run();
      });
    }),

  /** Paused months are never caught up: posting resumes from the first Due date today or later. */
  resume: (ctx: Ctx, id: string): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      const row = requireSchedule(tx, ctx, id);
      if (!row.pausedAt) return scheduleView(tx, ctx, row);
      const postFrom = nextPostFrom({ kind: "resume" }, { ...row, latestHeldDue: null }, householdToday(tx, ctx));
      return changeSchedule(tx, ctx, id, "resume", (at) => {
        tx.update(t.schedule).set({ pausedAt: null, postFrom, updatedAt: at }).where(eq(t.schedule.id, id)).run();
      });
    }),

  /** Skips one Due date that is today or later and not yet posted. Skipping twice changes nothing. */
  skip: (ctx: Ctx, id: string, dueDate: string): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      const row = requireSchedule(tx, ctx, id);
      assertDueDate(row, dueDate);
      const held = tx.select().from(t.entry).where(and(eq(t.entry.scheduleId, id), eq(t.entry.dueDate, dueDate), isNull(t.entry.deletedAt))).get();
      if (held) throw new LedgerError("schedule_due_taken", `Entry ${held.id} already covers that Due date.`, { entry: toSummary(held) });
      if (scheduleSnapshot(tx, row).skips.includes(dueDate)) return scheduleView(tx, ctx, row);
      return changeSchedule(tx, ctx, id, "skip", (at) => {
        tx.insert(t.scheduleSkip).values({ scheduleId: id, dueDate }).run();
        tx.update(t.schedule).set({ updatedAt: at }).where(eq(t.schedule.id, id)).run();
      });
    }),

  /** Puts a skipped Due date (today or later) back. Recorded as an `edit`. */
  unskip: (ctx: Ctx, id: string, dueDate: string): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      const row = requireSchedule(tx, ctx, id);
      assertDueDate(row, dueDate);
      if (dueDate < householdToday(tx, ctx)) throw notADueDate(row, dueDate, "is already past");
      if (!scheduleSnapshot(tx, row).skips.includes(dueDate)) return scheduleView(tx, ctx, row);
      return changeSchedule(tx, ctx, id, "edit", (at) => {
        tx.delete(t.scheduleSkip).where(and(eq(t.scheduleSkip.scheduleId, id), eq(t.scheduleSkip.dueDate, dueDate))).run();
        tx.update(t.schedule).set({ updatedAt: at }).where(eq(t.schedule.id, id)).run();
      });
    }),

  /** A soft delete. The Expenses it posted stay, still linked, and stay in the Balance. */
  delete: (ctx: Ctx, id: string): ScheduleView =>
    inTransaction(ctx, (tx) => {
      requireUi(ctx);
      return changeSchedule(tx, ctx, id, "delete", (at) => {
        tx.update(t.schedule).set({ deletedAt: at, updatedAt: at }).where(eq(t.schedule.id, id)).run();
      });
    }),
};

const notADueDate = (row: ScheduleRow, dueDate: string, why = "is not a Due date of that Schedule") =>
  new LedgerError("invalid_due_date", `${dueDate} ${why}.`, { scheduleId: row.id, dueDate });

function assertDueDate(row: ScheduleRow, dueDate: string) {
  if (!isDate(dueDate) || !isDueDate(row, dueDate)) throw notADueDate(row, dueDate);
}

/**
 * Wraps a write to Entries: if it takes a Schedule from Ended to not Ended,
 * `post_from` moves past today in the same transaction (History `edit`), so
 * un-ending never back-dates postings.
 */
export function trackEnded<T>(tx: Tx, ctx: Ctx, scheduleIds: (string | null)[], write: () => T): T {
  const ids = [...new Set(scheduleIds.filter((id): id is string => id !== null))];
  const ended = (id: string) => {
    const row = tx.select().from(t.schedule).where(eq(t.schedule.id, id)).get();
    if (!row || row.deletedAt) return null;
    return describeSchedule(factsOf(scheduleSnapshot(tx, row)), linkedFacts(linkedExpenses(tx, id)), householdToday(tx, ctx)).ended;
  };
  const before = ids.map(ended);
  const result = write();
  ids.forEach((id, i) => {
    if (before[i] !== true || ended(id) !== false) return;
    const row = requireScheduleRowAnyState(tx, ctx, id);
    const postFrom = nextPostFrom({ kind: "unended" }, { ...row, latestHeldDue: null }, householdToday(tx, ctx));
    if (postFrom === row.postFrom) return;
    changeSchedule(tx, ctx, id, "edit", (at) => {
      tx.update(t.schedule).set({ postFrom, updatedAt: at }).where(eq(t.schedule.id, id)).run();
    });
  });
  return result;
}

/** Only an Expense the Schedule itself created (always confirmed) can leave a removed posting behind: never a Draft or a manual Expense. */
const isPosting = (e: { createdChannel: string }) => e.createdChannel === "schedule";

type Posting = { scheduleId: string | null; dueDate: string | null; createdChannel: string };

/** A posting that is deleted, unlinked or re-linked to another Schedule leaves its Due date skipped, so the clock does not post it again. */
export function holdDueDate(tx: Tx, ctx: Ctx, entry: Posting) {
  const { scheduleId, dueDate } = entry;
  if (!scheduleId || !dueDate || !isPosting(entry)) return;
  const row = tx.select().from(t.schedule).where(eq(t.schedule.id, scheduleId)).get();
  if (!row || row.deletedAt) return;
  if (tx.select().from(t.scheduleSkip).where(and(eq(t.scheduleSkip.scheduleId, scheduleId), eq(t.scheduleSkip.dueDate, dueDate))).get()) return;
  changeSchedule(tx, ctx, scheduleId, "skip", (at) => {
    tx.insert(t.scheduleSkip).values({ scheduleId, dueDate }).run();
    tx.update(t.schedule).set({ updatedAt: at }).where(eq(t.schedule.id, scheduleId)).run();
  });
}

/** The reverse of `holdDueDate`: a posting restored or linked again takes its Due date back. */
export function releaseDueDate(tx: Tx, ctx: Ctx, entry: Posting, scheduleId: string | null, dueDate: string | null) {
  if (!scheduleId || !dueDate || !isPosting(entry)) return;
  const row = tx.select().from(t.schedule).where(eq(t.schedule.id, scheduleId)).get();
  if (!row || row.deletedAt) return;
  if (!tx.select().from(t.scheduleSkip).where(and(eq(t.scheduleSkip.scheduleId, scheduleId), eq(t.scheduleSkip.dueDate, dueDate))).get()) return;
  changeSchedule(tx, ctx, scheduleId, "edit", (at) => {
    tx.delete(t.scheduleSkip).where(and(eq(t.scheduleSkip.scheduleId, scheduleId), eq(t.scheduleSkip.dueDate, dueDate))).run();
    tx.update(t.schedule).set({ updatedAt: at }).where(eq(t.schedule.id, scheduleId)).run();
  });
}

const sortedRules = (rules: SharesInput) => Object.entries(rules).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, ruleToColumns(v)]);
