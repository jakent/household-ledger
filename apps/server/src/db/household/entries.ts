import { and, asc, between, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { LedgerError } from "../../errors";
import { ruleToColumns } from "../rules";
import * as t from "../schema";
import {
  assertAmount, assertDate, inTransaction, requireActorPerson, requireCategory, requireDraftIfAgent, requireEntryRow,
  requireParty, requirePerson, requireSchedule, type Ctx, type Tx,
} from "./context";
import { recordHistory, toHistoryView } from "./history";
import { categoryRules, resolveOrThrow } from "./shares";
import type { EntryDetail, EntryPatch, EntrySummary, EntryView, HistoryView, NewExpense, NewSettlement, SharesInput } from "./types";
import { loadEntryView, toFlagView, toNoteView, toSummary } from "./views";
import { columnsToRule } from "../rules";
import type { ShareRule } from "@hl/shared";

type Row = typeof t.entry.$inferSelect;

function liveRow(tx: Tx, ctx: Ctx, id: string): Row {
  const row = requireEntryRow(tx, ctx, id);
  if (row.deletedAt) throw new LedgerError("entry_deleted", `Entry ${id} is deleted.`);
  return row;
}

/** The stored rules of the non-paying Parties: what a re-resolve starts from. */
function storedRules(tx: Tx, entryId: string, payerPartyId: string): SharesInput {
  const rules: SharesInput = {};
  for (const r of tx.select().from(t.share).where(eq(t.share.entryId, entryId)).all()) {
    if (r.partyId !== payerPartyId) rules[r.partyId] = columnsToRule(r) as ShareRule;
  }
  return rules;
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** History rows of one subject; an Entry's include those of its Notes. */
export function historyOf(tx: Tx, ctx: Ctx, kind: "entry" | "category", id: string): HistoryView[] {
  const noteIds = kind === "entry" ? tx.select({ id: t.note.id }).from(t.note).where(eq(t.note.entryId, id)).all().map((n) => n.id) : [];
  return tx.select().from(t.history)
    .where(and(
      eq(t.history.householdId, ctx.householdId),
      or(
        and(eq(t.history.subjectKind, kind), eq(t.history.subjectId, id)),
        noteIds.length ? and(eq(t.history.subjectKind, "note"), inArray(t.history.subjectId, noteIds)) : undefined,
      ),
    ))
    .orderBy(asc(t.history.at), asc(t.history.id)).all().map(toHistoryView);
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
function applyYnabRule(tx: Tx, ctx: Ctx, ynabTransactionId: string | null | undefined, duplicateReason: string | undefined, exceptEntryId?: string): string | null {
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

/** (Schedule, Due date) is unique among live Entries; say which Entry holds it rather than fail on the index. */
function assertDueDateFree(tx: Tx, scheduleId: string | null, dueDate: string | null, exceptEntryId?: string) {
  if (!scheduleId || !dueDate) return;
  const holder = tx.select().from(t.entry)
    .where(and(eq(t.entry.scheduleId, scheduleId), eq(t.entry.dueDate, dueDate), isNull(t.entry.deletedAt), exceptEntryId ? ne(t.entry.id, exceptEntryId) : undefined))
    .get();
  if (holder) {
    throw new LedgerError("schedule_due_taken", `Entry ${holder.id} already covers that Due date of the Schedule.`, { entry: toSummary(holder) });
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
    sourceAgent: draft ? (ctx.actor.agentName ?? null) : null,
    createdAt: at,
    updatedAt: at,
  };
}

function insertShares(tx: Tx, entryId: string, payerPartyId: string, rules: SharesInput, owed: Record<string, number>) {
  tx.insert(t.share).values(Object.entries(owed).map(([partyId, owedCents]) => ({
    entryId, partyId, owedCents,
    ...ruleToColumns(partyId === payerPartyId ? "remainder" : rules[partyId]!),
  }))).run();
}

export const entries = {
  createExpense: (ctx: Ctx, input: NewExpense): EntryView =>
    inTransaction(ctx, (tx) => {
      assertAmount(input.amountCents);
      assertDate(input.date);
      requireParty(tx, ctx, input.payerPartyId);
      if (input.paidByPersonId) requirePerson(tx, ctx, input.paidByPersonId);
      if (input.categoryId) requireCategory(tx, ctx, input.categoryId);
      if (input.scheduleId) requireSchedule(tx, ctx, input.scheduleId);
      if (input.dueDate) {
        assertDate(input.dueDate, "dueDate");
        if (!input.scheduleId) throw new LedgerError("invalid_input", "A Due date needs a Schedule.");
      }
      const rules = input.shares ?? (input.categoryId ? categoryRules(tx, input.categoryId) : null);
      if (!rules) throw new LedgerError("no_shares_and_no_category", "Give Shares or a Category with default Shares.");
      const owed = resolveOrThrow(tx, ctx, input.amountCents, input.payerPartyId, rules);
      const reason = applyYnabRule(tx, ctx, input.ynabTransactionId, input.duplicateReason);
      assertDueDateFree(tx, input.scheduleId ?? null, input.dueDate ?? null);

      const id = ctx.newId();
      tx.insert(t.entry).values({
        id, householdId: ctx.householdId, kind: "expense", payerPartyId: input.payerPartyId,
        paidByPersonId: input.paidByPersonId ?? null, date: input.date, amountCents: input.amountCents,
        description: input.description ?? "", categoryId: input.categoryId ?? null, scheduleId: input.scheduleId ?? null,
        dueDate: input.dueDate ?? null, sourceChat: input.sourceChat ?? null, ynabTransactionId: input.ynabTransactionId ?? null,
        duplicateReason: reason, ...creationFields(ctx),
      }).run();
      insertShares(tx, id, input.payerPartyId, rules, owed);
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "create", before: null, after, reason });
      return after;
    }),

  createSettlement: (ctx: Ctx, input: NewSettlement): EntryView =>
    inTransaction(ctx, (tx) => {
      assertAmount(input.amountCents);
      assertDate(input.date);
      requireParty(tx, ctx, input.payerPartyId);
      requireParty(tx, ctx, input.payeePartyId);
      if (input.payerPartyId === input.payeePartyId) throw new LedgerError("invalid_input", "A Settlement is between two different Parties.");
      const reason = applyYnabRule(tx, ctx, input.ynabTransactionId, input.duplicateReason);
      const id = ctx.newId();
      tx.insert(t.entry).values({
        id, householdId: ctx.householdId, kind: "settlement", payerPartyId: input.payerPartyId, payeePartyId: input.payeePartyId,
        date: input.date, amountCents: input.amountCents, description: input.description ?? "",
        settlementMethod: input.method ?? null, sourceChat: input.sourceChat ?? null,
        ynabTransactionId: input.ynabTransactionId ?? null, duplicateReason: reason, ...creationFields(ctx),
      }).run();
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "create", before: null, after, reason });
      return after;
    }),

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

  getHistory: (ctx: Ctx, subject: { kind: "entry" | "category"; id: string }): HistoryView[] =>
    inTransaction(ctx, (tx) => {
      if (subject.kind === "entry") requireEntryRow(tx, ctx, subject.id);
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

  editEntry: (ctx: Ctx, id: string, patch: EntryPatch): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = liveRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      const before = loadEntryView(tx, ctx, id);
      const expense = row.kind === "expense";
      if (!expense && (patch.shares || patch.reapplyCategoryDefaults || patch.categoryId !== undefined)) {
        throw new LedgerError("invalid_input", "A Settlement has no Shares or Category.");
      }
      if (expense && (patch.payeePartyId !== undefined || patch.settlementMethod !== undefined)) {
        throw new LedgerError("invalid_input", "An Expense has no payee or settlement method.");
      }
      if (patch.shares && patch.reapplyCategoryDefaults) throw new LedgerError("invalid_input", "Give Shares or reapply the Category defaults, not both.");
      if (patch.amountCents !== undefined) assertAmount(patch.amountCents);
      if (patch.date !== undefined) assertDate(patch.date);
      if (patch.payerPartyId) requireParty(tx, ctx, patch.payerPartyId);
      if (patch.payeePartyId) requireParty(tx, ctx, patch.payeePartyId);
      if (patch.paidByPersonId) requirePerson(tx, ctx, patch.paidByPersonId);
      if (patch.categoryId) requireCategory(tx, ctx, patch.categoryId);

      const payer = patch.payerPartyId ?? row.payerPartyId;
      const amount = patch.amountCents ?? row.amountCents;
      const set: Partial<typeof t.entry.$inferInsert> = { updatedAt: ctx.now() };
      if (patch.date !== undefined) set.date = patch.date;
      if (patch.amountCents !== undefined) set.amountCents = patch.amountCents;
      if (patch.description !== undefined) set.description = patch.description;
      if (patch.payerPartyId) set.payerPartyId = patch.payerPartyId;
      if (patch.paidByPersonId !== undefined) set.paidByPersonId = patch.paidByPersonId;
      if (patch.categoryId !== undefined) set.categoryId = patch.categoryId;
      if (patch.payeePartyId) set.payeePartyId = patch.payeePartyId;
      if (patch.settlementMethod !== undefined) set.settlementMethod = patch.settlementMethod;
      if (patch.sourceChat !== undefined) set.sourceChat = patch.sourceChat;
      if (!expense && (patch.payeePartyId ?? row.payeePartyId) === payer) throw new LedgerError("invalid_input", "A Settlement is between two different Parties.");

      let reason: string | null = null;
      if (patch.ynabTransactionId === null) {
        set.ynabTransactionId = null;
        set.duplicateReason = null;
      } else if (patch.ynabTransactionId !== undefined && patch.ynabTransactionId !== row.ynabTransactionId) {
        reason = applyYnabRule(tx, ctx, patch.ynabTransactionId, patch.duplicateReason, id);
        set.ynabTransactionId = patch.ynabTransactionId;
        set.duplicateReason = reason;
      }

      if (expense) {
        const payerChanged = payer !== row.payerPartyId;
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
          const owed = resolveOrThrow(tx, ctx, amount, payer, rules);
          tx.delete(t.share).where(eq(t.share.entryId, id)).run();
          insertShares(tx, id, payer, rules, owed);
        }
      }

      tx.update(t.entry).set(set).where(eq(t.entry.id, id)).run();
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "edit", before, after, reason });
      return after;
    }),

  confirmEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const personId = requireActorPerson(ctx);
      const row = liveRow(tx, ctx, id);
      if (row.status !== "draft") throw new LedgerError("not_a_draft", `Entry ${id} is already confirmed.`);
      const before = loadEntryView(tx, ctx, id);
      const at = ctx.now();
      tx.update(t.entry).set({ status: "confirmed", confirmedByPersonId: personId, confirmedAt: at, updatedAt: at }).where(eq(t.entry.id, id)).run();
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "confirm", before, after });
      return after;
    }),

  /** Drafts only; a soft delete that frees the Draft's YNAB id. */
  discardEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = liveRow(tx, ctx, id);
      if (row.status !== "draft") throw new LedgerError("not_a_draft", `Entry ${id} is confirmed; delete it in the app instead.`);
      return softDelete(tx, ctx, id, "discard");
    }),

  /** Confirmed Entries only (soft); not for agents. */
  deleteEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = liveRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      if (row.status !== "confirmed") throw new LedgerError("not_confirmed", `Entry ${id} is a Draft; discard it instead.`);
      return softDelete(tx, ctx, id, "delete");
    }),

  restoreEntry: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = requireEntryRow(tx, ctx, id);
      requireDraftIfAgent(ctx, "confirmed");
      if (!row.deletedAt) throw new LedgerError("not_deleted", `Entry ${id} is not deleted.`);
      if (row.status !== "confirmed") throw new LedgerError("not_confirmed", `Entry ${id} was a discarded Draft and cannot be restored.`);
      // Restoring is a write like any other: its YNAB id and Due date may have been taken meanwhile.
      const reason = row.duplicateReason ? null : applyYnabRule(tx, ctx, row.ynabTransactionId, undefined, id);
      assertDueDateFree(tx, row.scheduleId, row.dueDate, id);
      const before = loadEntryView(tx, ctx, id);
      tx.update(t.entry).set({ deletedAt: null, updatedAt: ctx.now() }).where(eq(t.entry.id, id)).run();
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "restore", before, after, reason });
      return after;
    }),

  /** Links an Expense to a Schedule (replacing any link), optionally for one Due date. */
  linkSchedule: (ctx: Ctx, id: string, scheduleId: string, dueDate?: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = liveRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      if (row.kind !== "expense") throw new LedgerError("wrong_kind", "Only an Expense can be linked to a Schedule.");
      requireSchedule(tx, ctx, scheduleId);
      if (dueDate) assertDate(dueDate, "dueDate");
      assertDueDateFree(tx, scheduleId, dueDate ?? null, id);
      const before = loadEntryView(tx, ctx, id);
      tx.update(t.entry).set({ scheduleId, dueDate: dueDate ?? null, updatedAt: ctx.now() }).where(eq(t.entry.id, id)).run();
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "link", before, after });
      return after;
    }),

  unlinkSchedule: (ctx: Ctx, id: string): EntryView =>
    inTransaction(ctx, (tx) => {
      const row = liveRow(tx, ctx, id);
      requireDraftIfAgent(ctx, row.status);
      if (!row.scheduleId) throw new LedgerError("not_linked", `Entry ${id} is not linked to a Schedule.`);
      const before = loadEntryView(tx, ctx, id);
      tx.update(t.entry).set({ scheduleId: null, dueDate: null, updatedAt: ctx.now() }).where(eq(t.entry.id, id)).run();
      const after = loadEntryView(tx, ctx, id);
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action: "unlink", before, after });
      return after;
    }),
};

function softDelete(tx: Tx, ctx: Ctx, id: string, action: "discard" | "delete"): EntryView {
  const before = loadEntryView(tx, ctx, id);
  const at = ctx.now();
  tx.update(t.entry).set({ deletedAt: at, updatedAt: at }).where(eq(t.entry.id, id)).run();
  const after = loadEntryView(tx, ctx, id);
  recordHistory(tx, ctx, { subjectKind: "entry", subjectId: id, action, before, after });
  return after;
}
