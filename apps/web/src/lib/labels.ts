import type { CategoryView, EntryView, HouseholdWithCategories } from "@hl/shared";

/** Names for ids, from the Household read. Unknown ids read as "Someone", never as raw ids. */
export interface Labels {
  party(id: string | null): string;
  person(id: string | null): string;
  category(id: string | null): string | null;
}

export function makeLabels(h: HouseholdWithCategories | undefined, extraCategories: readonly CategoryView[] = []): Labels {
  const parties = new Map((h?.parties ?? []).map((p) => [p.id, p.name]));
  const people = new Map((h?.parties ?? []).flatMap((p) => p.people.map((x) => [x.id, x.displayName] as const)));
  const cats = new Map([...(h?.categories ?? []), ...extraCategories].map((c) => [c.id, c.name]));
  return {
    party: (id) => (id && parties.get(id)) || "Someone",
    person: (id) => (id && people.get(id)) || "Someone",
    category: (id) => (id ? cats.get(id) ?? null : null),
  };
}

export const entryTitle = (e: Pick<EntryView, "kind" | "description">) => e.description || (e.kind === "settlement" ? "Settlement" : "Expense");
