import type { EndCondition, PairBalance, Posting, Remaining, ShareRule } from "@hl/shared";
import type { StoredRule } from "../rules";

export type Channel = (typeof CHANNELS)[number];
export type EntryKind = "expense" | "settlement";
export type EntryStatus = "draft" | "confirmed";
export type SettlementMethod = (typeof SETTLEMENT_METHODS)[number];

export const CHANNELS = ["ui", "mcp", "schedule", "import"] as const;
export const SETTLEMENT_METHODS = ["venmo", "zelle", "cash", "other"] as const;

/**
 * Who is writing. A Person writes through the UI; a Person's agent writes over
 * `mcp` and says which agent it is (it becomes `source_agent` on its Drafts);
 * a Schedule posting or an import has no Person. `householdDb()` checks the shape.
 */
export type Actor =
  | { channel: "ui"; personId: string }
  | { channel: "mcp"; personId: string; agentName: string }
  | { channel: "schedule" | "import"; personId: null };

/** Rules for the non-paying Parties, by Party id. The payer's rule, if given, is ignored. */
export type SharesInput = Record<string, ShareRule>;

export interface ShareView {
  partyId: string;
  rule: StoredRule;
  owedCents: number;
}

export interface FlagView {
  id: string;
  entryId: string;
  raisedByPersonId: string;
  raisedAt: string;
  noteId: string;
  resolvedByPersonId: string | null;
  resolvedAt: string | null;
  resolutionNoteId: string | null;
}

export interface EntryView {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  payerPartyId: string;
  paidByPersonId: string | null;
  payeePartyId: string | null;
  date: string;
  amountCents: number;
  description: string;
  categoryId: string | null;
  scheduleId: string | null;
  dueDate: string | null;
  settlementMethod: SettlementMethod | null;
  sourceAgent: string | null;
  sourceChat: string | null;
  ynabTransactionId: string | null;
  duplicateReason: string | null;
  sourceImport: string | null;
  createdByPersonId: string | null;
  createdChannel: Channel;
  confirmedByPersonId: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** One row per Party for an Expense (the payer's is the remainder); none for a Settlement. */
  shares: ShareView[];
  openFlag: FlagView | null;
}

export interface EntrySummary {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  date: string;
  amountCents: number;
  description: string;
}

export interface NoteView {
  id: string;
  entryId: string;
  authorPersonId: string;
  channel: Channel;
  /** null once deleted: the text lives on in History. */
  body: string | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
}

export interface HistoryView {
  id: string;
  subjectKind: "entry" | "schedule" | "note" | "category";
  subjectId: string;
  action: string;
  actorPersonId: string | null;
  channel: Channel;
  at: string;
  before: unknown;
  after: unknown;
  reason: string | null;
}

export interface EntryDetail extends EntryView {
  notes: NoteView[];
  flags: FlagView[];
  history: HistoryView[];
}

export interface CategoryView {
  id: string;
  name: string;
  archivedAt: string | null;
  /** Default rule for each Party (the payer's is ignored when an Expense is written). */
  shares: SharesInput;
}

export interface NewExpense {
  date: string;
  amountCents: number;
  description?: string;
  payerPartyId: string;
  paidByPersonId?: string;
  categoryId?: string;
  /** Omit to use the Category's defaults. */
  shares?: SharesInput;
  scheduleId?: string;
  dueDate?: string;
  sourceChat?: string;
  ynabTransactionId?: string;
  duplicateReason?: string;
}

export interface NewSettlement {
  date: string;
  amountCents: number;
  payerPartyId: string;
  payeePartyId: string;
  method?: SettlementMethod;
  description?: string;
  sourceChat?: string;
  ynabTransactionId?: string;
  duplicateReason?: string;
}

/** `undefined` leaves a field alone; `null` clears an optional one. */
export interface EntryPatch {
  date?: string;
  amountCents?: number;
  description?: string;
  payerPartyId?: string;
  paidByPersonId?: string | null;
  categoryId?: string | null;
  /** Expense: replaces every Share. */
  shares?: SharesInput;
  /** Expense: after a payer change, take the Shares from the Category's defaults instead of `shares`. */
  reapplyCategoryDefaults?: boolean;
  payeePartyId?: string;
  settlementMethod?: SettlementMethod | null;
  sourceChat?: string | null;
  ynabTransactionId?: string | null;
  duplicateReason?: string;
}

/** An agent's edit of a Draft: the field changes plus, optionally, its Schedule link, all in one write. */
export interface DraftPatch extends EntryPatch {
  /** A Schedule to link (with `dueDate`), or `null` to unlink; `undefined` leaves the link alone. */
  scheduleId?: string | null;
  /** The Due date of the linked Schedule; needs a `scheduleId`. */
  dueDate?: string;
}

export interface SearchQuery {
  text?: string;
  kind?: EntryKind;
  status?: EntryStatus;
  hasOpenFlag?: boolean;
  hasSourceAgent?: boolean;
  hasNotes?: boolean;
  categoryId?: string;
  scheduleId?: string;
  /** Inclusive, YYYY-MM-DD. */
  dateFrom?: string;
  dateTo?: string;
  includeDeleted?: boolean;
  cursor?: string;
  /** Default 50, at most 200. */
  limit?: number;
}

export interface SearchResult {
  entries: EntryView[];
  nextCursor: string | null;
}

export interface LedgerBalance {
  pairs: PairBalance[];
  draftCount: number;
  openFlagCount: number;
}

export type { EndCondition };

/** A Schedule as stored (and as History snapshots it): no derived values. */
export interface ScheduleSnapshot {
  id: string;
  description: string;
  amountCents: number;
  payerPartyId: string;
  categoryId: string;
  dayOfMonth: number;
  firstDueDate: string;
  /** The earliest Due date the clock may post (docs/spec/schedules.md § post_from). */
  postFrom: string;
  end: EndCondition;
  pausedAt: string | null;
  /** Skipped Due dates, oldest first. */
  skips: string[];
  /** Rules for the non-paying Parties, by Party id. */
  shares: SharesInput;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** A Schedule with everything derived from it and its linked Expenses. */
export interface ScheduleView extends ScheduleSnapshot {
  /** Sum of the confirmed, non-deleted linked Expenses as they now stand. */
  paidSoFarCents: number;
  ended: boolean;
  /** The next Due date to post and its amount; null when paused or Ended. */
  next: Posting | null;
  remaining: Remaining;
  projectedLastDate: string | null;
  /** Why the next posting cannot be written, if it cannot (its Shares no longer resolve for its amount); null when it can. */
  blockedReason: "invalid_shares" | null;
  /** Every live Expense linked to the Schedule, oldest first. */
  expenses: EntrySummary[];
}

export interface NewSchedule {
  description: string;
  amountCents: number;
  payerPartyId: string;
  categoryId: string;
  /** 1 to 28. */
  dayOfMonth: number;
  /** The first Due date: on `dayOfMonth`. A date in the past is caught up by the clock. */
  firstDueDate: string;
  /** Omit to use the Category's defaults. */
  shares?: SharesInput;
  end?: EndCondition;
}

/** `undefined` leaves a field alone. */
export interface SchedulePatch {
  description?: string;
  amountCents?: number;
  payerPartyId?: string;
  categoryId?: string;
  dayOfMonth?: number;
  /** Replaces every rule. A payer change needs it. */
  shares?: SharesInput;
  /** `{ kind: "none" }` removes the end condition. */
  end?: EndCondition;
}
