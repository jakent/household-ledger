import { ulid } from "ulid";
import { openDb, type Db } from "../src/db/client";
import { createHousehold } from "../src/db/bootstrap";
import { householdDb, type Actor, type HouseholdDb } from "../src/db/household";
import * as t from "../src/db/schema";

/** A made-up Household: Riverside (Avery, Blake) and Hilltop (Casey). */
export function makeWorld() {
  const db = openDb(":memory:");
  const h = createHousehold(db, {
    name: "Test Household",
    timeZone: "America/New_York",
    parties: [
      { name: "Riverside", people: ["Avery", "Blake"] },
      { name: "Hilltop", people: ["Casey"] },
    ],
  });
  const party = (name: string) => h.parties.find((p) => p.name === name)!.id;
  const person = (name: string) => h.people.find((p) => p.displayName === name)!.id;
  let base = Date.UTC(2026, 0, 1, 12, 0, 0);
  let tick = 0;
  /** A strictly increasing fake clock, so ordering never depends on wall time. */
  const now = () => new Date(base + 1000 * tick++).toISOString();
  /** Moves the fake clock to noon UTC on a date (which is the same date in New York). */
  const setToday = (date: string) => { base = Date.parse(`${date}T12:00:00Z`); tick = 0; };
  const as = (name: string | null, channel: Actor["channel"] = "ui", agentName?: string): HouseholdDb =>
    householdDb(db, h.householdId, { personId: name ? person(name) : null, channel, agentName } as Actor, { now });
  return {
    db,
    householdId: h.householdId,
    riverside: party("Riverside"),
    hilltop: party("Hilltop"),
    person,
    as,
    /** Avery in the UI. */
    get avery() { return as("Avery"); },
    /** The CSV import: the one ui-free writer that may set a Source on a confirmed Entry. */
    get importer() { return as(null, "import"); },
    now,
    setToday,
  };
}
export type World = ReturnType<typeof makeWorld>;

export const half = { rule: "fraction", numerator: 1, denominator: 2 } as const;

/** A second, unrelated Household in the same database, for isolation tests. */
export function makeOtherHousehold(db: Db) {
  const h = createHousehold(db, {
    name: "Other Household",
    timeZone: "America/Chicago",
    parties: [{ name: "Elm", people: ["Drew"] }, { name: "Oak", people: ["Emery"] }],
  });
  const hdb = householdDb(db, h.householdId, { personId: h.people[0]!.id, channel: "ui" });
  const category = hdb.createCategory({ name: "Other groceries", shares: { [h.parties[0]!.id]: half, [h.parties[1]!.id]: half } });
  const entry = hdb.createExpense({ date: "2026-01-05", amountCents: 1000, payerPartyId: h.parties[0]!.id, categoryId: category.id });
  const note = hdb.addNote(entry.id, "other note");
  return { ...h, hdb, category, entry, note, elm: h.parties[0]!.id, oak: h.parties[1]!.id, drew: h.people[0]!.id };
}

/** A Schedule row, inserted directly: Schedule CRUD is not part of the ledger core yet. */
export function insertSchedule(db: Db, householdId: string, partyId: string, categoryId: string) {
  const id = ulid();
  db.insert(t.schedule).values({
    id, householdId, description: "Rent", amountCents: 100000, payerPartyId: partyId, categoryId,
    dayOfMonth: 1, firstDueDate: "2026-01-01", postFrom: "2026-01-01", endKind: "none",
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  }).run();
  return id;
}
