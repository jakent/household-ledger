import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { balanceView, deriveBalances, formatCents, type BalanceEntry } from "@hl/shared";
import { openDb } from "../src/db/client";
import * as t from "../src/db/schema";
import { householdDb } from "../src/db/household";
import { seedHousehold } from "../src/seed";

/** Reads confirmed and draft Entries the way the ledger will, for Balance derivation. */
function balanceEntries(db: ReturnType<typeof openDb>, householdId: string): BalanceEntry[] {
  return db
    .select()
    .from(t.entry)
    .where(eq(t.entry.householdId, householdId))
    .all()
    .map((e): BalanceEntry => {
      if (e.kind === "settlement") {
        return { kind: "settlement", status: e.status, deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, payeePartyId: e.payeePartyId!, amountCents: e.amountCents };
      }
      const shares = db.select().from(t.share).where(eq(t.share.entryId, e.id)).all();
      return { kind: "expense", status: e.status, deletedAt: e.deletedAt, payerPartyId: e.payerPartyId, shares };
    });
}

describe("seedHousehold", () => {
  const db = openDb(":memory:");
  const seeded = seedHousehold(db);

  it("builds a made-up Household with two Parties and three People", () => {
    const h = db.select().from(t.household).get()!;
    expect(h.timeZone).toBe("America/New_York");
    expect(db.select().from(t.party).all().map((p) => p.name).sort()).toEqual(["Hilltop", "Riverside"]);
    expect(db.select().from(t.person).all()).toHaveLength(3);
  });

  it("has Groceries split in half and Cleaning at a fixed amount", () => {
    const cats = Object.fromEntries(db.select().from(t.category).all().map((c) => [c.name, c.id]));
    const shares = (name: string) => db.select().from(t.categoryShare).where(eq(t.categoryShare.categoryId, cats[name]!)).all();
    expect(shares("Groceries").map((s) => [s.rule, s.numerator, s.denominator])).toEqual([["fraction", 1, 2], ["fraction", 1, 2]]);
    expect(shares("Cleaning").filter((s) => s.rule === "amount").map((s) => s.amountCents)).toEqual([4000]);
  });

  it("writes Shares that add up to each Expense's amount", () => {
    for (const e of db.select().from(t.entry).where(eq(t.entry.kind, "expense")).all()) {
      const owed = db.select().from(t.share).where(eq(t.share.entryId, e.id)).all().reduce((s, r) => s + r.owedCents, 0);
      expect(owed).toBe(e.amountCents);
    }
  });

  it("derives the expected Balance, ignoring the Draft", () => {
    const balances = deriveBalances(balanceEntries(db, seeded.householdId));
    // Hilltop owes 42.18 + 40.00 = 82.18, Riverside owes 26.05 + 15.52 = 41.57, so Hilltop
    // owes 40.61; its $50.00 Settlement takes that past zero, so Riverside owes Hilltop $9.39.
    expect(balances).toEqual([{ debtorPartyId: seeded.parties.riverside, creditorPartyId: seeded.parties.hilltop, cents: 939 }]);
    expect(formatCents(939)).toBe("$9.39");
    expect(balanceView(balances, seeded.parties.hilltop)).toEqual([{ otherPartyId: seeded.parties.riverside, direction: "owes_you", cents: 939 }]);
  });

  it("has one Schedule of each end kind (none, count, total) for the UI to show", () => {
    const peek = householdDb(db, seeded.householdId, { personId: db.select().from(t.person).get()!.id, channel: "ui" });
    const schedules = peek.listSchedules();
    expect(schedules.map((s) => s.end.kind).sort()).toEqual(["count", "none", "total"]);
    for (const s of schedules) {
      expect(s.next).not.toBeNull();
      expect(s.blockedReason).toBeNull();
      expect(s.expenses).toEqual([]);
    }
    const total = schedules.find((s) => s.end.kind === "total")!;
    expect(total.remaining).toMatchObject({ kind: "total" });
  });
});
