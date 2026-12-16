import { resolveShares, type ShareRule } from "@hl/shared";
import { existsSync, rmSync } from "node:fs";
import { ulid } from "ulid";
import { openDb } from "./db/client";
import { ruleToColumns } from "./db/rules";
import type { Db } from "./db/client";
import * as t from "./db/schema";

const NOW = "2026-01-31T12:00:00.000Z";
const half: ShareRule = { rule: "fraction", numerator: 1, denominator: 2 };

/** Seeds a made-up Household: two Parties, three People, two Categories, a few Entries. Never real data. */
export function seedHousehold(db: Db) {
  const householdId = ulid();
  const riverside = ulid();
  const hilltop = ulid();
  const partyIds = [riverside, hilltop];
  const groceries = ulid();
  const cleaning = ulid();

  db.insert(t.household).values({ id: householdId, name: "Seed Household", timeZone: "America/New_York", createdAt: NOW }).run();
  db.insert(t.party).values([
    { id: riverside, householdId, name: "Riverside" },
    { id: hilltop, householdId, name: "Hilltop" },
  ]).run();
  const [avery, , casey] = [ulid(), ulid(), ulid()];
  db.insert(t.person).values([
    { id: avery, householdId, partyId: riverside, displayName: "Avery", createdAt: NOW },
    { id: ulid(), householdId, partyId: riverside, displayName: "Blake", createdAt: NOW },
    { id: casey, householdId, partyId: hilltop, displayName: "Casey", createdAt: NOW },
  ]).run();
  db.insert(t.category).values([
    { id: groceries, householdId, name: "Groceries" },
    { id: cleaning, householdId, name: "Cleaning" },
  ]).run();
  db.insert(t.categoryShare).values([
    ...partyIds.map((partyId) => ({ categoryId: groceries, partyId, ...ruleToColumns(half) })),
    { categoryId: cleaning, partyId: riverside, ...ruleToColumns(half) },
    { categoryId: cleaning, partyId: hilltop, ...ruleToColumns({ rule: "amount", amountCents: 4000 }) },
  ]).run();

  const expense = (o: { date: string; description: string; amountCents: number; payer: string; payerPerson: string; categoryId: string; rules: Record<string, ShareRule>; status?: "draft" | "confirmed" }) => {
    const resolved = resolveShares({ amountCents: o.amountCents, payerPartyId: o.payer, partyIds, rules: o.rules });
    if (!resolved.ok) throw new Error(`Seed Shares failed: ${resolved.error.code}`);
    const id = ulid();
    const confirmed = (o.status ?? "confirmed") === "confirmed";
    db.insert(t.entry).values({
      id, householdId, kind: "expense", status: o.status ?? "confirmed", payerPartyId: o.payer, paidByPersonId: o.payerPerson,
      date: o.date, amountCents: o.amountCents, description: o.description, categoryId: o.categoryId,
      createdByPersonId: o.payerPerson, createdChannel: confirmed ? "ui" : "mcp",
      confirmedByPersonId: confirmed ? o.payerPerson : null, confirmedAt: confirmed ? NOW : null,
      sourceAgent: confirmed ? null : "seed-agent", createdAt: NOW, updatedAt: NOW,
    }).run();
    db.insert(t.share).values(partyIds.map((partyId) => ({
      entryId: id, partyId, owedCents: resolved.owedCents[partyId]!,
      ...ruleToColumns(partyId === o.payer ? "remainder" : o.rules[partyId]!),
    }))).run();
    return id;
  };

  expense({ date: "2026-01-04", description: "Groceries", amountCents: 8437, payer: riverside, payerPerson: avery, categoryId: groceries, rules: { [hilltop]: half } });
  expense({ date: "2026-01-11", description: "Groceries", amountCents: 5210, payer: hilltop, payerPerson: casey, categoryId: groceries, rules: { [riverside]: half } });
  expense({ date: "2026-01-15", description: "Cleaning service", amountCents: 12000, payer: riverside, payerPerson: avery, categoryId: cleaning, rules: { [hilltop]: { rule: "amount", amountCents: 4000 } } });
  expense({ date: "2026-01-22", description: "Groceries", amountCents: 3105, payer: hilltop, payerPerson: casey, categoryId: groceries, rules: { [riverside]: half } });
  expense({ date: "2026-01-29", description: "Groceries (draft from an agent)", amountCents: 2000, payer: riverside, payerPerson: avery, categoryId: groceries, rules: { [hilltop]: half }, status: "draft" });

  db.insert(t.entry).values({
    id: ulid(), householdId, kind: "settlement", status: "confirmed", payerPartyId: hilltop, payeePartyId: riverside,
    date: "2026-01-30", amountCents: 5000, description: "Venmo", settlementMethod: "venmo",
    createdByPersonId: casey, createdChannel: "ui", confirmedByPersonId: casey, confirmedAt: NOW, createdAt: NOW, updatedAt: NOW,
  }).run();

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
