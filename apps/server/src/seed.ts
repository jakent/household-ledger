import { type ShareRule } from "@hl/shared";
import { existsSync, rmSync } from "node:fs";
import { createHousehold } from "./db/bootstrap";
import { householdDb } from "./db/household";
import { openDb } from "./db/client";
import type { Db } from "./db/client";

const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);
const half: ShareRule = { rule: "fraction", numerator: 1, denominator: 2 };

/** Seeds a made-up Household: two Parties, three People, two Categories, a few Entries and three Schedules. Never real data. */
export function seedHousehold(db: Db) {
  const created = createHousehold(db, {
    name: "Seed Household",
    timeZone: "America/New_York",
    now: new Date(NOW).toISOString(),
    parties: [
      { name: "Riverside", people: ["Avery", "Blake"] },
      { name: "Hilltop", people: ["Casey"] },
    ],
  });
  const { householdId } = created;
  const riverside = created.parties[0]!.id;
  const hilltop = created.parties[1]!.id;
  const person = (name: string) => created.people.find((p) => p.displayName === name)!.id;

  let tick = 0;
  const now = () => new Date(NOW + tick++ * 1000).toISOString();
  const as = (name: string) => householdDb(db, householdId, { personId: person(name), channel: "ui" }, { now });
  const asAgent = (name: string, agentName: string) => householdDb(db, householdId, { personId: person(name), channel: "mcp", agentName }, { now });
  const avery = as("Avery");
  const casey = as("Casey");

  const groceries = avery.createCategory({ name: "Groceries", shares: { [riverside]: half, [hilltop]: half } });
  const cleaning = avery.createCategory({ name: "Cleaning", shares: { [riverside]: half, [hilltop]: { rule: "amount", amountCents: 4000 } } });

  avery.createExpense({ date: "2026-01-04", description: "Groceries", amountCents: 8437, payerPartyId: riverside, paidByPersonId: person("Avery"), categoryId: groceries.id });
  casey.createExpense({ date: "2026-01-11", description: "Groceries", amountCents: 5210, payerPartyId: hilltop, paidByPersonId: person("Casey"), categoryId: groceries.id });
  avery.createExpense({ date: "2026-01-15", description: "Cleaning service", amountCents: 12000, payerPartyId: riverside, paidByPersonId: person("Avery"), categoryId: cleaning.id });
  casey.createExpense({ date: "2026-01-22", description: "Groceries", amountCents: 3105, payerPartyId: hilltop, paidByPersonId: person("Casey"), categoryId: groceries.id });
  asAgent("Avery", "seed-agent").createExpense({ date: "2026-01-29", description: "Groceries (draft from an agent)", amountCents: 2000, payerPartyId: riverside, paidByPersonId: person("Avery"), categoryId: groceries.id });
  casey.createSettlement({ date: "2026-01-30", description: "Venmo", amountCents: 5000, payerPartyId: hilltop, payeePartyId: riverside, method: "venmo" });

  // One Schedule of each end kind, all still to come, so the UI has something to show.
  avery.createSchedule({ description: "Internet", amountCents: 7999, payerPartyId: riverside, categoryId: groceries.id, dayOfMonth: 5, firstDueDate: "2026-02-05" });
  avery.createSchedule({ description: "Cleaning service (six visits)", amountCents: 12000, payerPartyId: riverside, categoryId: cleaning.id, dayOfMonth: 15, firstDueDate: "2026-02-15", end: { kind: "count", count: 6 } });
  casey.createSchedule({ description: "Furniture repayment", amountCents: 25000, payerPartyId: hilltop, categoryId: groceries.id, dayOfMonth: 1, firstDueDate: "2026-03-01", end: { kind: "total", totalCents: 90000 } });

  return { householdId, parties: { riverside, hilltop } };
}

/** Writes a seeded dev database file. Refuses to touch an existing file unless `reset`. */
export function seedFile(path: string, opts: { reset?: boolean } = {}) {
  const files = [path, `${path}-wal`, `${path}-shm`];
  if (existsSync(path) && !opts.reset) throw new Error(`${path} already exists; pass --reset to replace it.`);
  for (const f of files) if (existsSync(f)) rmSync(f);
  const db = openDb(path);
  const seeded = seedHousehold(db);
  db.$client.close();
  return seeded;
}
