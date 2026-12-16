import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

// Today is 2026-03-15; Rent is monthly on the 1st from 2026-02-01.
function setup() {
  const w = makeWorld();
  w.setToday("2026-03-15");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({
    description: "Rent", amountCents: 120000, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 1, firstDueDate: "2026-02-01",
  });
  const actions = () => w.avery.getHistory({ kind: "schedule", id: s.id }).map((h) => h.action);
  return { w, rent, s, actions };
}

describe("editing a Schedule", () => {
  it("changes amount, Shares, payer, Category and description, recording before and after", () => {
    const { w, s, actions } = setup();
    const utilities = w.avery.createCategory({ name: "Utilities", shares: { [w.riverside]: half, [w.hilltop]: half } });
    const v = w.avery.editSchedule(s.id, { description: "Rent and fees", amountCents: 130000, categoryId: utilities.id, shares: { [w.hilltop]: { rule: "amount", amountCents: 40000 } } });
    expect(v).toMatchObject({ description: "Rent and fees", amountCents: 130000, categoryId: utilities.id, shares: { [w.hilltop]: { rule: "amount", amountCents: 40000 } } });
    const h = w.avery.getHistory({ kind: "schedule", id: s.id }).at(-1)!;
    expect(h).toMatchObject({ action: "edit", before: { amountCents: 120000 }, after: { amountCents: 130000 } });
    expect(actions()).toEqual(["create", "edit"]);
  });

  it("a payer change needs Shares again; the new payer's own rule is ignored", () => {
    const { w, s } = setup();
    expect(refusal(() => w.avery.editSchedule(s.id, { payerPartyId: w.hilltop })).code).toBe("payer_change_needs_shares");
    const v = w.avery.editSchedule(s.id, { payerPartyId: w.hilltop, shares: { [w.riverside]: half, [w.hilltop]: half } });
    expect(v.payerPartyId).toBe(w.hilltop);
    expect(v.shares).toEqual({ [w.riverside]: half });
  });

  it("an edit that changes nothing writes nothing", () => {
    const { w, s, actions } = setup();
    expect(w.avery.editSchedule(s.id, { amountCents: 120000, description: "Rent" })).toEqual(s);
    expect(actions()).toEqual(["create"]);
  });

  const post = (w: ReturnType<typeof makeWorld>, s: { id: string; categoryId: string }, d = "2026-03-01") =>
    w.avery.createExpense({ date: d, amountCents: 120000, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: d });

  it("moves post_from to the first Due date after today when amount or day change", () => {
    const { w, s } = setup();
    post(w, s);
    expect(w.avery.getSchedule(s.id).postFrom).toBe("2026-02-01");
    expect(w.avery.editSchedule(s.id, { amountCents: 130000 }).postFrom).toBe("2026-04-01");
    expect(w.avery.editSchedule(s.id, { dayOfMonth: 20 }).postFrom).toBe("2026-03-20");
    w.setToday("2026-03-20");
    expect(w.avery.editSchedule(s.id, { amountCents: 140000 }).postFrom).toBe("2026-04-20");
  });

  it("moves post_from for a payer-only, Category-only or Shares-only edit", () => {
    const { w, s } = setup();
    post(w, s);
    const other = w.avery.createCategory({ name: "Other", shares: { [w.riverside]: half, [w.hilltop]: half } });
    expect(w.avery.editSchedule(s.id, { categoryId: other.id }).postFrom).toBe("2026-04-01");
    const t2 = setup();
    post(t2.w, t2.s);
    expect(t2.w.avery.editSchedule(t2.s.id, { shares: { [t2.w.hilltop]: { rule: "fraction", numerator: 1, denominator: 4 } } }).postFrom).toBe("2026-04-01");
    const t3 = setup();
    post(t3.w, t3.s);
    expect(t3.w.avery.editSchedule(t3.s.id, { payerPartyId: t3.w.hilltop, shares: { [t3.w.riverside]: half } }).postFrom).toBe("2026-04-01");
  });

  it("keeps post_from (and its catch-up) while no Entry holds a Due date", () => {
    const { w, s } = setup();
    expect(w.avery.editSchedule(s.id, { amountCents: 130000 }).postFrom).toBe("2026-02-01");
    expect(w.avery.editSchedule(s.id, { shares: { [w.hilltop]: { rule: "fraction", numerator: 1, denominator: 4 } } }).postFrom).toBe("2026-02-01");
  });

  it("leaves post_from alone for a description change", () => {
    const { w, s } = setup();
    expect(w.avery.editSchedule(s.id, { description: "Flat rent" }).postFrom).toBe("2026-02-01");
  });

  it("a day change drops skips that are no longer Due dates", () => {
    const { w, s } = setup();
    w.avery.skipDueDate(s.id, "2026-04-01");
    expect(w.avery.editSchedule(s.id, { dayOfMonth: 2 }).skips).toEqual([]);
  });

  it("refuses an archived Category it would move to, but not one it already has", () => {
    const { w, rent, s } = setup();
    const old = w.avery.createCategory({ name: "Old", shares: { [w.riverside]: half, [w.hilltop]: half } });
    w.avery.archiveCategory(old.id);
    expect(refusal(() => w.avery.editSchedule(s.id, { categoryId: old.id })).code).toBe("category_archived");
    expect(w.avery.editSchedule(s.id, { categoryId: rent.id, description: "x" }).description).toBe("x");
  });

  it("refuses Shares that cannot resolve for the new amount", () => {
    const { w, s } = setup();
    expect(refusal(() => w.avery.editSchedule(s.id, { amountCents: 100, shares: { [w.hilltop]: { rule: "amount", amountCents: 500 } } })).code).toBe("invalid_shares");
  });
});

describe("changing the end condition", () => {
  it("sets, changes and removes it, recording History", () => {
    const { w, s, actions } = setup();
    expect(w.avery.editSchedule(s.id, { end: { kind: "count", count: 12 } }).end).toEqual({ kind: "count", count: 12 });
    expect(w.avery.editSchedule(s.id, { end: { kind: "none" } }).end).toEqual({ kind: "none" });
    expect(actions()).toEqual(["create", "edit", "edit"]);
  });

  it("leaves post_from alone while the Schedule is not Ended", () => {
    const { w, s } = setup();
    expect(w.avery.editSchedule(s.id, { end: { kind: "count", count: 12 } }).postFrom).toBe("2026-02-01");
  });

  it("moves post_from past today when the Schedule was Ended, so nothing is caught up", () => {
    const { w, s } = setup();
    for (const d of ["2026-02-01", "2026-03-01"]) w.avery.createExpense({ date: d, amountCents: 120000, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: d });
    w.avery.editSchedule(s.id, { end: { kind: "date", date: "2026-03-01" } });
    expect(w.avery.getSchedule(s.id).ended).toBe(true);
    const v = w.avery.editSchedule(s.id, { end: { kind: "none" } });
    expect(v).toMatchObject({ ended: false, postFrom: "2026-04-01" });
  });
});

describe("pause and resume", () => {
  it("pauses and records it; pausing twice changes nothing", () => {
    const { w, s, actions } = setup();
    const v = w.avery.pauseSchedule(s.id);
    expect(v.pausedAt).not.toBeNull();
    expect(v.next).toBeNull();
    w.avery.pauseSchedule(s.id);
    expect(actions()).toEqual(["create", "pause"]);
  });

  it("resumes from the first Due date today or later: paused months are not caught up", () => {
    const { w, s, actions } = setup();
    w.avery.pauseSchedule(s.id);
    w.setToday("2026-06-01");
    const v = w.avery.resumeSchedule(s.id);
    expect(v).toMatchObject({ pausedAt: null, postFrom: "2026-06-01", next: { dueDate: "2026-06-01", amountCents: 120000 } });
    expect(actions()).toEqual(["create", "pause", "resume"]);
    w.avery.resumeSchedule(s.id);
    expect(actions()).toEqual(["create", "pause", "resume"]);
  });
});

describe("skipping a Due date", () => {
  it("skips a future Due date, which the next Due date then steps over", () => {
    const { w, s, actions } = setup();
    for (const d of ["2026-02-01", "2026-03-01"]) w.avery.createExpense({ date: d, amountCents: 120000, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: d });
    const v = w.avery.skipDueDate(s.id, "2026-04-01");
    expect(v.skips).toEqual(["2026-04-01"]);
    expect(v.next?.dueDate).toBe("2026-05-01");
    expect(actions()).toEqual(["create", "skip"]);
    w.avery.skipDueDate(s.id, "2026-04-01");
    expect(actions()).toEqual(["create", "skip"]);
  });

  it("refuses dates that are not Due dates or are already posted; a past Due date with no live Entry may be skipped", () => {
    const { w, s } = setup();
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-04-02")).code).toBe("invalid_due_date");
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-01-01")).code).toBe("invalid_due_date");
    expect(w.avery.skipDueDate(s.id, "2026-03-01").skips).toEqual(["2026-03-01"]);
    w.avery.createExpense({ date: "2026-02-01", amountCents: 120000, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-02-01" });
    expect(refusal(() => w.avery.skipDueDate(s.id, "2026-02-01")).code).toBe("schedule_due_taken");
  });

  it("allows skipping today's Due date", () => {
    const { w, s } = setup();
    w.setToday("2026-04-01");
    expect(w.avery.skipDueDate(s.id, "2026-04-01").skips).toEqual(["2026-04-01"]);
  });

  it("unskips a Due date from today on", () => {
    const { w, s, actions } = setup();
    w.avery.skipDueDate(s.id, "2026-04-01");
    expect(w.avery.unskipDueDate(s.id, "2026-04-01").skips).toEqual([]);
    expect(actions()).toEqual(["create", "skip", "edit"]);
    expect(refusal(() => w.avery.unskipDueDate(s.id, "2026-03-01")).code).toBe("invalid_due_date");
  });
});

describe("deleting a Schedule", () => {
  it("is soft: it leaves the list, refuses further changes, and keeps its History and its Expenses", () => {
    const { w, s, actions } = setup();
    const e = w.avery.createExpense({ date: "2026-03-01", amountCents: 120000, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-03-01" });
    expect(w.avery.deleteSchedule(s.id).deletedAt).not.toBeNull();
    expect(w.avery.listSchedules()).toEqual([]);
    expect(refusal(() => w.avery.getSchedule(s.id)).code).toBe("not_found");
    expect(refusal(() => w.avery.pauseSchedule(s.id)).code).toBe("not_found");
    expect(actions()).toEqual(["create", "delete"]);
    expect(refusal(() => w.as("Avery").getHistory({ kind: "schedule", id: "nope" })).code).toBe("not_found");
    expect(w.avery.getEntry(e.id).scheduleId).toBe(s.id);
  });

  it("frees its Category to be archived", () => {
    const { w, rent, s } = setup();
    expect(refusal(() => w.avery.archiveCategory(rent.id)).code).toBe("category_in_use");
    w.avery.deleteSchedule(s.id);
    expect(w.avery.archiveCategory(rent.id).archivedAt).not.toBeNull();
  });
});
