import { MAX_DESCRIPTION, type ShareRule } from "@hl/shared";
import { and, asc, between, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { LedgerError } from "../../errors";
import { columnsToRule, ruleToColumns } from "../rules";
import * as t from "../schema";
import {
  assertAmount, assertDate, assertText, assertDueDateOfSchedule, inTransaction, requireActorPerson, requireCategory, requireDraftIfAgent, requireEntryRow,
  requireLiveEntryRow, refuseSourceFromUi, requireParty, requirePayingPerson, requireSchedule, requireScheduleRowAnyState, requireUsableCategory, type Ctx, type Tx,
} from "./context";
import { historyOf, recordHistory } from "./history";
import { categoryRules, resolveOrThrow } from "./shares";
import {
  SETTLEMENT_METHODS, type ConfirmResult, type DraftPatch, type EntryDetail, type EntryPatch, type EntrySummary, type EntryView, type HistoryView, type NewExpense,
  type NewSettlement, type SettlementMethod, type ShareView, type SharesInput,
} from "./types";
import { trackEnded } from "./schedules";
import { loadEntryView, toFlagView, toNoteView, toSummary } from "./views";

type Action = (typeof t.history.$inferInsert)["action"];

/** A blank YNAB id is no id. */
const ynabId = (s: string | null | undefined): string | null => s?.trim() || null;

function assertMethod(method: SettlementMethod | null | undefined) {
  if (method != null && !(SETTLEMENT_METHODS as readonly string[]).includes(method)) {
    throw new LedgerError("invalid_input", `Settlement method must be one of ${SETTLEMENT_METHODS.join(", ")}.`);
  }
}

/** The live Entry (any status) holding a YNAB transaction id, if any; the oldest if several. */
function holderOf(tx: Tx, ctx: Ctx, ynabTransactionId: string, exceptEntryId?: string) {
  return tx.select().from(t.entry)
    .where(and(
      eq(t.entry.householdId, ctx.householdId),
      eq(t.entry.ynabTransactionId, ynabTransactionId),
      isNull(t.entry.deletedAt),
      exceptEntryId ? ne(t.entry.id, exceptEntryId) : undefined,
    ))
    .orderBy(asc(t.entry.createdAt), asc(t.entry.id)).get();
}

/**
 * The YNAB duplicate rule. Returns the reason to store (and put in History):
 * non-null only when the id really is held by another live Entry and the caller
 * gave a `duplicate_reason`; otherwise a held id is refused.
 */
function applyYnabRule(tx: Tx, ctx: Ctx, ynabTransactionId: string | null, duplicateReason: string | undefined, exceptEntryId?: string): string | null {
  if (!ynabTransactionId) return null;
  const holder = holderOf(tx, ctx, ynabTransactionId, exceptEntryId);
  if (!holder) return null;
  if (!duplicateReason?.trim()) {
    throw new LedgerError(
      "duplicate_ynab_transaction",
      `YNAB transaction ${ynabTransactionId} is already on Entry ${holder.id}. Repeat with a duplicate_reason only if the Person says it is intended.`,
      { entry: toSummary(holder) },
    );
  }
  return duplicateReason.trim();
}

/**
 * A Schedule month is held once, as the clock and skips count it: by a live Entry linked with a Due date in that month
 * (a Draft included) or by a `schedule_posting` row (whatever became of its Expense). Say which Entry holds it rather
 * than fail on the unique index. `exceptEntryId` is the Entry being restored or linked, which does not hold against itself.
 */
function assertDueDateFree(tx: Tx, scheduleId: string | null, dueDate: string | null, exceptEntryId?: string) {
  if (!scheduleId || !dueDate) return;
  const month = dueDate.slice(0, 7);
  const holder = tx.select().from(t.entry)
    .where(and(eq(t.entry.scheduleId, scheduleId), between(t.entry.dueDate, `${month}-01`, `${month}-31`), isNull(t.entry.deletedAt), exceptEntryId ? ne(t.entry.id, exceptEntryId) : undefined))
    .get();
  if (holder) {
    throw new LedgerError("schedule_due_taken", `Entry ${holder.id} already covers that month of the Schedule.`, { entry: toSummary(holder) });
  }
  const posted = tx.select().from(t.schedulePosting)
    .where(and(eq(t.schedulePosting.scheduleId, scheduleId), eq(t.schedulePosting.month, month)))
    .get();
  if (posted && posted.entryId !== exceptEntryId) {
    throw new LedgerError("schedule_due_taken", `The clock already posted ${month} for this Schedule.`, { scheduleId, dueDate });
  }
}

/** Status and confirmation fields for a new Entry: agents write Drafts, everything else is confirmed. */
function creationFields(ctx: Ctx) {
  const at = ctx.now();
  const draft = ctx.actor.channel === "mcp";
  return {
    status: draft ? ("draft" as const) : ("confirmed" as const),
    createdByPersonId: ctx.actor.personId,
    createdChannel: ctx.actor.channel,
    confirmedByPersonId: draft ? null : ctx.actor.personId,
    confirmedAt: draft ? null : at,
    sourceAgent: ctx.actor.channel === "mcp" ? ctx.actor.agentName : null,
    createdAt: at,
    updatedAt: at,
  };
}

function insertShares(tx: Tx, entryId: string, shares: ShareView[]) {
  tx.insert(t.share).values(shares.map((s) => ({ entryId, partyId: s.partyId, owedCents: s.owedCents, ...ruleToColumns(s.rule) }))).run();
}

/** One row per Party, sorted: the payer's is the remainder. */
function shareRows(payerPartyId: string, rules: SharesInput, owed: Record<string, number>): ShareView[] {
  return Object.keys(owed).sort().map((partyId) => ({
    partyId, owedCents: owed[partyId]!, rule: partyId === payerPartyId ? "remainder" : rules[partyId]!,
  }));
}

const sameShares = (a: ShareView[], b: ShareView[]) =>
  a.length === b.length &&
  a.every((x, i) => x.partyId === b[i]!.partyId && x.owedCents === b[i]!.owedCents && JSON.stringify(ruleToColumns(x.rule)) === JSON.stringify(ruleToColumns(b[i]!.rule)));

/** The stored rules of the non-paying Parties: what a re-resolve starts from. */
function storedRules(tx: Tx, entryId: string, payerPartyId: string): SharesInput {
  const rules: SharesInput = {};
  for (const r of tx.select().from(t.share).where(eq(t.share.entryId, entryId)).all()) {
    if (r.partyId !== payerPartyId) rules[r.partyId] = columnsToRule(r) as ShareRule;
  }
  return rules;
}

/**
 * The one way an existing Entry changes: load it, run `mutate` (given the single
 * timestamp to use for `updatedAt`), load it again, and append the History row
 * with the same timestamp.
 */
function changeEntry(tx: Tx, ctx: Ctx, id: string, action: Action, mutate: (at: string) => void, reason: string | null = null): EntryView {
  const before = loadEntryView(tx, ctx, id);
  const at = ctx.now();
  mutate(at);
  const after = loadEntryView(tx, ctx, id);
  recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action, before, after, reason, at });
  return after;
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Writes an Expense and its History inside the caller's transaction: the one way an
 * Expense is created. Callers own the transaction (`createExpense`, the clock), which
 * is why this is not on `HouseholdDb` and stays out of `index.ts`.
 */
export function insertExpense(tx: Tx, ctx: Ctx, input: NewExpense): EntryView {
    refuseSourceFromUi(ctx, input);
    assertAmount(input.amountCents);
    assertText(input.description, MAX_DESCRIPTION, "A description");
    assertDate(input.date);
    requireParty(tx, ctx, input.payerPartyId);
    if (input.paidByPersonId) requirePayingPerson(tx, ctx, input.paidByPersonId, input.payerPartyId);
    if (input.categoryId) requireUsableCategory(tx, ctx, input.categoryId);
    const schedule = input.scheduleId ? requireSchedule(tx, ctx, input.scheduleId) : null;
    if (input.dueDate) {
      assertDate(input.dueDate, "dueDate");
      if (!schedule) throw new LedgerError("invalid_input", "A Due date needs a Schedule.");
      assertDueDateOfSchedule(schedule, input.dueDate);
    }
    const rules = input.shares ?? (input.categoryId ? categoryRules(tx, input.categoryId) : null);
    if (!rules) throw new LedgerError("no_shares_and_no_category", "Give Shares or a Category with default Shares.");
    const owed = resolveOrThrow(tx, ctx, input.amountCents, input.payerPartyId, rules);
    const ynab = ynabId(input.ynabTransactionId);
    const reason = applyYnabRule(tx, ctx, ynab, input.duplicateReason);
    assertDueDateFree(tx, input.scheduleId ?? null, input.dueDate ?? null);

    const id = ctx.newId();
    const fields = creationFields(ctx);
    tx.insert(t.entry).values({
      id, householdId: ctx.householdId, kind: "expense", payerPartyId: input.payerPartyId,
      paidByPersonId: input.paidByPersonId ?? null, date: input.date, amountCents: input.amountCents,
      description: input.description ?? "", categoryId: input.categoryId ?? null, scheduleId: input.scheduleId ?? null,
      dueDate: input.dueDate ?? null, sourceChat: input.sourceChat ?? null, ynabTransactionId: ynab,
      duplicateReason: reason, sourceImport: input.sourceImport ?? null, ...fields,
    }).run();
    insertShares(tx, id, shareRows(input.payerPartyId, rules, owed));
    const after = loadEntryView(tx, ctx, id);
    recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "create", before: null, after, reason, at: fields.createdAt });
    return after;
}

/** Writes a Settlement and its History inside the caller's transaction (see `insertExpense`). */
export function insertSettlement(tx: Tx, ctx: Ctx, input: NewSettlement): EntryView {
  refuseSourceFromUi(ctx, input);
  assertAmount(input.amountCents);
  assertText(input.description, MAX_DESCRIPTION, "A description");
  assertDate(input.date);
  assertMethod(input.method);
  requireParty(tx, ctx, input.payerPartyId);
  requireParty(tx, ctx, input.payeePartyId);
  if (input.payerPartyId === input.payeePartyId) throw new LedgerError("invalid_input", "A Settlement is between two different Parties.");
  const ynab = ynabId(input.ynabTransactionId);
  const reason = applyYnabRule(tx, ctx, ynab, input.duplicateReason);
  const id = ctx.newId();
  const fields = creationFields(ctx);
  tx.insert(t.entry).values({
    id, householdId: ctx.householdId, kind: "settlement", payerPartyId: input.payerPartyId, payeePartyId: input.payeePartyId,
    date: input.date, amountCents: input.amountCents, description: input.description ?? "",
    settlementMethod: input.method ?? null, sourceChat: input.sourceChat ?? null,
    ynabTransactionId: ynab, duplicateReason: reason, sourceImport: input.sourceImport ?? null, ...fields,
  }).run();
  const after = loadEntryView(tx, ctx, id);
  recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "create", before: null, after, reason, at: fields.createdAt });
  return after;
}

export const entries = {
  createExpense: (ctx: Ctx, input: NewExpense): EntryView => inTransaction(ctx, (tx) => insertExpense(tx, ctx, input)),

  createSettlement: (ctx: Ctx, input: NewSettlement): EntryView => inTransaction(ctx, (tx) => insertSettlement(tx, ctx, input)),

  getEntry: (ctx: Ctx, id: string): EntryDetail =>
    inTransaction(ctx, (tx) => {
      const view = loadEntryView(tx, ctx, id);
      return {
        ...view,
        notes: tx.select().from(t.note).where(eq(t.note.entryId, id)).orderBy(asc(t.note.createdAt), asc(t.note.id)).all().map(toNoteView),
        flags: tx.select().from(t.flag).where(eq(t.flag.entryId, id)).orderBy(asc(t.flag.raisedAt), asc(t.flag.id)).all().map(toFlagView),
        history: historyOf(tx, ctx, "entry", id),
      };
    }),

  getHistory: (ctx: Ctx, subject: { kind: "entry" | "category" | "schedule"; id: string }): HistoryView[] =>
    inTransaction(ctx, (tx) => {
      if (subject.kind === "entry") requireEntryRow(tx, ctx, subject.id);
      else if (subject.kind === "schedule") requireScheduleRowAnyState(tx, ctx, subject.id);
      else requireCategory(tx, ctx, subject.id);
      return historyOf(tx, ctx, subject.kind, subject.id);
    }),

  checkYnabTransactions: (ctx: Ctx, ids: string[]): { ynabTransactionId: string; entry: EntrySummary | null }[] =>
    inTransaction(ctx, (tx) =>
      ids.map((ynabTransactionId) => {
        const holder = holderOf(tx, ctx, ynabTransactionId);
        return { ynabTransactionId, entry: holder ? toSummary(holder) : null };
      })),

  /** Other live Entries (any status) with the same amount within 3 days either side. */
  findNearDuplicates: (ctx: Ctx, q: { amountCents: number; date: string; exceptEntryId?: string }): EntrySummary[] =>
    inTransaction(ctx, (tx) =>
      tx.select().from(t.entry)
        .where(and(
          eq(t.entry.householdId, ctx.householdId), eq(t.entry.amountCents, q.amountCents), isNull(t.entry.deletedAt),
          between(t.entry.date, addDays(q.date, -3), addDays(q.date, 3)),
          q.exceptEntryId ? ne(t.entry.id, q.exceptEntryId) : undefined,
        ))
        .orderBy(asc(t.entry.date), asc(t.entry.id)).all().map(toSummary)),

  /** An edit that changes nothing writes nothing: no History row, `updatedAt` untouched. */
  editEntry: (ctx: Ctx, id: string, patch: EntryPatch): EntryView =>
    inTransaction(ctx, (tx) => trackEnded(tx, ctx, [scheduleOf(tx, id)], () => {
      const row = requireLiveEntryRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      refuseSourceFromUi(ctx, patch);
      const current = loadEntryView(tx, ctx, id);
      const expense = row.kind === "expense";
      if (!expense && (patch.shares || patch.reapplyCategoryDefaults || patch.categoryId !== undefined)) {
        throw new LedgerError("invalid_input", "A Settlement has no Shares or Category.");
      }
      if (expense && (patch.payeePartyId !== undefined || patch.settlementMethod !== undefined)) {
        throw new LedgerError("invalid_input", "An Expense has no payee or settlement method.");
      }
      if (patch.shares && patch.reapplyCategoryDefaults) throw new LedgerError("invalid_input", "Give Shares or reapply the Category defaults, not both.");
      if (patch.amountCents !== undefined) assertAmount(patch.amountCents);
      assertText(patch.description, MAX_DESCRIPTION, "A description");
      if (patch.date !== undefined) assertDate(patch.date);
      assertMethod(patch.settlementMethod);
      if (patch.payerPartyId) requireParty(tx, ctx, patch.payerPartyId);
      if (patch.payeePartyId) requireParty(tx, ctx, patch.payeePartyId);
      if (patch.categoryId) {
        if (patch.categoryId !== row.categoryId) requireUsableCategory(tx, ctx, patch.categoryId);
        else requireCategory(tx, ctx, patch.categoryId);
      }

      const payer = patch.payerPartyId ?? row.payerPartyId;
      const payerChanged = payer !== row.payerPartyId;
      const amount = patch.amountCents ?? row.amountCents;
      // The paying Person belongs to the payer Party: a new payer clears it unless another is given.
      const paidBy = patch.paidByPersonId !== undefined ? patch.paidByPersonId : payerChanged ? null : row.paidByPersonId;
      if (paidBy && (patch.paidByPersonId !== undefined || payerChanged)) requirePayingPerson(tx, ctx, paidBy, payer);
      if (!expense && (patch.payeePartyId ?? row.payeePartyId) === payer) throw new LedgerError("invalid_input", "A Settlement is between two different Parties.");

      // Only fields that really differ are written.
      const set: Partial<typeof t.entry.$inferInsert> = {};
      const setIf = <K extends keyof typeof t.entry.$inferInsert>(key: K, value: (typeof t.entry.$inferInsert)[K] | undefined) => {
        if (value !== undefined && (row as Record<string, unknown>)[key] !== value) set[key] = value;
      };
      setIf("date", patch.date);
      setIf("amountCents", patch.amountCents);
      setIf("description", patch.description);
      setIf("payerPartyId", patch.payerPartyId);
      setIf("paidByPersonId", paidBy);
      setIf("categoryId", patch.categoryId);
      setIf("payeePartyId", patch.payeePartyId);
      setIf("settlementMethod", patch.settlementMethod);
      setIf("sourceChat", patch.sourceChat);

      let reason: string | null = null;
      if (patch.ynabTransactionId !== undefined) {
        const ynab = ynabId(patch.ynabTransactionId);
        if (ynab === null) {
          if (row.ynabTransactionId !== null) { set.ynabTransactionId = null; set.duplicateReason = null; }
        } else if (ynab !== row.ynabTransactionId) {
          reason = applyYnabRule(tx, ctx, ynab, patch.duplicateReason, id);
          set.ynabTransactionId = ynab;
          set.duplicateReason = reason;
        }
      }

      let newShares: ShareView[] | null = null;
      if (expense) {
        if (payerChanged && !patch.shares && !patch.reapplyCategoryDefaults) {
          throw new LedgerError("payer_change_needs_shares", "Changing the payer needs Shares again, or reapplyCategoryDefaults.");
        }
        if (patch.shares || patch.reapplyCategoryDefaults || payerChanged || patch.amountCents !== undefined) {
          let rules: SharesInput;
          if (patch.shares) rules = patch.shares;
          else if (patch.reapplyCategoryDefaults) {
            const categoryId = patch.categoryId !== undefined ? patch.categoryId : row.categoryId;
            if (!categoryId) throw new LedgerError("no_shares_and_no_category", "There is no Category to take defaults from.");
            rules = categoryRules(tx, categoryId);
          } else rules = storedRules(tx, id, row.payerPartyId);
          const rows = shareRows(payer, rules, resolveOrThrow(tx, ctx, amount, payer, rules));
          if (!sameShares(rows, current.shares)) newShares = rows;
        }
      }

      if (Object.keys(set).length === 0 && !newShares) return current;
      return changeEntry(tx, ctx, id, "edit", (at) => {
        tx.update(t.entry).set({ ...set, updatedAt: at }).where(eq(t.entry.id, id)).run();
        if (newShares) {
          tx.delete(t.share).where(eq(t.share.entryId, id)).run();
          insertShares(tx, id, newShares);
        }
      }, reason);
    })),

  /**
   * Field edits and the Schedule link of one Draft, all or nothing: a refused link leaves the field edits unmade.
   * A Due date without a Schedule is refused before anything is read or written.
   */
  editDraft: (ctx: Ctx, id: string, patch: DraftPatch): EntryView => {
    const { scheduleId, dueDate, ...fields } = patch;
    if (dueDate !== undefined && !scheduleId) throw new LedgerError("invalid_input", "A Due date needs a Schedule: give scheduleId with dueDate.");
    return inTransaction(ctx, (tx) => {
      if (requireLiveEntryRow(tx, ctx, id).status !== "draft") throw new LedgerError("not_a_draft", `Entry ${id} is confirmed; change it in the app.`);
      entries.editEntry(ctx, id, fields);
      if (scheduleId === null) entries.unlinkSchedule(ctx, id);
      else if (scheduleId !== undefined) entries.linkSchedule(ctx, id, scheduleId, dueDate);
      return loadEntryView(tx, ctx, id);
    });
  },

  confirmEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const personId = requireActorPerson(ctx);
      const row = requireLiveEntryRow(tx, ctx, id);
      if (row.status !== "draft") throw new LedgerError("not_a_draft", `Entry ${id} is already confirmed.`);
      return changeEntry(tx, ctx, id, "confirm", (at) => {
        tx.update(t.entry).set({ status: "confirmed", confirmedByPersonId: personId, confirmedAt: at, updatedAt: at }).where(eq(t.entry.id, id)).run();
      });
    }),

  confirmEntries: (ctx: Ctx, ids: string[]): ConfirmResult[] =>
    ids.map((id): ConfirmResult => {
      try {
        return { id, entry: entries.confirmEntry(ctx, id) };
      } catch (e) {
        if (e instanceof LedgerError) return { id, error: { code: e.code, message: e.message, details: e.details } };
        throw e;
      }
    }),

  /** Drafts only; a soft delete that frees the Draft's YNAB id. */
  discardEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = requireLiveEntryRow(tx, ctx, id);
      if (row.status !== "draft") throw new LedgerError("not_a_draft", `Entry ${id} is confirmed; delete it in the app instead.`);
      return softDelete(tx, ctx, id, "discard");
    }),

  /** Confirmed Entries only (soft); not for agents. */
  deleteEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => trackEnded(tx, ctx, [scheduleOf(tx, id)], () => {
      const row = requireLiveEntryRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      if (row.status !== "confirmed") throw new LedgerError("not_confirmed", `Entry ${id} is a Draft; discard it instead.`);
      const deleted = softDelete(tx, ctx, id, "delete");
      return deleted;
    })),

  /** Restoring re-runs the YNAB and Due-date checks; a YNAB duplicate can be overridden with a reason. */
  restoreEntry: (ctx: Ctx, id: string, opts: { duplicateReason?: string } = {}): EntryView =>
    inTransaction(ctx, (tx) => trackEnded(tx, ctx, [scheduleOf(tx, id)], () => {
      const row = requireEntryRow(tx, ctx, id);
      requireDraftIfAgent(ctx, "confirmed");
      if (!row.deletedAt) throw new LedgerError("not_deleted", `Entry ${id} is not deleted.`);
      if (row.status !== "confirmed") throw new LedgerError("not_confirmed", `Entry ${id} was a discarded Draft and cannot be restored.`);
      const reason = row.duplicateReason ? null : applyYnabRule(tx, ctx, row.ynabTransactionId, opts.duplicateReason, id);
      assertDueDateFree(tx, row.scheduleId, row.dueDate, id);
      const restored = changeEntry(tx, ctx, id, "restore", (at) => {
        tx.update(t.entry).set({ deletedAt: null, updatedAt: at, ...(reason ? { duplicateReason: reason } : {}) }).where(eq(t.entry.id, id)).run();
      }, reason);
      return restored;
    })),

  /** Links an Expense to a Schedule (replacing any link), optionally for one Due date. */
  linkSchedule: (ctx: Ctx, id: string, scheduleId: string, dueDate?: string): EntryView =>
    inTransaction(ctx, (tx) => trackEnded(tx, ctx, [scheduleOf(tx, id), scheduleId], () => {
      const row = requireLiveEntryRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      if (row.kind !== "expense") throw new LedgerError("wrong_kind", "Only an Expense can be linked to a Schedule.");
      const schedule = requireSchedule(tx, ctx, scheduleId);
      if (dueDate) {
        assertDate(dueDate, "dueDate");
        assertDueDateOfSchedule(schedule, dueDate);
      }
      assertDueDateFree(tx, scheduleId, dueDate ?? null, id);
      const linked = changeEntry(tx, ctx, id, "link", (at) => {
        tx.update(t.entry).set({ scheduleId, dueDate: dueDate ?? null, updatedAt: at }).where(eq(t.entry.id, id)).run();
      });
      return linked;
    })),

  unlinkSchedule: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => trackEnded(tx, ctx, [scheduleOf(tx, id)], () => {
      const row = requireLiveEntryRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      if (!row.scheduleId) throw new LedgerError("not_linked", `Entry ${id} is not linked to a Schedule.`);
      const unlinked = changeEntry(tx, ctx, id, "unlink", (at) => {
        tx.update(t.entry).set({ scheduleId: null, dueDate: null, updatedAt: at }).where(eq(t.entry.id, id)).run();
      });
      return unlinked;
    })),
};

/** The Schedule an Entry is linked to now (null if none or unknown): what a write to it may un-end. */
function scheduleOf(tx: Tx, id: string): string | null {
  return tx.select({ s: t.entry.scheduleId }).from(t.entry).where(eq(t.entry.id, id)).get()?.s ?? null;
}

function softDelete(tx: Tx, ctx: Ctx, id: string, action: "discard" | "delete"): EntryView {
  return changeEntry(tx, ctx, id, action, (at) => {
    tx.update(t.entry).set({ deletedAt: at, updatedAt: at }).where(eq(t.entry.id, id)).run();
  });
}
