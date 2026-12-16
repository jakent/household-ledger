import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

/** The limits hold in the service, so every adapter (HTTP, MCP) gets them. */
function setup() {
  const w = makeWorld();
  const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const base = { date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id };
  return { w, cat, base };
}
const MAX = 100_000_000_000;

describe("amounts", () => {
  it("an Expense, a Settlement and an edit take 1 to 100,000,000,000 cents", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense({ ...base, amountCents: MAX });
    expect(e.amountCents).toBe(MAX);
    expect(refusal(() => w.avery.createExpense({ ...base, amountCents: MAX + 1 })).code).toBe("invalid_input");
    expect(refusal(() => w.avery.createSettlement({ date: "2026-01-04", amountCents: MAX + 1, payerPartyId: w.hilltop, payeePartyId: w.riverside })).code).toBe("invalid_input");
    expect(refusal(() => w.avery.editEntry(e.id, { amountCents: MAX + 1 })).code).toBe("invalid_input");
    expect(w.avery.createSettlement({ date: "2026-01-04", amountCents: MAX, payerPartyId: w.hilltop, payeePartyId: w.riverside }).amountCents).toBe(MAX);
  });
});

describe("fractions", () => {
  const frac = (numerator: number, denominator: number) => ({ rule: "fraction", numerator, denominator }) as const;
  it("a Category's and an Expense's fraction terms are at most 1,000,000", () => {
    const { w, base } = setup();
    expect(refusal(() => w.avery.createCategory({ name: "Big", shares: { [w.riverside]: half, [w.hilltop]: frac(1, 1_000_001) } })).code).toBe("invalid_shares");
    expect(refusal(() => w.avery.createCategory({ name: "Big", shares: { [w.riverside]: half, [w.hilltop]: frac(1_000_001, 1_000_001) } })).code).toBe("invalid_shares");
    expect(w.avery.createCategory({ name: "Edge", shares: { [w.riverside]: half, [w.hilltop]: frac(1_000_000, 1_000_000) } }).name).toBe("Edge");
    expect(refusal(() => w.avery.createExpense({ ...base, shares: { [w.hilltop]: frac(1, 1_000_001) } })).code).toBe("invalid_shares");
    expect(refusal(() => w.avery.createExpense({ ...base, shares: { [w.hilltop]: frac(1_000_001, 1_000_001) } })).code).toBe("invalid_shares");
    expect(w.avery.createExpense({ ...base, shares: { [w.hilltop]: frac(1, 1_000_000) } }).shares).toHaveLength(2);
  });

  it("a Share amount is at most 100,000,000,000 cents", () => {
    const { w } = setup();
    expect(refusal(() => w.avery.createCategory({ name: "Big", shares: { [w.riverside]: half, [w.hilltop]: { rule: "amount", amountCents: MAX + 1 } } })).code).toBe("invalid_shares");
  });
});

describe("search and balance", () => {
  it("limit is an integer 1 to 200; nothing is clamped", () => {
    const { w } = setup();
    for (const limit of [0, 201, -1, 1.5, Number.NaN]) expect(refusal(() => w.avery.search({ limit })).code, String(limit)).toBe("invalid_input");
    expect(w.avery.search({ limit: 1 }).entries).toEqual([]);
    expect(w.avery.search({ limit: 200 }).entries).toEqual([]);
    expect(w.avery.search({}).entries).toEqual([]);
  });

  it("dateFrom and dateTo are real calendar dates", () => {
    const { w } = setup();
    for (const q of [{ dateFrom: "2026-02-30" }, { dateTo: "2026-13-01" }, { dateFrom: "yesterday" }]) {
      expect(refusal(() => w.avery.search(q)).code).toBe("invalid_input");
    }
    expect(w.avery.search({ dateFrom: "2028-02-29", dateTo: "2028-03-01" }).entries).toEqual([]);
  });

  it("assumeConfirmed names at most 200 Drafts", () => {
    const { w } = setup();
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`);
    expect(refusal(() => w.avery.getBalance({ assumeConfirmed: ids(201) })).code).toBe("invalid_input");
    // 200 is within the limit: it gets as far as looking the first one up.
    expect(refusal(() => w.avery.getBalance({ assumeConfirmed: ids(200) })).code).toBe("not_found");
  });
});

describe("Schedule end conditions", () => {
  it("a count end is 1 to 1,200 and a total end is 1 to 100,000,000,000 cents", () => {
    const { w, cat } = setup();
    const base = { description: "Rent", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id, dayOfMonth: 1, firstDueDate: "2026-02-01" };
    expect(w.avery.createSchedule({ ...base, end: { kind: "count", count: 1200 } }).end).toEqual({ kind: "count", count: 1200 });
    expect(refusal(() => w.avery.createSchedule({ ...base, end: { kind: "count", count: 1201 } })).code).toBe("invalid_input");
    expect(w.avery.createSchedule({ ...base, end: { kind: "total", totalCents: MAX } }).end).toEqual({ kind: "total", totalCents: MAX });
    expect(refusal(() => w.avery.createSchedule({ ...base, end: { kind: "total", totalCents: MAX + 1 } })).code).toBe("invalid_input");
  });
});

describe("text lengths", () => {
  const text = (n: number) => "x".repeat(n);

  it("a description is at most 200 characters on an Expense, a Settlement, an edit and a Schedule", () => {
    const { w, cat, base } = setup();
    const e = w.avery.createExpense({ ...base, description: text(200) });
    expect(e.description).toHaveLength(200);
    expect(refusal(() => w.avery.createExpense({ ...base, description: text(201) })).code).toBe("invalid_input");
    const settle = { date: "2026-01-04", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside };
    expect(w.avery.createSettlement({ ...settle, description: text(200) }).description).toHaveLength(200);
    expect(refusal(() => w.avery.createSettlement({ ...settle, description: text(201) })).code).toBe("invalid_input");
    expect(w.avery.editEntry(e.id, { description: text(200) }).description).toHaveLength(200);
    expect(refusal(() => w.avery.editEntry(e.id, { description: text(201) })).code).toBe("invalid_input");

    const sched = { description: text(200), amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id, dayOfMonth: 1, firstDueDate: "2026-02-01" };
    const s = w.avery.createSchedule(sched);
    expect(refusal(() => w.avery.createSchedule({ ...sched, description: text(201) })).code).toBe("invalid_input");
    expect(w.avery.editSchedule(s.id, { description: text(199) }).description).toHaveLength(199);
    expect(refusal(() => w.avery.editSchedule(s.id, { description: text(201) })).code).toBe("invalid_input");
  });

  it("a Note, a Flag's note and a resolution note are at most 2,000 characters", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    const note = w.avery.addNote(e.id, text(2000));
    expect(note.body).toHaveLength(2000);
    expect(refusal(() => w.avery.addNote(e.id, text(2001))).code).toBe("invalid_input");
    expect(w.avery.editNote(note.id, text(2000)).body).toHaveLength(2000);
    expect(refusal(() => w.avery.editNote(note.id, text(2001))).code).toBe("invalid_input");

    expect(refusal(() => w.avery.raiseFlag(e.id, text(2001))).code).toBe("invalid_input");
    w.avery.raiseFlag(e.id, text(2000));
    const blake = w.as("Blake");
    expect(refusal(() => blake.resolveFlag(e.id, { note: text(2001) })).code).toBe("invalid_input");
    expect(blake.resolveFlag(e.id, { note: text(2000) }).resolvedAt).not.toBeNull();
  });
});
