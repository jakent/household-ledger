/** Response shapes of the JSON API (docs/spec/api.md), in Glossary terms. The server's services return exactly these. */
import type { PairBalance } from "./balance";
import { SETTLEMENT_METHODS } from "./api";
import type { ShareRule } from "./shares";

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
