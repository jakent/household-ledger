import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ulid } from "ulid";
import { afterEach, describe, expect, it } from "vitest";
import { createHousehold } from "../src/db/bootstrap";
import { openDb } from "../src/db/client";
import { householdDb, postDue } from "../src/db/household";
import { half, makeOtherHousehold, makeWorld } from "./fixtures";

// Rent: 300 (cents) on the 10th from 2026-01-10, Riverside pays, Hilltop owes half.
function setup(end?: Parameters<ReturnType<typeof makeWorld>["avery"]["createSchedule"]>[0]["end"]) {
  const w = makeWorld();
  w.setToday("2026-01-01");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({
    description: "Rent", amountCents: 300, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 10, firstDueDate: "2026-01-10", end,
  });
  const run = (date: string, hour = "12:00:00") => postDue(w.db, { now: () => `${date}T${hour}Z` });
  const dates = () => w.avery.getSchedule(s.id).expenses.map((e) => e.date);
  return { w, rent, s, run, dates };
}

describe("postDue", () => {
  it("posts nothing before the first Due date", () => {
    const { s, run, w } = setup();
    expect(run("2026-01-09").posted).toEqual([]);
    expect(w.avery.getSchedule(s.id).expenses).toEqual([]);
  });

  it("posts a confirmed Expense per Due date: Schedule values, channel schedule, no Person", () => {
    const { w, s, run } = setup();
    const { posted } = run("2026-01-10");
    expect(posted).toHaveLength(1);
    const e = w.avery.getEntry(posted[0]!.entryId);
    expect(e).toMatchObject({
      kind: "expense", status: "confirmed", date: "2026-01-10", dueDate: "2026-01-10", scheduleId: s.id, amountCents: 300,
      description: "Rent", categoryId: s.categoryId, payerPartyId: w.riverside, paidByPersonId: null,
      createdChannel: "schedule", createdByPersonId: null, confirmedByPersonId: null, sourceAgent: null, sourceChat: null,
    });
    expect(e.confirmedAt).not.toBeNull();
    expect(e.shares.map((x) => [x.partyId, x.owedCents])).toEqual([[w.riverside, 150], [w.hilltop, 150]].sort());
    expect(e.history).toMatchObject([{ action: "create", channel: "schedule", actorPersonId: null }]);
  });

  it("counts toward the Balance", () => {
    const { w, run } = setup();
    run("2026-01-10");
    expect(w.avery.getBalance().pairs).toEqual([{ debtorPartyId: w.hilltop, creditorPartyId: w.riverside, cents: 150 }]);
  });

  it("catches up several missed months, oldest first", () => {
    const { w, s, run } = setup();
    const { posted } = run("2026-04-12");
    expect(posted.map((p) => p.dueDate)).toEqual(["2026-01-10", "2026-02-10", "2026-03-10", "2026-04-10"]);
    const ids = w.avery.getSchedule(s.id).expenses.map((e) => e.id);
    expect(posted.map((p) => p.entryId).sort()).toEqual([...ids].sort());
    expect([...posted.map((p) => p.entryId)]).toEqual([...posted.map((p) => p.entryId)].sort());
  });

  it("is idempotent: a rerun posts nothing more", () => {
    const { run, dates } = setup();
    run("2026-03-10");
    expect(run("2026-03-10").posted).toEqual([]);
    expect(run("2026-03-11").posted).toEqual([]);
    expect(dates()).toEqual(["2026-01-10", "2026-02-10", "2026-03-10"]);
  });

  it("reads today in the Household's time zone", () => {
    const { run, dates } = setup();
    // 03:00 UTC on the 10th is still the 9th in New York (UTC-5).
    expect(run("2026-01-10", "03:00:00").posted).toEqual([]);
    expect(run("2026-01-10", "05:00:00").posted).toHaveLength(1);
    expect(dates()).toEqual(["2026-01-10"]);
  });

  it("does not post paused, skipped, deleted or pre-post_from Due dates", () => {
    const { w, s, run, dates } = setup();
    w.setToday("2026-01-01");
    w.avery.skipDueDate(s.id, "2026-02-10");
    run("2026-03-12");
    expect(dates()).toEqual(["2026-01-10", "2026-03-10"]);

    w.avery.pauseSchedule(s.id);
    expect(run("2026-04-12").posted).toEqual([]);
    w.setToday("2026-05-12");
    w.avery.resumeSchedule(s.id);
    expect(run("2026-05-12").posted).toEqual([]); // April was paused: never caught up
    expect(run("2026-06-10").posted.map((p) => p.dueDate)).toEqual(["2026-06-10"]);

    w.avery.deleteSchedule(s.id);
    expect(run("2026-07-12").posted).toEqual([]);
  });

  it("leaves a Due date held by a Draft, and posts it once the Draft is discarded", () => {
    const { w, s, run, dates } = setup();
    const draft = w.as("Casey", "mcp", "Claude").createExpense({
      date: "2026-02-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-02-10",
    });
    run("2026-02-12");
    expect(dates()).toEqual(["2026-01-10", "2026-02-10"]); // the second is the Draft
    expect(w.avery.getEntry(draft.id).status).toBe("draft");
    w.avery.discardEntry(draft.id);
    run("2026-02-13");
    expect(w.avery.getSchedule(s.id).expenses.map((e) => e.status)).toEqual(["confirmed", "confirmed"]);
  });

  it("does not double up on a Due date already posted by hand", () => {
    const { w, s, run, dates } = setup();
    w.avery.createExpense({ date: "2026-01-10", amountCents: 280, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-01-10" });
    expect(run("2026-01-11").posted).toEqual([]);
    expect(dates()).toEqual(["2026-01-10"]);
  });

  it("posts the remainder last for a total: 300, 300, 300, 100", () => {
    const { w, s, run } = setup({ kind: "total", totalCents: 1000 });
    run("2026-12-31");
    const v = w.avery.getSchedule(s.id);
    expect(v.expenses.map((e) => e.amountCents)).toEqual([300, 300, 300, 100]);
    expect(v).toMatchObject({ paidSoFarCents: 1000, ended: true, next: null });
    expect(run("2027-03-31").posted).toEqual([]);
  });

  it("stops at a count", () => {
    const { s, run, w } = setup({ kind: "count", count: 2 });
    run("2026-12-31");
    expect(w.avery.getSchedule(s.id)).toMatchObject({ ended: true, expenses: [{ date: "2026-01-10" }, { date: "2026-02-10" }] });
  });

  it("posts up to the end date and no further", () => {
    const { run, dates } = setup({ kind: "date", date: "2026-02-10" });
    run("2026-12-31");
    expect(dates()).toEqual(["2026-01-10", "2026-02-10"]);
  });

  it("a Draft holding a Due date counts as pending toward a total: 300, 300, 100 after it", () => {
    const { w, s, run } = setup({ kind: "total", totalCents: 1000 });
    const draft = w.as("Casey", "mcp", "Claude").createExpense({
      date: "2026-01-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-01-10",
    });
    run("2026-12-31");
    expect(w.avery.getSchedule(s.id).expenses.map((e) => e.amountCents)).toEqual([300, 300, 300, 100]);
    expect(w.avery.getSchedule(s.id).expenses.map((e) => e.status)).toEqual(["draft", "confirmed", "confirmed", "confirmed"]);
    w.avery.confirmEntry(draft.id);
    expect(w.avery.getSchedule(s.id)).toMatchObject({ paidSoFarCents: 1000, ended: true });
  });

  it("a Draft holding a Due date counts as pending toward a count", () => {
    const { w, s, run } = setup({ kind: "count", count: 3 });
    w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-01-10", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, scheduleId: s.id, dueDate: "2026-01-10" });
    run("2026-12-31");
    expect(w.avery.getSchedule(s.id).expenses).toHaveLength(3);
  });

  it("a deleted posted Expense stays removed: the next run does not post it again", () => {
    const { w, s, run, dates } = setup();
    const { posted } = run("2026-01-10");
    w.avery.deleteEntry(posted[0]!.entryId);
    expect(run("2026-01-11").posted).toEqual([]);
    expect(dates()).toEqual([]);
    w.avery.restoreEntry(posted[0]!.entryId);
    expect(dates()).toEqual(["2026-01-10"]);
    expect(w.avery.getSchedule(s.id).skips).toEqual([]);
  });

  it("serves every Household, and one Schedule's failure does not stop the others", () => {
    const { w, s, run } = setup();
    const other = makeOtherHousehold(w.db);
    other.hdb.createSchedule({ description: "Water", amountCents: 500, payerPartyId: other.elm, categoryId: other.category.id, dayOfMonth: 1, firstDueDate: "2026-01-01" });
    // Fixed shares that cannot cover the shortened last posting (total 350 leaves 50 for an exact 100 share).
    const broken = w.avery.createSchedule({
      description: "Broken", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 10, firstDueDate: "2026-01-10",
      shares: { [w.hilltop]: { rule: "amount", amountCents: 100 } }, end: { kind: "total", totalCents: 350 },
    });
    const result = run("2026-02-20");
    expect(other.hdb.listSchedules()[0]!.expenses).toHaveLength(2);
    expect(w.avery.getSchedule(s.id).expenses).toHaveLength(2);
    expect(result.failures).toEqual([expect.objectContaining({ scheduleId: broken.id, dueDate: "2026-02-10", code: "invalid_shares" })]);
    expect(w.avery.getSchedule(broken.id).expenses).toHaveLength(1);
  });

  it("two connections to one database never produce a duplicate", () => {
    const dir = mkdtempSync(join(tmpdir(), "hl-clock-"));
    try {
      const path = join(dir, "a.db");
      const a = openDb(path);
      const b = openDb(path);
      
      const h = createHousehold(a, { name: "File", timeZone: "America/New_York", parties: [{ name: "P", people: ["Pat"] }, { name: "Q", people: ["Quinn"] }] });
      const hdb = householdDb(a, h.householdId, { channel: "ui", personId: h.people[0]!.id }, { now: () => "2026-01-01T12:00:00Z" });
      const cat = hdb.createCategory({ name: "Rent", shares: { [h.parties[0]!.id]: half, [h.parties[1]!.id]: half } });
      const s = hdb.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: h.parties[0]!.id, categoryId: cat.id, dayOfMonth: 10, firstDueDate: "2026-01-10" });
      const now = () => "2026-06-12T12:00:00Z";
      const first = postDue(a, { now });
      const second = postDue(b, { now });
      expect(first.posted).toHaveLength(6);
      expect(second.posted).toEqual([]);
      expect(hdb.getSchedule(s.id).expenses).toHaveLength(6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports an unexpected error per Schedule as `internal` and goes on with the rest", () => {
    const { w, s, run } = setup();
    const second = w.avery.createSchedule({ description: "Water", amountCents: 200, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 10, firstDueDate: "2026-01-10" });
    let calls = 0;
    const result = postDue(w.db, { now: () => "2026-01-12T12:00:00Z", newId: () => { if (calls++ === 0) throw new Error("boom"); return ulid(); } });
    expect(result.failures).toEqual([expect.objectContaining({ scheduleId: s.id, code: "internal" })]);
    expect(result.posted.map((p) => p.scheduleId)).toEqual([second.id]);
    expect(run("2026-01-13").posted.map((p) => p.scheduleId)).toEqual([s.id]);
  });

  it("stops a Schedule whose next posting does not advance, and reports it instead of looping", () => {
    const { w, s } = setup();
    const stuck = () => [{ dueDate: "2026-01-10", amountCents: 300 }];
    const result = postDue(w.db, { now: () => "2026-06-01T12:00:00Z", plan: stuck });
    expect(result.posted).toHaveLength(1);
    expect(result.failures).toEqual([expect.objectContaining({ scheduleId: s.id, code: "internal" })]);
  });

  it("shows why a Schedule is blocked: its Shares no longer fit the shortened last amount", () => {
    const { w, s, run } = setup();
    const broken = w.avery.createSchedule({
      description: "Broken", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 10, firstDueDate: "2026-01-10",
      shares: { [w.hilltop]: { rule: "amount", amountCents: 100 } }, end: { kind: "total", totalCents: 350 },
    });
    expect(w.avery.getSchedule(broken.id).blockedReason).toBeNull();
    run("2026-02-20");
    expect(w.avery.getSchedule(broken.id)).toMatchObject({ blockedReason: "invalid_shares", next: { dueDate: "2026-02-10", amountCents: 50 } });
    expect(w.avery.getSchedule(s.id).blockedReason).toBeNull();
  });
});
