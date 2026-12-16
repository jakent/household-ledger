import { describe, expect, it } from "vitest";
import { postDue } from "../src/db/household";
import { half, makeWorld } from "./fixtures";

// Rent: 300 on the 10th from 2026-01-10. `run` is the clock at a given day.
function setup(end?: Parameters<ReturnType<typeof makeWorld>["avery"]["createSchedule"]>[0]["end"]) {
  const w = makeWorld();
  w.setToday("2026-01-01");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 10, firstDueDate: "2026-01-10", end });
  const run = (date: string) => postDue(w.db, { now: () => `${date}T12:00:00Z` });
  const actions = (id = s.id) => w.avery.getHistory({ kind: "schedule", id }).map((h) => h.action);
  const agent = w.as("Casey", "mcp", "Claude");
  const expense = (who: typeof agent, dueDate: string | undefined, scheduleId = s.id) =>
    who.createExpense({ date: "2026-01-02", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId, dueDate });
  return { w, s, run, actions, agent, expense };
}

describe("only a confirmed Expense the Schedule created adds a skip", () => {
  it("an agent Draft re-linked from January 10 to February 10 leaves January postable", () => {
    const { w, s, run, agent, expense } = setup();
    const d = expense(agent, "2026-01-10");
    agent.linkSchedule(d.id, s.id, "2026-02-10");
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(run("2026-02-12").posted.map((p) => p.dueDate)).toEqual(["2026-01-10"]);
  });

  it("a manual Expense moved from February 10 to January 10 leaves February postable", () => {
    const { w, s, run, expense } = setup();
    const m = expense(w.avery, "2026-02-10");
    w.avery.linkSchedule(m.id, s.id, "2026-01-10");
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(run("2026-02-12").posted.map((p) => p.dueDate)).toEqual(["2026-02-10"]);
  });

  it("unlinking then discarding a Draft skips nothing and writes no Schedule History from the agent", () => {
    const { w, s, actions, agent, expense } = setup();
    const d = expense(agent, "2026-01-10");
    agent.unlinkSchedule(d.id);
    w.avery.discardEntry(d.id);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(actions()).toEqual(["create"]);
  });

  it("deleting or unlinking a manual confirmed Expense holding a Due date skips nothing", () => {
    const { w, s, actions, expense } = setup();
    const a = expense(w.avery, "2026-01-10");
    const b = expense(w.avery, "2026-02-10");
    w.avery.unlinkSchedule(a.id);
    w.avery.deleteEntry(b.id);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(actions()).toEqual(["create"]);
  });

  it("re-linking a posting to the same Schedule on another Due date never skips", () => {
    const { w, s, run, actions } = setup();
    const [jan] = run("2026-01-12").posted;
    w.avery.linkSchedule(jan!.entryId, s.id, "2026-03-10");
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(actions()).toEqual(["create"]);
  });

  it("re-linking a posting to a different Schedule skips its Due date on the first", () => {
    const { w, s, run } = setup();
    const other = w.avery.createSchedule({ description: "Water", amountCents: 50, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 5, firstDueDate: "2026-03-05" });
    const [jan] = run("2026-01-12").posted;
    w.avery.linkSchedule(jan!.entryId, other.id, "2026-03-05");
    expect(w.avery.getSchedule(s.id).skips).toEqual(["2026-01-10"]);
  });
});

describe("a day change never posts a month twice", () => {
  it("February 10 posted, then on February 11 the day changes 10 to 20: next posting is March 20", () => {
    const { w, s, run } = setup();
    run("2026-02-10");
    w.setToday("2026-02-11");
    const v = w.avery.editSchedule(s.id, { dayOfMonth: 20 });
    expect(v).toMatchObject({ postFrom: "2026-03-20", next: { dueDate: "2026-03-20" } });
    expect(run("2026-02-25").posted).toEqual([]);
    expect(run("2026-03-20").posted.map((p) => p.dueDate)).toEqual(["2026-03-20"]);
  });
});

describe("editing the end condition", () => {
  it("count 3 to 5 and total 1000 to 1200 persist and write History", () => {
    const a = setup({ kind: "count", count: 3 });
    expect(a.w.avery.editSchedule(a.s.id, { end: { kind: "count", count: 5 } }).end).toEqual({ kind: "count", count: 5 });
    expect(a.w.avery.getSchedule(a.s.id).end).toEqual({ kind: "count", count: 5 });
    expect(a.actions()).toEqual(["create", "edit"]);
    const b = setup({ kind: "total", totalCents: 1000 });
    expect(b.w.avery.editSchedule(b.s.id, { end: { kind: "total", totalCents: 1200 } }).end).toEqual({ kind: "total", totalCents: 1200 });
    expect(b.actions()).toEqual(["create", "edit"]);
  });
});

describe("the Schedule preview", () => {
  it("counts a pending Draft against the remaining postings of a count end", () => {
    const { w, s, agent, expense } = setup({ kind: "count", count: 3 });
    expect(w.avery.getSchedule(s.id).remaining).toEqual({ kind: "count", postings: 3 });
    expense(agent, "2026-01-10");
    expect(w.avery.getSchedule(s.id).remaining).toEqual({ kind: "count", postings: 2 });
  });

  it("the amount left never goes below zero when more than the total was paid", () => {
    const { w, s, run } = setup({ kind: "total", totalCents: 1000 });
    const posted = run("2026-04-12").posted;
    w.avery.editEntry(posted[0]!.entryId, { amountCents: 900 });
    expect(w.avery.getSchedule(s.id)).toMatchObject({ paidSoFarCents: 1600, remaining: { kind: "total", amountCents: 0 } });
  });

  it("has no blocked reason when there is no next posting", () => {
    const { w, s, run } = setup({ kind: "count", count: 1 });
    run("2026-01-12");
    expect(w.avery.getSchedule(s.id)).toMatchObject({ ended: true, next: null, blockedReason: null });
  });
});

describe("post_from on a payer change", () => {
  it("moves once a Due date is held", () => {
    const { w, s, run } = setup();
    run("2026-01-12");
    const v = w.avery.editSchedule(s.id, { payerPartyId: w.hilltop, shares: { [w.riverside]: half } });
    expect(v.postFrom).toBe("2026-02-10");
  });
});

describe("un-ending", () => {
  // A count of 1, posted in January; today is January 12.
  const ended = () => {
    const x = setup({ kind: "count", count: 1 });
    x.w.setToday("2026-01-12");
    const [jan] = x.run("2026-01-12").posted;
    expect(x.w.avery.getSchedule(x.s.id).ended).toBe(true);
    return { ...x, jan: jan!.entryId };
  };

  it("a write to an Entry of a Schedule that was not Ended leaves post_from and History alone", () => {
    const { w, s, actions, expense } = setup({ kind: "count", count: 3 });
    w.setToday("2026-06-01");
    const e = expense(w.avery, undefined);
    w.avery.editEntry(e.id, { amountCents: 100 });
    expect(w.avery.getSchedule(s.id).postFrom).toBe("2026-01-10");
    expect(actions()).toEqual(["create"]);
  });

  it("a write after which the Schedule is still Ended leaves post_from and History alone", () => {
    const { w, s, actions, jan } = ended();
    w.setToday("2026-06-01");
    w.avery.editEntry(jan, { amountCents: 100 });
    expect(w.avery.getSchedule(s.id).postFrom).toBe("2026-01-10");
    expect(actions()).toEqual(["create"]);
  });

  it("re-linking a posting from an Ended Schedule A to B un-ends A", () => {
    const { w, s, jan, actions } = ended();
    const b = w.avery.createSchedule({ description: "Water", amountCents: 50, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 5, firstDueDate: "2026-03-05" });
    w.avery.linkSchedule(jan, b.id, "2026-03-05");
    expect(w.avery.getSchedule(s.id)).toMatchObject({ ended: false, postFrom: "2026-02-10" });
    expect(actions()).toEqual(["create", "skip", "edit"]);
  });

  it("an un-end that would not move post_from writes no History", () => {
    const { w, s, jan, actions } = ended();
    w.avery.editSchedule(s.id, { end: { kind: "count", count: 2 } }); // not Ended any more: post_from 2026-02-10
    w.avery.editSchedule(s.id, { end: { kind: "count", count: 1 } }); // Ended again
    w.avery.deleteEntry(jan);
    expect(w.avery.getSchedule(s.id)).toMatchObject({ ended: false, postFrom: "2026-02-10" });
    expect(actions()).toEqual(["create", "edit", "edit", "skip"]);
  });
});

describe("taking a skip back", () => {
  it("restoring a posting whose Due date is no longer skipped writes no Schedule History", () => {
    const { w, s, run, actions } = setup();
    const [jan] = run("2026-01-10").posted;
    w.avery.deleteEntry(jan!.entryId);
    w.avery.unskipDueDate(s.id, "2026-01-10");
    w.avery.restoreEntry(jan!.entryId);
    expect(actions()).toEqual(["create", "skip", "edit"]);
  });

  it("restoring a posting of a deleted Schedule writes no Schedule History", () => {
    const { w, s, run, actions } = setup();
    const [jan] = run("2026-01-12").posted;
    w.avery.deleteEntry(jan!.entryId);
    w.avery.deleteSchedule(s.id);
    w.avery.restoreEntry(jan!.entryId);
    expect(actions()).toEqual(["create", "skip", "delete"]);
  });

  it("re-linking a posting to the same Schedule and Due date changes nothing on the Schedule", () => {
    const { w, s, run, actions } = setup();
    const [jan] = run("2026-01-12").posted;
    w.avery.linkSchedule(jan!.entryId, s.id, "2026-01-10");
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
    expect(actions()).toEqual(["create"]);
  });
});
