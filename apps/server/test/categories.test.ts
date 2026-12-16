import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import { half, insertSchedule, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

describe("Categories", () => {
  const setup = () => {
    const w = makeWorld();
    const groceries = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
    return { w, groceries };
  };

  it("lists Categories by name with their default Shares, hiding archived ones", () => {
    const { w, groceries } = setup();
    const cleaning = w.avery.createCategory({ name: "Cleaning", shares: { [w.riverside]: half, [w.hilltop]: { rule: "amount", amountCents: 4000 } } });
    expect(w.avery.listCategories().map((c) => c.name)).toEqual(["Cleaning", "Groceries"]);
    w.avery.archiveCategory(cleaning.id);
    expect(w.avery.listCategories().map((c) => c.id)).toEqual([groceries.id]);
    expect(w.avery.listCategories({ includeArchived: true })).toHaveLength(2);
  });

  it("needs a rule for every Party and a valid one", () => {
    const w = makeWorld();
    expect(refusal(() => w.avery.createCategory({ name: "X", shares: { [w.riverside]: half } })).code).toBe("invalid_shares");
    expect(refusal(() => w.avery.createCategory({ name: "X", shares: { [w.riverside]: half, [w.hilltop]: { rule: "fraction", numerator: 3, denominator: 2 } } })).code).toBe("invalid_shares");
  });

  it("changing the defaults never touches an existing Expense", () => {
    const { w, groceries } = setup();
    const e = w.avery.createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: groceries.id });
    w.avery.editCategory(groceries.id, { name: "Food", shares: { [w.riverside]: half, [w.hilltop]: { rule: "amount", amountCents: 1 } } });
    expect(w.avery.getEntry(e.id).shares).toEqual(e.shares);
    expect(w.avery.createExpense({ date: "2026-01-05", amountCents: 1000, payerPartyId: w.riverside, categoryId: groceries.id }).shares.find((s) => s.partyId === w.hilltop)!.owedCents).toBe(1);
  });

  it("records create, edit and archive in History with before and after", () => {
    const { w, groceries } = setup();
    w.avery.editCategory(groceries.id, { name: "Food" });
    w.avery.archiveCategory(groceries.id);
    const h = w.avery.getHistory({ kind: "category", id: groceries.id });
    expect(h.map((r) => r.action)).toEqual(["create", "edit", "archive"]);
    expect(h[1]).toMatchObject({ before: { name: "Groceries" }, after: { name: "Food" }, actorPersonId: w.person("Avery"), channel: "ui" });
    expect((h[2]!.after as { archivedAt: string }).archivedAt).toBeTruthy();
  });

  it("unarchives, recording unarchive", () => {
    const { w, groceries } = setup();
    w.avery.archiveCategory(groceries.id);
    expect(w.avery.unarchiveCategory(groceries.id).archivedAt).toBeNull();
    expect(w.avery.getHistory({ kind: "category", id: groceries.id }).map((r) => r.action)).toEqual(["create", "archive", "unarchive"]);
  });

  it("writes no History for an edit, archive or unarchive that changes nothing", () => {
    const { w, groceries } = setup();
    w.avery.editCategory(groceries.id, {});
    w.avery.editCategory(groceries.id, { name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
    w.avery.unarchiveCategory(groceries.id);
    w.avery.archiveCategory(groceries.id);
    w.avery.archiveCategory(groceries.id);
    expect(w.avery.getHistory({ kind: "category", id: groceries.id }).map((r) => r.action)).toEqual(["create", "archive"]);
  });

  it("refuses an archived Category on new Expenses and on edits that move an Expense to it", () => {
    const { w, groceries } = setup();
    const old = w.avery.createCategory({ name: "Old", shares: { [w.riverside]: half, [w.hilltop]: half } });
    const e = w.avery.createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: old.id });
    w.avery.archiveCategory(old.id);
    const make = { date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: old.id };
    expect(refusal(() => w.avery.createExpense(make)).code).toBe("category_archived");
    expect(refusal(() => w.as("Casey", "mcp", "Claude").createExpense(make)).code).toBe("category_archived");
    expect(w.as(null, "import").createExpense(make).categoryId).toBe(old.id);
    const other = w.avery.createExpense({ ...make, categoryId: groceries.id });
    expect(refusal(() => w.avery.editEntry(other.id, { categoryId: old.id })).code).toBe("category_archived");
    // an existing Expense in the archived Category can still be edited, and reapply uses its defaults
    expect(w.avery.editEntry(e.id, { description: "still fine", categoryId: old.id }).description).toBe("still fine");
    expect(w.avery.editEntry(e.id, { amountCents: 2000 }).amountCents).toBe(2000);
  });

  it("refuses archiving a Category a live Schedule uses", () => {
    const { w, groceries } = setup();
    const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
    expect(refusal(() => w.avery.archiveCategory(groceries.id)).code).toBe("category_in_use");
    w.db.update(schema.schedule).set({ deletedAt: "2026-01-02T00:00:00.000Z" }).where(eq(schema.schedule.id, sid)).run();
    expect(w.avery.archiveCategory(groceries.id).archivedAt).not.toBeNull();
  });
});
