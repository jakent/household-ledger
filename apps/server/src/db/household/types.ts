import type {
  BalanceQuery, CategoryListQuery, CategoryPatch as CategoryPatchBody, EndCondition, EntryPatch as EntryPatchBody, EntrySearchQuery, NewCategory as NewCategoryBody,
  NewExpense as NewExpenseBody, NewSettlement as NewSettlementBody, PairBalance, Posting, Remaining,
} from "@hl/shared";
import type { z } from "zod";

// The shapes the API returns live in @hl/shared, so the web app sees what the services return.
export { CHANNELS, SETTLEMENT_METHODS } from "@hl/shared";
export type {
  Channel, CategoryView, ConfirmResult, EntryDetail, EntryKind, EntryStatus, EntrySummary, EntryView, FlagView, HistoryView, LedgerBalance, NeedsALook, NoteView,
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

/**
 * What a write or a search is given. The shapes are the JSON API's zod schemas
 * (packages/shared/src/api.ts), so a renamed field fails typecheck on both sides.
 * The Source fields are not in those schemas: a Person's entries have no Source
 * (GLOSSARY), so only an agent or an import supplies them, and the service
 * refuses them from the UI (`refuseSourceFromUi`).
 */
interface SourceFields {
  sourceChat?: string;
  ynabTransactionId?: string;
  duplicateReason?: string;
}

export type NewExpense = Omit<z.output<typeof NewExpenseBody>, "kind"> & SourceFields;
export type NewSettlement = Omit<z.output<typeof NewSettlementBody>, "kind"> & SourceFields;
/** `undefined` leaves a field alone; `null` clears an optional one. */
export type EntryPatch = z.output<typeof EntryPatchBody> & { sourceChat?: string | null; ynabTransactionId?: string | null; duplicateReason?: string };
/** Limit defaults to 50; 1 to 200. */
export type SearchQuery = z.output<typeof EntrySearchQuery>;
export type BalanceOptions = z.output<typeof BalanceQuery>;
export type NewCategory = z.output<typeof NewCategoryBody>;
export type CategoryPatch = z.output<typeof CategoryPatchBody>;
export type CategoryListOptions = z.output<typeof CategoryListQuery>;

/** An agent's edit of a Draft: the field changes plus, optionally, its Schedule link, all in one write. */
export type DraftPatch = EntryPatch & {
  /** A Schedule to link (with `dueDate`), or `null` to unlink; `undefined` leaves the link alone. */
  scheduleId?: string | null;
  /** The Due date of the linked Schedule; needs a `scheduleId`. */
  dueDate?: string;
};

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
