import { describe, expect, it } from "vitest";
import { postDue } from "../src/db/household";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

// Issue #17: restore and link hold a month, as the clock and skips do, not one exact Due date.
function setup() {
  const w = makeWorld();
  w.setToday("2026-02-01");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 10, firstDueDate: "2026-02-10" });
  const run = (date: string) => postDue(w.db, { now: () => `${date}T12:00:00Z` });
  const manual = (dueDate: string) => w.avery.createExpense({ date: dueDate, amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate });
  return { w, s, run, manual };
}

describe("a month is held once (issue #17)", () => {
  it("refuses to restore a manual Expense when the clock has since posted another Due date in its month", () => {
    const { w, s, run, manual } = setup();
    const feb10 = manual("2026-02-10");
    w.avery.deleteEntry(feb10.id);
    w.setToday("2026-02-12");
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    const posted = run("2026-02-21").posted;
    expect(posted.map((p) => p.dueDate)).toEqual(["2026-02-20"]);
    const err = refusal(() => w.avery.restoreEntry(feb10.id, {}));
    expect(err.code).toBe("schedule_due_taken");
    expect(w.avery.getEntry(feb10.id).deletedAt).not.toBeNull();
  });

  it("refuses to link an Expense to a Due date whose month a live Entry already holds", () => {
    const { w, s, manual } = setup();
    manual("2026-02-10");
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    const other = w.avery.createExpense({ date: "2026-02-20", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId });
    expect(refusal(() => w.avery.linkSchedule(other.id, s.id, "2026-02-20")).code).toBe("schedule_due_taken");
  });

  it("refuses to link to a month the clock has posted, even when that Expense is deleted", () => {
    const { w, s, run } = setup();
    const [feb] = run("2026-02-12").posted;
    w.avery.deleteEntry(feb!.entryId);
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    const other = w.avery.createExpense({ date: "2026-02-20", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId });
    expect(refusal(() => w.avery.linkSchedule(other.id, s.id, "2026-02-20")).code).toBe("schedule_due_taken");
  });

  it("a holder on a Due date after the 15th still holds its month against an earlier Due date", () => {
    const { w, s, manual } = setup();
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    manual("2026-02-20");
    w.avery.editSchedule(s.id, { dayOfMonth: 10 });
    const other = w.avery.createExpense({ date: "2026-02-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId });
    const err = refusal(() => w.avery.linkSchedule(other.id, s.id, "2026-02-10"));
    expect(err.code).toBe("schedule_due_taken");
    expect(w.avery.getEntry(other.id).dueDate).toBeNull();
  });

  it("still lets an Expense be re-linked to its own Due date and other months link freely", () => {
    const { w, s, manual } = setup();
    const feb = manual("2026-02-10");
    expect(w.avery.linkSchedule(feb.id, s.id, "2026-02-10").dueDate).toBe("2026-02-10");
    const mar = w.avery.createExpense({ date: "2026-03-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId });
    expect(w.avery.linkSchedule(mar.id, s.id, "2026-03-10").dueDate).toBe("2026-03-10");
  });

  it("a Draft holds its month too: a manual create and a link are refused", () => {
    const { w, s } = setup();
    const agent = w.as("Avery", "mcp", "Claude");
    agent.createExpense({ date: "2026-02-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-02-10" });
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    expect(refusal(() => w.avery.createExpense({ date: "2026-02-20", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-02-20" })).code).toBe("schedule_due_taken");
    const other = w.avery.createExpense({ date: "2026-02-20", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId });
    expect(refusal(() => w.avery.linkSchedule(other.id, s.id, "2026-02-20")).code).toBe("schedule_due_taken");
  });

  it("restores the clock's own Expense into its month after it was deleted", () => {
    const { w, run } = setup();
    const [feb] = run("2026-02-12").posted;
    w.avery.deleteEntry(feb!.entryId);
    expect(w.avery.restoreEntry(feb!.entryId, {}).deletedAt).toBeNull();
  });

  it("moves an Entry to another Due date within its own month", () => {
    const { w, s, manual } = setup();
    const feb = manual("2026-02-10");
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    expect(w.avery.linkSchedule(feb.id, s.id, "2026-02-20").dueDate).toBe("2026-02-20");
  });
});
