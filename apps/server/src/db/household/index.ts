import { monotonicFactory } from "ulid";
import { LedgerError } from "../../errors";
import type { Db } from "../client";
import { getBalance } from "./balance";
import { needsALook, search } from "./search";
import { categories } from "./categories";
import { eq } from "drizzle-orm";
import * as t from "../schema";
import { assertActorShape, requirePerson, inTransaction, type Ctx } from "./context";
import { entries } from "./entries";
import { schedules } from "./schedules";
import { imports, type ImportItem } from "./import";
import { flags, notes } from "./notes-flags";
import type { Actor, BalanceOptions, CategoryListOptions, CategoryPatch, DraftPatch, EntryPatch, NewCategory, NewExpense, NewSchedule, NewSettlement, SchedulePatch, SearchQuery } from "./types";

export type * from "./types";
export { postDue } from "./posting";
export type { ImportItem, LinkImportedResult } from "./import";
export type { PostDueOptions, PostDueResult, PostedDue, FailedDue } from "./posting";

// Shared by every HouseholdDb so ids sort in write order even across instances.
const nextId = monotonicFactory();

export interface HouseholdDbOptions {
  /** UTC ISO timestamps; a seam for tests and the Schedule clock. */
  now?: () => string;
  newId?: () => string;
}

/**
 * Everything the server does with ledger tables, for one Household and one
 * actor. It is the only module that queries them (`layers.test.ts`): every
 * read and write is scoped to its Household, every write runs in a transaction
 * with its History row, and refusals are thrown as `LedgerError`.
 */
export function householdDb(db: Db, householdId: string, actor: Actor, opts: HouseholdDbOptions = {}) {
  assertActorShape(actor);
  const ctx: Ctx = { db, householdId, actor, now: opts.now ?? (() => new Date().toISOString()), newId: opts.newId ?? nextId };
  inTransaction(ctx, (tx) => {
    if (!tx.select().from(t.household).where(eq(t.household.id, householdId)).get()) throw new LedgerError("not_found", `Household ${householdId} not found.`);
    if (actor.personId) requirePerson(tx, ctx, actor.personId);
  });

  return {
    createExpense: (input: NewExpense) => entries.createExpense(ctx, input),
    createSettlement: (input: NewSettlement) => entries.createSettlement(ctx, input),
    getEntry: (id: string) => entries.getEntry(ctx, id),
    getHistory: (subject: { kind: "entry" | "category" | "schedule"; id: string }) => entries.getHistory(ctx, subject),
    editEntry: (id: string, patch: EntryPatch) => entries.editEntry(ctx, id, patch),
    editDraft: (id: string, patch: DraftPatch) => entries.editDraft(ctx, id, patch),
    confirmEntry: (id: string) => entries.confirmEntry(ctx, id),
    /** Confirms each Draft in its own transaction; one refusal does not stop the rest. */
    confirmEntries: (ids: string[]) => entries.confirmEntries(ctx, ids),
    discardEntry: (id: string) => entries.discardEntry(ctx, id),
    deleteEntry: (id: string) => entries.deleteEntry(ctx, id),
    restoreEntry: (id: string, opts?: { duplicateReason?: string }) => entries.restoreEntry(ctx, id, opts),
    linkSchedule: (id: string, scheduleId: string, dueDate?: string) => entries.linkSchedule(ctx, id, scheduleId, dueDate),
    unlinkSchedule: (id: string) => entries.unlinkSchedule(ctx, id),
    checkYnabTransactions: (ids: string[]) => entries.checkYnabTransactions(ctx, ids),
    findNearDuplicates: (q: { amountCents: number; date: string; exceptEntryId?: string }) => entries.findNearDuplicates(ctx, q),
    addNote: (entryId: string, body: string) => notes.add(ctx, entryId, body),
    editNote: (noteId: string, body: string) => notes.edit(ctx, noteId, body),
    deleteNote: (noteId: string) => notes.delete(ctx, noteId),
    raiseFlag: (entryId: string, note: string) => flags.raise(ctx, entryId, note),
    resolveFlag: (entryId: string, opts: { note?: string } = {}) => flags.resolve(ctx, entryId, opts),
    getBalance: (opts?: BalanceOptions) => getBalance(ctx, opts),
    search: (q: SearchQuery = {}) => search(ctx, q),
    /** What waits on a Person: every Draft, and every Entry with an open Flag. */
    needsALook: () => needsALook(ctx),
    listCategories: (opts?: CategoryListOptions) => categories.list(ctx, opts),
    createCategory: (input: NewCategory) => categories.create(ctx, input),
    editCategory: (id: string, patch: CategoryPatch) => categories.edit(ctx, id, patch),
    archiveCategory: (id: string) => categories.archive(ctx, id),
    unarchiveCategory: (id: string) => categories.unarchive(ctx, id),
    createSchedule: (input: NewSchedule) => schedules.create(ctx, input),
    editSchedule: (id: string, patch: SchedulePatch) => schedules.edit(ctx, id, patch),
    pauseSchedule: (id: string) => schedules.pause(ctx, id),
    resumeSchedule: (id: string) => schedules.resume(ctx, id),
    skipDueDate: (id: string, dueDate: string) => schedules.skip(ctx, id, dueDate),
    unskipDueDate: (id: string, dueDate: string) => schedules.unskip(ctx, id, dueDate),
    deleteSchedule: (id: string) => schedules.delete(ctx, id),
    getSchedule: (id: string) => schedules.get(ctx, id),
    scheduleDescription: (id: string) => schedules.description(ctx, id),
    listSchedules: () => schedules.list(ctx),
    /** The Splitwise import (import actor only): everything or nothing, once; `dryRun` writes, checks, then rolls back. */
    importEntries: (items: ImportItem[], opts?: { dryRun?: boolean; expectedNets?: Record<string, number> }) => imports.importEntries(ctx, items, opts),
    /** Links imported Expenses whose description contains the text to a Schedule, without a Due date (import actor only); `dryRun` writes nothing. */
    linkImportedToSchedule: (scheduleId: string, text: string, opts?: { dryRun?: boolean }) => imports.linkImportedToSchedule(ctx, scheduleId, text, opts),
    /** Hard-deletes every imported Entry with its Shares, Notes, Flags and History; refused once a non-import Entry exists. */
    undoImport: () => imports.undoImport(ctx),
  };
}

export type HouseholdDb = ReturnType<typeof householdDb>;
