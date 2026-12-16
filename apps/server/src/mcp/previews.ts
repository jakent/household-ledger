import type { PairBalance } from "@hl/shared";
import type { HouseholdDb } from "../db/household";
import { describePair } from "./pairs";
import { renderPreview } from "./preview";
import type { Household } from "./tools";

/** The Parties and People of a Household as the id-to-name maps `renderPreview` reads. */
export const namesOf = (household: Household) => ({
  parties: Object.fromEntries(household.parties.map((p) => [p.id, p.name])),
  people: Object.fromEntries(household.parties.flatMap((p) => p.people.map((x) => [x.id, x.displayName]))),
});

/** Pairs as the tools report them: neutral, and from the caller's Party's side (`describePair`). */
export const pairsOut = (household: Household, youPartyId: string, pairs: readonly PairBalance[]) => {
  const { parties } = namesOf(household);
  return pairs.map((p) => describePair(parties, youPartyId, p));
};

/**
 * Gathers what `renderPreview` needs for one Entry through `HouseholdDb`: the
 * Entry, Category defaults, a linked Schedule, near-duplicates, and for a Draft
 * the Balance now and as if it were confirmed.
 */
export function previewOf(hdb: HouseholdDb, household: Household, youPartyId: string, entryId: string) {
  const entry = hdb.getEntry(entryId);
  const categories = Object.fromEntries(hdb.listCategories({ includeArchived: true }).map((c) => [c.id, { name: c.name, shares: c.shares }]));
  const schedule = entry.scheduleId ? { description: hdb.getSchedule(entry.scheduleId).description } : null;
  const nearDuplicates = hdb.findNearDuplicates({ amountCents: entry.amountCents, date: entry.date, exceptEntryId: entry.id });
  const balance = entry.status === "draft" ? { now: hdb.getBalance().pairs, after: hdb.getBalance({ assumeConfirmed: [entry.id] }).pairs } : null;
  const { text, warnings } = renderPreview({ entry, ...namesOf(household), categories, schedule, balance, nearDuplicates });
  return {
    text,
    warnings,
    balance: balance && { now: pairsOut(household, youPartyId, balance.now), after: pairsOut(household, youPartyId, balance.after) },
    entry,
  };
}
