import { describe, expect, it } from "vitest";
import { postDue } from "../src/db/household";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

// Rent: 300 on the 10th from 2026-01-10. `run` is the clock at a given day.
function setup(end?: Parameters<ReturnType<typeof makeWorld>["avery"]["createSchedule"]>[0]["end"]) {
  const w = makeWorld();
  w.setToday("2026-01-01");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 10, firstDueDate: "2026-01-10", end });
  const run = (date: string) => postDue(w.db, { now: () => `${date}T12:00:00Z` });
  const actions = () => w.avery.getHistory({ kind: "schedule", id: s.id }).map((h) => h.action);
  return { w, s, run, actions };
}

describe("a removed posting stays removed", () => {
  it("deleting a posted Expense skips its Due date, and restoring it lifts the skip", () => {
    const { w, s, run, actions } = setup();
    const [jan] = run("2026-02-12").posted;
    w.avery.deleteEntry(jan!.entryId);
    expect(w.avery.getSchedule(s.id).skips).toEqual(["2026-01-10"]);
    expect(actions()).toEqual(["create", "skip"]);
    run("2026-02-13");
    expect(w.avery.getSchedule(s.id).expenses.map((e) => e.date)).toEqual(["2026-02-10"]);
    w.avery.restoreEntry(jan!.entryId);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(actions()).toEqual(["create", "skip", "edit"]);
  });

  it("unlinking an Expense skips its Due date, and linking it again lifts the skip", () => {
    const { w, s, run } = setup();
    const [jan] = run("2026-01-12").posted;
    const e = w.avery.unlinkSchedule(jan!.entryId);
    expect(e.scheduleId).toBeNull();
    expect(w.avery.getSchedule(s.id).skips).toEqual(["2026-01-10"]);
    run("2026-01-13");
    expect(w.avery.getSchedule(s.id).expenses).toEqual([]);
    w.avery.linkSchedule(jan!.entryId, s.id, "2026-01-10");
    expect(w.avery.getSchedule(s.id)).toMatchObject({ skips: [], expenses: [{ id: jan!.entryId }] });
  });

  it("deleting or unlinking an Expense with no Due date adds no skip, and a Draft discard neither", () => {
    const { w, s } = setup();
    const e = w.avery.createExpense({ date: "2026-01-02", amountCents: 50, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id });
    w.avery.unlinkSchedule(e.id);
    const d = w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-01-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-01-10" });
    w.avery.discardEntry(d.id);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
  });

  it("deleting an Expense of a deleted Schedule is fine and writes no Schedule History", () => {
    const { w, s, run, actions } = setup();
    const [jan] = run("2026-01-12").posted;
    w.avery.deleteSchedule(s.id);
    w.avery.deleteEntry(jan!.entryId);
    expect(actions()).toEqual(["create", "delete"]);
  });

  it("skipping a Due date held only by a discarded Draft works", () => {
    const { w, s } = setup();
    const d = w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-04-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-04-10" });
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-04-10")).code).toBe("schedule_due_taken");
    w.avery.discardEntry(d.id);
    expect(w.avery.skipDueDate(s.id, "2026-04-10").skips).toEqual(["2026-04-10"]);
  });
});

describe("un-ending never back-dates", () => {
  const finished = () => {
    const x = setup({ kind: "total", totalCents: 1000 });
    const posted = x.run("2026-04-12").posted; // 300, 300, 300, 100
    expect(x.w.avery.getSchedule(x.s.id).ended).toBe(true);
    return { ...x, apr: posted[3]!.entryId };
  };

  it("editing the last posting down in December leaves the next posting in January, not May", () => {
    const { w, s, run, apr, actions } = finished();
    w.setToday("2026-12-15");
    w.avery.editEntry(apr, { amountCents: 50 });
    const v = w.avery.getSchedule(s.id);
    expect(v).toMatchObject({ ended: false, postFrom: "2027-01-10", next: { dueDate: "2027-01-10", amountCents: 50 } });
    expect(actions()).toEqual(["create", "edit"]);
    expect(run("2026-12-15").posted).toEqual([]);
    expect(run("2027-01-10").posted.map((p) => p.dueDate)).toEqual(["2027-01-10"]);
  });

  it("deleting a posting does the same, and unlinking too", () => {
    const a = finished();
    a.w.setToday("2026-12-15");
    a.w.avery.deleteEntry(a.apr);
    expect(a.w.avery.getSchedule(a.s.id)).toMatchObject({ ended: false, postFrom: "2027-01-10" });
    const b = finished();
    b.w.setToday("2026-12-15");
    b.w.avery.unlinkSchedule(b.apr);
    expect(b.w.avery.getSchedule(b.s.id)).toMatchObject({ ended: false, postFrom: "2027-01-10" });
  });

  it("an Entry write that does not un-end the Schedule leaves post_from and History alone", () => {
    const { w, s, apr, actions } = finished();
    w.avery.editEntry(apr, { description: "April" });
    w.avery.editEntry(apr, { amountCents: 100 });
    expect(w.avery.getSchedule(s.id).postFrom).toBe("2026-01-10");
    expect(actions()).toEqual(["create"]);
  });
});
