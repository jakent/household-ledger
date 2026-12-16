import { describe, expect, it } from "vitest";
import { half, insertSchedule, makeOtherHousehold, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

/** Every id of another Household is refused as not_found, whichever write it is given to. */
function setup() {
  const w = makeWorld();
  const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const other = makeOtherHousehold(w.db);
  const otherSchedule = insertSchedule(w.db, other.householdId, other.elm, other.category.id);
  const mine = w.avery.createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id });
  const myDraft = w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id });
  const base = { date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id };
  return { w, cat, other, otherSchedule, mine, myDraft, base };
}
const notFound = (fn: () => unknown) => expect(refusal(fn).code).toBe("not_found");

describe("cross-Household safety", () => {
  it("refuses another Household's ids when creating", () => {
    const { w, other, otherSchedule, base } = setup();
    notFound(() => w.avery.createExpense({ ...base, payerPartyId: other.elm }));
    notFound(() => w.avery.createExpense({ ...base, paidByPersonId: other.drew }));
    notFound(() => w.avery.createExpense({ ...base, categoryId: other.category.id }));
    notFound(() => w.avery.createExpense({ ...base, scheduleId: otherSchedule, dueDate: "2026-01-01" }));
    notFound(() => w.avery.createExpense({ ...base, shares: { [other.oak]: half } }));
    notFound(() => w.avery.createSettlement({ date: "2026-01-04", amountCents: 100, payerPartyId: other.elm, payeePartyId: w.riverside }));
    notFound(() => w.avery.createSettlement({ date: "2026-01-04", amountCents: 100, payerPartyId: w.riverside, payeePartyId: other.oak }));
  });

  it("refuses another Household's ids when editing", () => {
    const { w, other, mine } = setup();
    notFound(() => w.avery.editEntry(other.entry.id, { description: "x" }));
    notFound(() => w.avery.editEntry(mine.id, { payerPartyId: other.elm, reapplyCategoryDefaults: true }));
    notFound(() => w.avery.editEntry(mine.id, { paidByPersonId: other.drew }));
    notFound(() => w.avery.editEntry(mine.id, { categoryId: other.category.id }));
    notFound(() => w.avery.editEntry(mine.id, { shares: { [other.oak]: half } }));
  });

  it("refuses another Household's Entry in every Entry action", () => {
    const { w, other, otherSchedule, mine } = setup();
    notFound(() => w.avery.confirmEntry(other.entry.id));
    notFound(() => w.avery.discardEntry(other.entry.id));
    notFound(() => w.avery.deleteEntry(other.entry.id));
    notFound(() => w.avery.restoreEntry(other.entry.id));
    notFound(() => w.avery.linkSchedule(other.entry.id, otherSchedule));
    notFound(() => w.avery.unlinkSchedule(other.entry.id));
    notFound(() => w.avery.linkSchedule(mine.id, otherSchedule));
    notFound(() => w.avery.getEntry(other.entry.id));
    notFound(() => w.avery.getHistory({ kind: "entry", id: other.entry.id }));
    notFound(() => w.avery.getHistory({ kind: "category", id: other.category.id }));
  });

  it("refuses another Household's Entry and Note for Notes and Flags", () => {
    const { w, other } = setup();
    notFound(() => w.avery.addNote(other.entry.id, "hi"));
    notFound(() => w.avery.editNote(other.note.id, "hi"));
    notFound(() => w.avery.deleteNote(other.note.id));
    notFound(() => w.avery.raiseFlag(other.entry.id, "hi"));
    notFound(() => w.avery.resolveFlag(other.entry.id));
  });

  it("refuses another Household's Category", () => {
    const { w, other } = setup();
    notFound(() => w.avery.editCategory(other.category.id, { name: "x" }));
    notFound(() => w.avery.archiveCategory(other.category.id));
    notFound(() => w.avery.createCategory({ name: "x", shares: { [other.elm]: half, [other.oak]: half } }));
  });

  it("never leaks the other Household through reads", () => {
    const { w, other, mine, myDraft } = setup();
    other.hdb.raiseFlag(other.entry.id, "other flag");
    householdDb(w.db, other.householdId, { personId: null, channel: "import" }).createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: other.elm, categoryId: other.category.id, ynabTransactionId: "other-y" });
    expect(w.avery.listCategories().map((c) => c.id)).not.toContain(other.category.id);
    expect(w.avery.search({}).entries.map((e) => e.id).sort()).toEqual([mine.id, myDraft.id].sort());
    expect(w.avery.search({ categoryId: other.category.id }).entries).toEqual([]);
    expect(w.avery.search({ text: "other" }).entries).toEqual([]);
    expect(w.avery.checkYnabTransactions(["other-y"])).toEqual([{ ynabTransactionId: "other-y", entry: null }]);
    expect(w.avery.findNearDuplicates({ amountCents: 1000, date: "2026-01-04", exceptEntryId: mine.id }).map((e) => e.id)).toEqual([myDraft.id]);
    expect(w.avery.getBalance().openFlagCount).toBe(0);
  });

  it("refuses a Household or actor that is not one's own", () => {
    const { w, other } = setup();
    notFound(() => makeWorldWith(w, other.householdId, w.person("Avery")));
    notFound(() => makeWorldWith(w, w.householdId, other.drew));
    notFound(() => makeWorldWith(w, "no-such-household", w.person("Avery")));
  });
});

import { householdDb } from "../src/db/household";
function makeWorldWith(w: ReturnType<typeof makeWorld>, householdId: string, personId: string | null) {
  return householdDb(w.db, householdId, { personId: personId as string, channel: "ui" });
}
