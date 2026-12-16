import type { EndCondition, PairBalance, Posting, Remaining } from "@hl/shared";

// The shapes the API returns live in @hl/shared, so the web app sees what the services return.
export { CHANNELS, SETTLEMENT_METHODS } from "@hl/shared";
export type {
  Channel, CategoryView, EntryDetail, EntryKind, EntryStatus, EntrySummary, EntryView, FlagView, HistoryView, LedgerBalance, NoteView,
  SearchResult, SettlementMethod, ShareView, SharesInput, StoredRule,
} from "@hl/shared";
import type { Channel, EntryKind, EntryStatus, EntrySummary, EntryView, SettlementMethod, SharesInput } from "@hl/shared";

/**
 * Who is writing. A Person writes through the UI; a Person's agent writes over
 * `mcp` and says which agent it is (it becomes `source_agent` on its Drafts);
 * a Schedule posting or an import has no Person. `householdDb()` checks the shape.
 */
export type Actor =
  | { channel: "ui"; personId: string }
  | { channel: "mcp"; personId: string; agentName: string }
  | { channel: "schedule" | "import"; personId: null };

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
