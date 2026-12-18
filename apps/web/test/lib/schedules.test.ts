import { describe, expect, it } from "vitest";
import { comingUp, linkedNewestFirst, dueDateOptions, scheduleProgress, scheduleState, whoOwes } from "../../src/lib/schedules";
import { HILLTOP, RIVERSIDE, schedule } from "../fakeApi";

const name = (id: string) => (id === HILLTOP ? "Hilltop" : "Riverside");

describe("scheduleState", () => {
  it("reads Ended before Paused, and Active otherwise", () => {
    expect(scheduleState(schedule({ id: "a" }))).toBe("active");
    expect(scheduleState(schedule({ id: "a", pausedAt: "2026-12-01T00:00:00Z" }))).toBe("paused");
    expect(scheduleState(schedule({ id: "a", pausedAt: "2026-12-01T00:00:00Z", ended: true }))).toBe("ended");
  });
});

describe("scheduleProgress", () => {
  it("is nothing without an end", () => {
    expect(scheduleProgress(schedule({ id: "a" }))).toEqual({ kind: "none", paidCents: 0 });
  });
  it("for a total gives paid, left and the filled fraction", () => {
    const s = schedule({ id: "a", end: { kind: "total", totalCents: 100000 }, paidSoFarCents: 25000, remaining: { kind: "total", amountCents: 75000, postings: 3 } });
    expect(scheduleProgress(s)).toEqual({ kind: "total", paidCents: 25000, leftCents: 75000, totalCents: 100000, fraction: 0.25 });
  });
  it("never fills past the whole when a total is overpaid", () => {
    const s = schedule({ id: "a", end: { kind: "total", totalCents: 1000 }, paidSoFarCents: 1500, remaining: { kind: "total", amountCents: 0, postings: 0 } });
    expect(scheduleProgress(s)).toMatchObject({ fraction: 1, leftCents: 0 });
  });
  it("for a count gives the postings left", () => {
    expect(scheduleProgress(schedule({ id: "a", end: { kind: "count", count: 6 }, remaining: { kind: "count", postings: 4 } }))).toEqual({ kind: "count", postingsLeft: 4, paidCents: 0 });
  });
  it("for a date gives the end date", () => {
    expect(scheduleProgress(schedule({ id: "a", end: { kind: "date", date: "2027-06-10" }, remaining: { kind: "date", endDate: "2027-06-10" } }))).toEqual({ kind: "date", endDate: "2027-06-10", paidCents: 0 });
  });
});

describe("paid so far", () => {
  it("is carried by every kind of progress", () => {
    expect(scheduleProgress(schedule({ id: "a", paidSoFarCents: 12345 }))).toEqual({ kind: "none", paidCents: 12345 });
    expect(scheduleProgress(schedule({ id: "a", paidSoFarCents: 500, end: { kind: "count", count: 6 }, remaining: { kind: "count", postings: 4 } }))).toMatchObject({ paidCents: 500 });
  });
});

describe("linkedNewestFirst", () => {
  it("reverses the server's oldest-first list without changing it", () => {
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(linkedNewestFirst(list).map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(list.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});

describe("whoOwes", () => {
  it("names who owes the payer, at the next posting's amount", () => {
    const s = schedule({ id: "a", amountCents: 8000, next: { dueDate: "2027-01-10", amountCents: 3001 } });
    expect(whoOwes(s, [RIVERSIDE, HILLTOP], name)).toBe("Hilltop owes Riverside $15.00");
  });
  it("falls back to the full amount when nothing is next", () => {
    expect(whoOwes(schedule({ id: "a", next: null }), [RIVERSIDE, HILLTOP], name)).toBe("Hilltop owes Riverside $40.00");
  });
  it("says so when the Shares no longer resolve", () => {
    const s = schedule({ id: "a", shares: { [HILLTOP]: { rule: "amount", amountCents: 999999 } } });
    expect(whoOwes(s, [RIVERSIDE, HILLTOP], name)).toBe("Shares need fixing");
  });
});

describe("comingUp", () => {
  it("lists next postings soonest first, leaving out Schedules with none, up to the limit", () => {
    const a = schedule({ id: "a", description: "A", next: { dueDate: "2027-01-20", amountCents: 1 } });
    const b = schedule({ id: "b", description: "B", next: { dueDate: "2027-01-10", amountCents: 1 } });
    const paused = schedule({ id: "c", next: null });
    const d = schedule({ id: "d", description: "D", next: { dueDate: "2027-02-10", amountCents: 1 } });
    expect(comingUp([a, paused, d, b], 2).map((s) => s.id)).toEqual(["b", "a"]);
  });
});

describe("dueDateOptions", () => {
  const s = schedule({ id: "a", firstDueDate: "2026-09-10" });
  it("offers only real Due dates: from the first, back a few months, forward a few", () => {
    expect(dueDateOptions(s, "2026-12-16")).toEqual(["2026-09-10", "2026-10-10", "2026-11-10", "2026-12-10", "2027-01-10", "2027-02-10", "2027-03-10"]);
  });
  it("never offers one before the first Due date", () => {
    expect(dueDateOptions(schedule({ id: "a", firstDueDate: "2026-12-10" }), "2026-12-16")[0]).toBe("2026-12-10");
  });
  it("always includes the Due date an Expense already holds", () => {
    expect(dueDateOptions(s, "2026-12-16", "2025-01-10")).toContain("2025-01-10");
  });
});
