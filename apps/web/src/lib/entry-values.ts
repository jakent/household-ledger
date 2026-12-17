/**
 * What the Add and Edit forms hand back, and how each becomes a request body:
 * the one place that decides which fields are sent (a new Entry, or only what
 * an edit changed, with the Shares re-sent when the payer or the Shares change).
 */
import type { EntryPatch, EntryView, NewEntry, SettlementMethod, ShareRule, SharesInput } from "@hl/shared";
import type { z } from "zod";

type NewEntryBody = z.input<typeof NewEntry>;
export type EntryPatchBody = z.input<typeof EntryPatch>;

export interface ExpenseValues {
  date: string;
  amountCents: number;
  description: string;
  payerPartyId: string;
  paidByPersonId: string | null;
  categoryId: string | null;
  /** The non-paying Parties' Shares as typed or defaulted. */
  shares: SharesInput;
  /** The Person changed the Shares themselves (a new Entry otherwise takes its Category's). */
  sharesOverridden: boolean;
  note: string;
  /** Adding only: the Schedule this Expense belongs to, and the Due date it stands for. */
  scheduleId?: string | null;
  dueDate?: string | null;
}

export interface SettlementValues {
  date: string;
  amountCents: number;
  payerPartyId: string;
  payeePartyId: string;
  method: SettlementMethod | null;
}

const sameRule = (a: ShareRule | undefined, b: ShareRule | undefined) =>
  !!a && !!b && (a.rule === "fraction" ? b.rule === "fraction" && a.numerator === b.numerator && a.denominator === b.denominator : b.rule === "amount" && a.amountCents === b.amountCents);

export function newExpenseBody(v: ExpenseValues): NewEntryBody {
  return {
    kind: "expense", date: v.date, amountCents: v.amountCents, payerPartyId: v.payerPartyId,
    ...(v.description ? { description: v.description } : {}),
    ...(v.paidByPersonId ? { paidByPersonId: v.paidByPersonId } : {}),
    ...(v.categoryId ? { categoryId: v.categoryId } : {}),
    ...(v.sharesOverridden || !v.categoryId ? { shares: v.shares } : {}),
    ...(v.scheduleId ? { scheduleId: v.scheduleId, ...(v.dueDate ? { dueDate: v.dueDate } : {}) } : {}),
  };
}

export function newSettlementBody(v: SettlementValues): NewEntryBody {
  return { kind: "settlement", date: v.date, amountCents: v.amountCents, payerPartyId: v.payerPartyId, payeePartyId: v.payeePartyId, ...(v.method ? { method: v.method } : {}) };
}

/** Only the fields of an Expense the Person changed; the Shares go again when the payer changed or they differ. */
export function expensePatch(entry: EntryView, v: ExpenseValues): EntryPatchBody {
  const payerChanged = v.payerPartyId !== entry.payerPartyId;
  const stored = Object.fromEntries(entry.shares.filter((s) => s.rule !== "remainder").map((s) => [s.partyId, s.rule as SharesInput[string]]));
  const sharesChanged = Object.keys(v.shares).some((id) => !sameRule(v.shares[id], stored[id]));
  const patch: EntryPatchBody = {};
  if (v.date !== entry.date) patch.date = v.date;
  if (v.amountCents !== entry.amountCents) patch.amountCents = v.amountCents;
  if (v.description !== entry.description) patch.description = v.description;
  if (payerChanged) patch.payerPartyId = v.payerPartyId;
  if (payerChanged || v.paidByPersonId !== entry.paidByPersonId) patch.paidByPersonId = v.paidByPersonId;
  if (v.categoryId !== entry.categoryId) patch.categoryId = v.categoryId;
  if (payerChanged || sharesChanged) patch.shares = v.shares;
  return patch;
}

/** Only the fields of a Settlement the Person changed: its method stays what it was (including none). */
export function settlementPatch(entry: EntryView, v: SettlementValues): EntryPatchBody {
  const patch: EntryPatchBody = {};
  if (v.date !== entry.date) patch.date = v.date;
  if (v.amountCents !== entry.amountCents) patch.amountCents = v.amountCents;
  if (v.payerPartyId !== entry.payerPartyId) patch.payerPartyId = v.payerPartyId;
  if (v.payeePartyId !== entry.payeePartyId) patch.payeePartyId = v.payeePartyId;
  if (v.method !== entry.settlementMethod) patch.settlementMethod = v.method;
  return patch;
}
