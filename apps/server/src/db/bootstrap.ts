import { ulid } from "ulid";
import { LedgerError } from "../errors";
import type { Db } from "./client";
import * as t from "./schema";

export interface NewHousehold {
  name: string;
  timeZone: string;
  parties: { name: string; people: string[] }[];
  /** UTC ISO timestamp; defaults to now. */
  now?: string;
}

export interface CreatedHousehold {
  householdId: string;
  parties: { id: string; name: string }[];
  people: { id: string; displayName: string; partyId: string }[];
}

/**
 * Creates a Household with its Parties and People: the structure `HouseholdDb`
 * is scoped to. Setup only (seed, tests, and later the create-household command);
 * ledger rows are `HouseholdDb`'s.
 */
export function createHousehold(db: Db, input: NewHousehold): CreatedHousehold {
  const now = input.now ?? new Date().toISOString();
  const householdId = ulid();
  const parties = input.parties.map((p) => ({ id: ulid(), name: p.name }));
  const people = input.parties.flatMap((p, i) =>
    p.people.map((displayName) => ({ id: ulid(), displayName, partyId: parties[i]!.id })),
  );
  db.transaction((tx) => {
    tx.insert(t.household).values({ id: householdId, name: input.name, timeZone: input.timeZone, createdAt: now }).run();
    tx.insert(t.party).values(parties.map((p) => ({ ...p, householdId }))).run();
    if (people.length) tx.insert(t.person).values(people.map((p) => ({ ...p, householdId, createdAt: now }))).run();
  });
  return { householdId, parties, people };
}

/** Whether any Household exists: `create-household` makes the real one, once. */
export function householdExists(db: Db): boolean {
  return !!db.select({ id: t.household.id }).from(t.household).limit(1).get();
}

/** The id of the one Household an operator command acts on; refuses if there is none or more than one. */
export function soleHouseholdId(db: Db): string {
  const rows = db.select({ id: t.household.id }).from(t.household).limit(2).all();
  if (rows.length !== 1) throw new LedgerError("invalid_input", rows.length ? "More than one Household exists." : "No Household exists yet; run create-household first.");
  return rows[0]!.id;
}
