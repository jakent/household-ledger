/** Response shapes of the JSON API (docs/spec/api.md), in Glossary terms. The server's services return exactly these. */
import type { PairBalance } from "./balance";
import { SETTLEMENT_METHODS } from "./api";
import type { ShareRule } from "./shares";
import type { EndCondition, Posting, Remaining } from "./schedule-plan";
export const CHANNELS = ["ui", "mcp", "schedule", "import"] as const;
export type Channel = (typeof CHANNELS)[number];
export type EntryKind = "expense" | "settlement";
export type EntryStatus = "draft" | "confirmed";
export type SettlementMethod = (typeof SETTLEMENT_METHODS)[number];

/** A rule as stored: the payer's Share row (and only it) is the `remainder`. */
export type StoredRule = ShareRule | "remainder";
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

export interface SearchResult {
  entries: EntryView[];
  nextCursor: string | null;
}

export interface LedgerBalance {
  pairs: PairBalance[];
  draftCount: number;
  openFlagCount: number;
}

/** What one Draft or open-Flag Entry list returns: newest first, at most 200 of each. */
export interface NeedsALook {
  drafts: EntryView[];
  flagged: EntryView[];
}

/** One id of a batch confirm: the Entry as confirmed, or why that one was refused (the rest still ran). */
export type ConfirmResult = { id: string; entry: EntryView } | { id: string; error: { code: string; message: string; details: Record<string, unknown> } };

/** Text size 0 to 3, bold and contrast, saved on the Person. */
export interface DisplayPreferences {
  textSize: number;
  bold: boolean;
  highContrast: boolean;
}

export interface PartyView {
  id: string;
  name: string;
  people: { id: string; displayName: string }[];
}

/** The Household with its Parties and their active People. */
export interface HouseholdView {
  id: string;
  name: string;
  timeZone: string;
  parties: PartyView[];
}

/** `GET /api/household`: the Household and its Categories that are not archived. */
export interface HouseholdWithCategories extends HouseholdView {
  categories: CategoryView[];
}

/** `GET /api/me`: who is signed in and the Household's name and time zone. */
export interface MeView {
  person: { id: string; householdId: string; partyId: string; displayName: string };
  household: { id: string; name: string; timeZone: string };
}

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
  /** The first postings to come, oldest first (`next` is the first): what the clock would post, taken months and skips left out. Empty while paused or Ended. */
  upcoming: Posting[];
  remaining: Remaining;
  projectedLastDate: string | null;
  /** Why the next posting cannot be written, if it cannot (its Shares no longer resolve for its amount); null when it can. */
  blockedReason: "invalid_shares" | null;
  /** Every live Expense linked to the Schedule, oldest first. */
  expenses: EntrySummary[];
}

/** `GET /api/schedules/:id`: the view and the Schedule's History, oldest first. */
export interface ScheduleDetail extends ScheduleView {
  history: HistoryView[];
}
