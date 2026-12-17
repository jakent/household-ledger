import { describe, expect, it } from "vitest";
import { half, makeOtherHousehold, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

function setup() {
  const w = makeWorld();
  w.setToday("2026-03-15");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const base = {
    description: "Rent", amountCents: 120000, payerPartyId: w.riverside, categoryId: rent.id,
    dayOfMonth: 1, firstDueDate: "2026-02-01",
  };
  return { w, rent, base };
}

describe("creating a Schedule", () => {
  it("stores the Schedule with its Shares and shows its derived values", () => {
    const { w, rent, base } = setup();
    const s = w.avery.createSchedule({ ...base, shares: { [w.hilltop]: { rule: "amount", amountCents: 50000 } } });
    expect(s).toMatchObject({
      description: "Rent", amountCents: 120000, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 1,
      firstDueDate: "2026-02-01", postFrom: "2026-02-01", end: { kind: "none" }, pausedAt: null, skips: [],
      shares: { [w.hilltop]: { rule: "amount", amountCents: 50000 } },
      paidSoFarCents: 0, ended: false, next: { dueDate: "2026-02-01", amountCents: 120000 }, expenses: [],
    });
    expect(w.avery.getSchedule(s.id)).toEqual({ ...s, history: w.avery.getHistory({ kind: "schedule", id: s.id }) });
    expect(w.avery.listSchedules().map((x) => x.id)).toEqual([s.id]);
  });

  it("takes the Category's default Shares when none are given", () => {
    const { w, base } = setup();
    expect(w.avery.createSchedule(base).shares).toEqual({ [w.hilltop]: half });
  });

  it("records a create in History, with the Person and channel", () => {
    const { w, base } = setup();
    const s = w.avery.createSchedule(base);
    const [h] = w.avery.getHistory({ kind: "schedule", id: s.id });
    expect(h).toMatchObject({ action: "create", subjectKind: "schedule", actorPersonId: w.person("Avery"), channel: "ui", before: null });
    expect(h!.after).toMatchObject({ amountCents: 120000, shares: { [w.hilltop]: half } });
  });

  it("refuses bad input", () => {
    const { w, rent, base } = setup();
    const code = (patch: object) => refusal(() => w.avery.createSchedule({ ...base, ...patch })).code;
    expect(code({ amountCents: 0 })).toBe("invalid_input");
    expect(code({ description: "  " })).toBe("invalid_input");
    expect(code({ dayOfMonth: 29, firstDueDate: "2026-02-29" })).toBe("invalid_input");
    expect(code({ dayOfMonth: 0 })).toBe("invalid_input");
    expect(code({ firstDueDate: "2026-02-02" })).toBe("invalid_due_date");
    expect(code({ firstDueDate: "soon" })).toBe("invalid_input");
    expect(code({ payerPartyId: "nope" })).toBe("not_found");
    expect(code({ categoryId: "nope" })).toBe("not_found");
    expect(code({ shares: { [w.hilltop]: { rule: "fraction", numerator: 3, denominator: 2 } } })).toBe("invalid_shares");
    expect(code({ end: { kind: "count", count: 0 } })).toBe("invalid_input");
    expect(code({ end: { kind: "total", totalCents: 0 } })).toBe("invalid_input");
    expect(code({ end: { kind: "date", date: "2026-13-01" } })).toBe("invalid_input");
    w.avery.archiveCategory(rent.id);
    expect(code({})).toBe("category_archived");
  });

  it("is the UI's alone: an agent may read Schedules but not write them", () => {
    const { w, base } = setup();
    const s = w.avery.createSchedule(base);
    const agent = w.as("Casey", "mcp", "Claude");
    expect(refusal(() => agent.createSchedule(base)).code).toBe("not_permitted");
    expect(refusal(() => agent.pauseSchedule(s.id)).code).toBe("not_permitted");
    expect(refusal(() => agent.editSchedule(s.id, { amountCents: 5 })).code).toBe("not_permitted");
    expect(refusal(() => agent.deleteSchedule(s.id)).code).toBe("not_permitted");
    expect(refusal(() => w.as(null, "schedule").createSchedule(base)).code).toBe("not_permitted");
    expect(agent.getSchedule(s.id).id).toBe(s.id);
    expect(agent.listSchedules()).toHaveLength(1);
  });

  it("is invisible to another Household", () => {
    const { w, base } = setup();
    const s = w.avery.createSchedule(base);
    const other = makeOtherHousehold(w.db);
    expect(other.hdb.listSchedules()).toEqual([]);
    expect(refusal(() => other.hdb.getSchedule(s.id)).code).toBe("not_found");
    expect(refusal(() => other.hdb.pauseSchedule(s.id)).code).toBe("not_found");
  });
});

describe("derived values", () => {
  it("lists linked Expenses and sums the confirmed ones as paid so far", () => {
    const { w, rent, base } = setup();
    const s = w.avery.createSchedule({ ...base, end: { kind: "total", totalCents: 300000 } });
    const e = (dueDate: string, amountCents: number) =>
      w.avery.createExpense({ date: dueDate, amountCents, payerPartyId: w.riverside, categoryId: rent.id, scheduleId: s.id, dueDate });
    e("2026-02-01", 120000);
    const marked = e("2026-03-01", 100000);
    const draft = w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-04-01", amountCents: 999, payerPartyId: w.riverside, categoryId: rent.id, scheduleId: s.id, dueDate: "2026-04-01" });
    let v = w.avery.getSchedule(s.id);
    expect(v.paidSoFarCents).toBe(220000);
    expect(v.expenses.map((x) => x.id)).toContain(draft.id);
    // the Draft's 999 is pending, so the clock would post only what is left after it
    expect(v.next).toEqual({ dueDate: "2026-05-01", amountCents: 79001 });
    expect(v.remaining).toEqual({ kind: "total", amountCents: 80000, postings: 1 });
    expect(v.projectedLastDate).toBe("2026-05-01");
    // Expenses count as they now stand: an edit changes it, a delete takes it away.
    w.avery.editEntry(marked.id, { amountCents: 180000 });
    expect(w.avery.getSchedule(s.id)).toMatchObject({ paidSoFarCents: 300000, ended: true, next: null });
    w.avery.deleteEntry(marked.id);
    v = w.avery.getSchedule(s.id);
    expect(v).toMatchObject({ paidSoFarCents: 120000, ended: false });
    expect(v.expenses.map((x) => x.id)).not.toContain(marked.id);
  });

  it("works out Ended and the next Due date in the Household's time zone", () => {
    const { w, rent, base } = setup();
    const s = w.avery.createSchedule({ ...base, end: { kind: "date", date: "2026-03-15" } });
    for (const d of ["2026-02-01", "2026-03-01"]) w.avery.createExpense({ date: d, amountCents: 120000, payerPartyId: w.riverside, categoryId: rent.id, scheduleId: s.id, dueDate: d });
    expect(w.avery.getSchedule(s.id).ended).toBe(false);
    w.setToday("2026-03-16");
    expect(w.avery.getSchedule(s.id).ended).toBe(true);
  });
});
