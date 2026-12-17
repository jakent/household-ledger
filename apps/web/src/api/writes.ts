/**
 * Writes, a hook per resource. Each returns plain async functions that resolve
 * `true` or `false` (never reject), and the message of the last failure to show.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api, ApiError } from "./client";
import { newScheduleBody, schedulePatch, type ScheduleValues } from "../lib/schedule-values";
import { expensePatch, newExpenseBody, newSettlementBody, settlementPatch, type EntryPatchBody, type ExpenseValues, type SettlementValues } from "../lib/entry-values";
import type { EntryView, ScheduleView } from "@hl/shared";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Wraps writes so a refusal is shown, not thrown: `error` is the last one, cleared by the next attempt. */
export function useGuarded() {
  const [error, setError] = useState<string>();
  const guard = useCallback(
    <A extends unknown[]>(write: (...a: A) => Promise<unknown>) =>
      async (...a: A): Promise<boolean> => {
        setError(undefined);
        try {
          await write(...a);
          return true;
        } catch (e) {
          setError(messageOf(e));
          return false;
        }
      },
    [],
  );
  return { error, guard };
}

/** Every read the ledger derives from Entries: a write to the ledger makes all of them stale. */
const LEDGER_READS = ["entries", "entry", "balance", "needs-a-look", "categories", "household", "schedules"];

/** A write to the ledger: afterwards every Entry-derived read is stale. */
export function useLedgerWrite<A, R>(fn: (arg: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => Promise.all(LEDGER_READS.map((k) => qc.invalidateQueries({ queryKey: [k] }))) });
}

export interface DuplicateHolder { id: string; description: string; amountCents: number; date: string }

/** Everything a Person can do to one Entry: confirm, discard, delete, restore, its Notes and its Flag. */
export function useEntryActions(entryId: string) {
  const { error, guard } = useGuarded();
  const [holder, setHolder] = useState<DuplicateHolder | null>(null);
  const confirm = useLedgerWrite(() => api.entries.confirm(entryId));
  const discard = useLedgerWrite(() => api.entries.discard(entryId));
  const remove = useLedgerWrite(() => api.entries.remove(entryId));
  const restore = useLedgerWrite((reason?: string) => api.entries.restore(entryId, reason));
  const addNote = useLedgerWrite((body: string) => api.notes.add(entryId, body));
  const editNote = useLedgerWrite((a: { id: string; body: string }) => api.notes.edit(a.id, a.body));
  const deleteNote = useLedgerWrite((id: string) => api.notes.remove(id));
  const link = useLedgerWrite((a: { scheduleId: string; dueDate?: string }) => api.entries.linkSchedule(entryId, a.scheduleId, a.dueDate));
  const unlink = useLedgerWrite(() => api.entries.unlinkSchedule(entryId));
  const raise = useLedgerWrite((note: string) => api.flags.raise(entryId, note));
  const resolve = useLedgerWrite((note: string) => api.flags.resolve(entryId, note));

  // A restore another Entry's YNAB transaction blocks is not an error: it names the holder and asks for a reason.
  const tryRestore = guard(async (reason?: string) => {
    try {
      await restore.mutateAsync(reason);
      setHolder(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === "duplicate_ynab_transaction") setHolder(e.details.entry as DuplicateHolder);
      else throw e;
    }
  });

  return {
    error, holder,
    confirm: guard(() => confirm.mutateAsync()),
    discard: guard(() => discard.mutateAsync()),
    remove: guard(() => remove.mutateAsync()),
    restore: tryRestore,
    addNote: guard((body: string) => addNote.mutateAsync(body)),
    editNote: guard((id: string, body: string) => editNote.mutateAsync({ id, body })),
    deleteNote: guard((id: string) => deleteNote.mutateAsync(id)),
    linkSchedule: guard((scheduleId: string, dueDate?: string) => link.mutateAsync({ scheduleId, ...(dueDate ? { dueDate } : {}) })),
    unlinkSchedule: guard(() => unlink.mutateAsync()),
    raiseFlag: guard((note: string) => raise.mutateAsync(note)),
    resolveFlag: guard((note: string) => resolve.mutateAsync(note)),
  };
}

export interface CreatedExpense { entry: EntryView; note: string; noteError: string | undefined }

/** A new Expense with its first Note: the Expense stands even if the Note is refused (`noteError` says so). */
export function useCreateExpense() {
  const [error, setError] = useState<string>();
  const create = useLedgerWrite(async (v: ExpenseValues): Promise<CreatedExpense> => {
    const entry = await api.entries.create(newExpenseBody(v));
    if (!v.note) return { entry, note: "", noteError: undefined };
    try {
      await api.notes.add(entry.id, v.note);
      return { entry, note: v.note, noteError: undefined };
    } catch (e) {
      return { entry, note: v.note, noteError: messageOf(e) };
    }
  });
  return {
    error,
    /** The created Expense, or null when it was refused (`error` says why). */
    create: async (v: ExpenseValues): Promise<CreatedExpense | null> => {
      setError(undefined);
      try {
        return await create.mutateAsync(v);
      } catch (e) {
        setError(messageOf(e));
        return null;
      }
    },
  };
}

export function useCreateSettlement() {
  const { error, guard } = useGuarded();
  const create = useLedgerWrite((v: SettlementValues) => api.entries.create(newSettlementBody(v)));
  return { error, create: guard((v: SettlementValues) => create.mutateAsync(v)) };
}

export function useUpdateEntry(entry: EntryView) {
  const { error, guard } = useGuarded();
  const update = useLedgerWrite((patch: EntryPatchBody) => (Object.keys(patch).length ? api.entries.update(entry.id, patch) : Promise.resolve(entry)));
  return {
    error,
    saveExpense: guard((v: ExpenseValues) => update.mutateAsync(expensePatch(entry, v))),
    saveSettlement: guard((v: SettlementValues) => update.mutateAsync(settlementPatch(entry, v))),
  };
}

/** A Category write: Categories show by name in lists of Entries too, so Household is refreshed with the Category lists. */
function useCategoryWrite<A, R>(fn: (arg: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => Promise.all(["categories", "household"].map((k) => qc.invalidateQueries({ queryKey: [k] }))) });
}

export function useCategoryActions() {
  const { error, guard } = useGuarded();
  const create = useCategoryWrite(api.categories.create);
  const update = useCategoryWrite((a: { id: string; body: Parameters<typeof api.categories.update>[1] }) => api.categories.update(a.id, a.body));
  const archive = useCategoryWrite(api.categories.archive);
  const unarchive = useCategoryWrite(api.categories.unarchive);
  return {
    error,
    create: guard((body: Parameters<typeof api.categories.create>[0]) => create.mutateAsync(body)),
    update: guard((id: string, body: Parameters<typeof api.categories.update>[1]) => update.mutateAsync({ id, body })),
    archive: guard((id: string) => archive.mutateAsync(id)),
    unarchive: guard((id: string) => unarchive.mutateAsync(id)),
  };
}

/** Everything a Person can do to one Schedule besides editing it. Schedule writes can post or change Expenses, so they refresh the ledger reads too. */
export function useScheduleActions(id: string) {
  const { error, guard } = useGuarded();
  const pause = useLedgerWrite(() => api.schedules.pause(id));
  const resume = useLedgerWrite(() => api.schedules.resume(id));
  const skip = useLedgerWrite((dueDate: string) => api.schedules.skip(id, dueDate));
  const unskip = useLedgerWrite((dueDate: string) => api.schedules.unskip(id, dueDate));
  const remove = useLedgerWrite(() => api.schedules.remove(id));
  return {
    error,
    pause: guard(() => pause.mutateAsync()),
    resume: guard(() => resume.mutateAsync()),
    skip: guard((dueDate: string) => skip.mutateAsync(dueDate)),
    unskip: guard((dueDate: string) => unskip.mutateAsync(dueDate)),
    remove: guard(() => remove.mutateAsync()),
  };
}

/** A new Schedule: the created one, or null when it was refused (`error` says why). */
export function useCreateSchedule() {
  const [error, setError] = useState<string>();
  const create = useLedgerWrite((v: ScheduleValues) => api.schedules.create(newScheduleBody(v)));
  return {
    error,
    create: async (v: ScheduleValues): Promise<ScheduleView | null> => {
      setError(undefined);
      try {
        return await create.mutateAsync(v);
      } catch (e) {
        setError(messageOf(e));
        return null;
      }
    },
  };
}

export function useUpdateSchedule(schedule: ScheduleView) {
  const { error, guard } = useGuarded();
  const update = useLedgerWrite((patch: ReturnType<typeof schedulePatch>) => (Object.keys(patch).length ? api.schedules.update(schedule.id, patch) : Promise.resolve(schedule)));
  return { error, save: guard((v: ScheduleValues) => update.mutateAsync(schedulePatch(schedule, v))) };
}
