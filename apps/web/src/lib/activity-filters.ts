import type { EntrySearch } from "../api/client";

export const FILTERS = [
  { key: "all", label: "All", query: {} },
  { key: "expenses", label: "Expenses", query: { kind: "expense" } },
  { key: "settlements", label: "Settlements", query: { kind: "settlement" } },
  { key: "flagged", label: "Flagged", query: { hasOpenFlag: true } },
  { key: "drafts", label: "Drafts", query: { status: "draft" } },
  { key: "agents", label: "From agents", query: { hasSourceAgent: true } },
  { key: "notes", label: "With notes", query: { hasNotes: true } },
] as const satisfies readonly { key: string; label: string; query: EntrySearch }[];

export type FilterKey = (typeof FILTERS)[number]["key"];
export const isFilterKey = (v: unknown): v is FilterKey => FILTERS.some((f) => f.key === v);
export const filterQuery = (key: FilterKey, text: string): EntrySearch => ({ ...FILTERS.find((f) => f.key === key)!.query, ...(text.trim() ? { text: text.trim() } : {}) });
