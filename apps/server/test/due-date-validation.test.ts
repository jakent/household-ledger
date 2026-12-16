import { describe, expect, it } from "vitest";
import { half, insertSchedule, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

// insertSchedule: monthly on the 1st, first Due date 2026-01-01.
function setup() {
  const w = makeWorld();
  const groceries = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
  const base = { date: "2026-03-05", amountCents: 1000, payerPartyId: w.riverside, categoryId: groceries.id };
  return { w, base, sid };
}

describe("Due date validation on Entries", () => {
  it("createExpense accepts a real Due date of the Schedule, whatever the Expense's own date", () => {
    const { w, base, sid } = setup();
    expect(w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2026-03-01" }).dueDate).toBe("2026-03-01");
  });

  it("createExpense refuses a date off the Schedule's day or before its first Due date", () => {
    const { w, base, sid } = setup();
    expect(refusal(() => w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2026-03-02" })).code).toBe("invalid_due_date");
    expect(refusal(() => w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2025-12-01" })).code).toBe("invalid_due_date");
  });

  it("linkSchedule applies the same rule", () => {
    const { w, base, sid } = setup();
    const e = w.avery.createExpense(base);
    expect(refusal(() => w.avery.linkSchedule(e.id, sid, "2026-03-02")).code).toBe("invalid_due_date");
    expect(w.avery.linkSchedule(e.id, sid, "2026-03-01").dueDate).toBe("2026-03-01");
  });

  it("linking without a Due date is still allowed", () => {
    const { w, base, sid } = setup();
    const e = w.avery.createExpense(base);
    expect(w.avery.linkSchedule(e.id, sid).dueDate).toBeNull();
  });
});
