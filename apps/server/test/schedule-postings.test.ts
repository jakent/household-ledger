import { describe, expect, it } from "vitest";
import { postDue } from "../src/db/household";
import * as t from "../src/db/schema";
import { refusal } from "./helpers";
import { half, makeWorld } from "./fixtures";

// Rent: 300 on the 10th from 2026-01-10. `run` is the clock at a given day.
function setup() {
  const w = makeWorld();
  w.setToday("2026-01-01");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 10, firstDueDate: "2026-01-10" });
  const run = (date: string) => postDue(w.db, { now: () => `${date}T12:00:00Z` });
  const dates = (id = s.id) => w.avery.getSchedule(id).expenses.map((e) => e.date);
  const rows = (id = s.id) => w.db.select().from(t.schedulePosting).all().filter((r) => r.scheduleId === id);
  const manual = (dueDate: string | undefined, scheduleId = s.id) =>
    w.avery.createExpense({ date: "2026-01-02", amountCents: 280, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId, dueDate });
  return { w, s, run, dates, rows, manual };
}

describe("the clock records each month it posts", () => {
  it("writes one schedule_posting row with the Expense, once, however many times the clock runs", () => {
    const { w, s, run, rows } = setup();
    const [posted] = run("2026-01-10").posted;
    run("2026-01-10");
    run("2026-01-11");
    expect(rows()).toEqual([{ scheduleId: s.id, month: "2026-01", dueDate: "2026-01-10", entryId: posted!.entryId, postedAt: "2026-01-10T12:00:00Z" }]);
    expect(w.avery.getSchedule(s.id).expenses).toHaveLength(1);
  });

  it("a deleted posted Expense is never posted again; restoring it works", () => {
    const { w, s, run, dates } = setup();
    const [jan] = run("2026-01-10").posted;
    w.avery.deleteEntry(jan!.entryId);
    expect(run("2026-01-12").posted).toEqual([]);
    expect(dates()).toEqual([]);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    w.avery.restoreEntry(jan!.entryId);
    expect(dates()).toEqual(["2026-01-10"]);
    expect(run("2026-01-13").posted).toEqual([]);
  });

  it("a day change after deleting the posting does not post that month: Feb 10 posted, deleted Feb 11, day 10 to 20", () => {
    const { w, s, run, dates } = setup();
    const [, feb] = run("2026-02-10").posted;
    w.setToday("2026-02-11");
    w.avery.deleteEntry(feb!.entryId);
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    expect(run("2026-02-25").posted).toEqual([]);
    expect(run("2026-03-20").posted.map((p) => p.dueDate)).toEqual(["2026-03-20"]);
    expect(dates()).toEqual(["2026-01-10", "2026-03-20"]);
  });

  it("a posting row survives its Expense being re-linked elsewhere", () => {
    const { w, s, run, dates, rows } = setup();
    const water = w.avery.createSchedule({ description: "Water", amountCents: 50, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 5, firstDueDate: "2026-03-05" });
    const [jan] = run("2026-01-12").posted;
    w.avery.linkSchedule(jan!.entryId, water.id, "2026-03-05");
    expect(rows()).toHaveLength(1);
    expect(run("2026-01-20").posted).toEqual([]);
    expect(dates()).toEqual([]);
  });
});

describe("a month held by a live linked Entry is not posted", () => {
  it("the reviewer's re-link scenario: no skips on Water, Water posts March, Rent does not re-post January", () => {
    const { w, s, run } = setup();
    const water = w.avery.createSchedule({ description: "Water", amountCents: 50, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 5, firstDueDate: "2026-03-05" });
    const [jan] = run("2026-01-12").posted;
    w.avery.linkSchedule(jan!.entryId, water.id, "2026-03-05");
    w.avery.linkSchedule(jan!.entryId, s.id, "2026-01-10");
    expect(w.avery.getSchedule(water.id).skips).toEqual([]);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    const posted = run("2026-03-06").posted;
    expect(posted.filter((p) => p.scheduleId === water.id).map((p) => p.dueDate)).toEqual(["2026-03-05"]);
    expect(posted.filter((p) => p.scheduleId === s.id).map((p) => p.dueDate)).toEqual(["2026-02-10"]);
    expect(run("2026-03-10").posted.filter((p) => p.scheduleId === s.id).map((p) => p.dueDate)).toEqual(["2026-03-10"]);
  });

  it("a manual Expense for another day of the month holds the month, even after the day changes", () => {
    const { w, s, run, manual } = setup();
    manual("2026-01-10");
    w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    expect(run("2026-01-25").posted).toEqual([]);
  });

  it("deleting a manual linked Expense frees its month for the clock", () => {
    const { w, run, dates, manual } = setup();
    const m = manual("2026-01-10");
    expect(run("2026-01-12").posted).toEqual([]);
    w.avery.deleteEntry(m.id);
    expect(run("2026-01-13").posted.map((p) => p.dueDate)).toEqual(["2026-01-10"]);
    expect(dates()).toEqual(["2026-01-10"]);
  });

  it("unlinking a manual Expense frees its month; re-linking and restoring only re-check schedule_due_taken", () => {
    const { w, run, dates, manual } = setup();
    const m = manual("2026-01-10");
    w.avery.unlinkSchedule(m.id);
    expect(run("2026-01-12").posted).toHaveLength(1);
    expect(dates()).toEqual(["2026-01-10"]);
    expect(refusal(() => w.avery.linkSchedule(m.id, w.avery.listSchedules()[0]!.id, "2026-01-10")).code).toBe("schedule_due_taken");
  });

  it("scenario 3: Jan 10 posted; Feb 5 a manual Expense linked to Mar 10; the amount edited: Feb 10 posts, March is held, Apr 10 posts", () => {
    const { w, s, run, manual } = setup();
    run("2026-01-12");
    w.setToday("2026-02-05");
    manual("2026-03-10");
    w.avery.editSchedule(s.id, { amountCents: 400 });
    expect(run("2026-04-10").posted.map((p) => [p.dueDate, w.avery.getEntry(p.entryId).amountCents])).toEqual([["2026-02-10", 400], ["2026-04-10", 400]]);
  });
});

describe("skips are only set by a Person", () => {
  it("skipping a month already posted is refused, even after the posting was deleted", () => {
    const { w, s, run } = setup();
    const [jan] = run("2026-01-10").posted;
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-01-10")).code).toBe("schedule_due_taken");
    w.avery.deleteEntry(jan!.entryId);
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-01-10")).code).toBe("schedule_due_taken");
  });

  it("skipping a month held by a live linked Entry is refused, whatever its day", () => {
    const { w, s, manual } = setup();
    w.setToday("2026-01-01");
    manual("2026-02-10");
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-02-10")).code).toBe("schedule_due_taken");
  });

  it("deleting, unlinking or re-linking a posting adds no skip", () => {
    const { w, s, run } = setup();
    const [jan, feb] = run("2026-02-12").posted;
    w.avery.deleteEntry(jan!.entryId);
    w.avery.unlinkSchedule(feb!.entryId);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(run("2026-02-13").posted).toEqual([]); // both months are recorded
  });
});
