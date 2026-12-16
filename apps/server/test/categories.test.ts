import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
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
    expect(h.map((r) => r.action)).toEqual(["create", "edit", "edit"]);
    expect(h[1]).toMatchObject({ before: { name: "Groceries" }, after: { name: "Food" }, actorPersonId: w.person("Avery"), channel: "ui" });
    expect((h[2]!.after as { archivedAt: string }).archivedAt).toBeTruthy();
  });
});
