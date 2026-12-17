import { describe, expect, it } from "vitest";
import { endFields, endFromFields, newScheduleBody, schedulePatch, type ScheduleValues } from "../../src/lib/schedule-values";
import { HILLTOP, RIVERSIDE, schedule } from "../fakeApi";

const half = { rule: "fraction", numerator: 1, denominator: 2 } as const;
const values = (over: Partial<ScheduleValues> = {}): ScheduleValues => ({
  description: "Internet", amountCents: 8000, payerPartyId: RIVERSIDE, categoryId: "cat-groceries", dayOfMonth: 10, firstDueDate: "2027-01-10",
  shares: { [HILLTOP]: half }, sharesOverridden: false, end: { kind: "none" }, ...over,
});

describe("newScheduleBody", () => {
  it("leaves the Shares to the Category unless the Person changed them, and an absent end out", () => {
    expect(newScheduleBody(values())).toEqual({ description: "Internet", amountCents: 8000, payerPartyId: RIVERSIDE, categoryId: "cat-groceries", dayOfMonth: 10, firstDueDate: "2027-01-10" });
  });
  it("sends overridden Shares and an end condition", () => {
    expect(newScheduleBody(values({ sharesOverridden: true, end: { kind: "count", count: 6 } }))).toMatchObject({ shares: { [HILLTOP]: half }, end: { kind: "count", count: 6 } });
  });
});

describe("schedulePatch", () => {
  const view = schedule({ id: "s", firstDueDate: "2027-01-10" });
  it("sends nothing when nothing changed", () => {
    expect(schedulePatch(view, values())).toEqual({});
  });
  it("sends only what changed", () => {
    expect(schedulePatch(view, values({ amountCents: 9000, dayOfMonth: 12, description: "Fibre" }))).toEqual({ amountCents: 9000, dayOfMonth: 12, description: "Fibre" });
  });
  it("sends the Shares again when the payer changes, or when a Share differs", () => {
    expect(schedulePatch(view, values({ payerPartyId: HILLTOP, shares: { [RIVERSIDE]: half } }))).toEqual({ payerPartyId: HILLTOP, shares: { [RIVERSIDE]: half } });
    expect(schedulePatch(view, values({ shares: { [HILLTOP]: { rule: "amount", amountCents: 100 } } }))).toEqual({ shares: { [HILLTOP]: { rule: "amount", amountCents: 100 } } });
  });
  it("sends an end condition when it changes, including removing it", () => {
    const counted = schedule({ id: "s", end: { kind: "count", count: 6 } });
    expect(schedulePatch(counted, values({ end: { kind: "none" } }))).toEqual({ end: { kind: "none" } });
    expect(schedulePatch(counted, values({ end: { kind: "count", count: 6 } }))).toEqual({});
  });
});

describe("end condition fields", () => {
  it("reads the typed fields, null while incomplete", () => {
    expect(endFromFields({ kind: "none", count: "", date: "", total: "" })).toEqual({ kind: "none" });
    expect(endFromFields({ kind: "count", count: "6", date: "", total: "" })).toEqual({ kind: "count", count: 6 });
    expect(endFromFields({ kind: "count", count: "", date: "", total: "" })).toBeNull();
    expect(endFromFields({ kind: "count", count: "0", date: "", total: "" })).toBeNull();
    expect(endFromFields({ kind: "date", count: "", date: "2027-06-10", total: "" })).toEqual({ kind: "date", date: "2027-06-10" });
    expect(endFromFields({ kind: "total", count: "", date: "", total: "1,000.50" })).toEqual({ kind: "total", totalCents: 100050 });
    expect(endFromFields({ kind: "total", count: "", date: "", total: "abc" })).toBeNull();
  });
  it("writes a stored end condition back as fields", () => {
    expect(endFields({ kind: "total", totalCents: 100050 })).toEqual({ kind: "total", count: "", date: "", total: "1000.50" });
    expect(endFields({ kind: "count", count: 6 })).toEqual({ kind: "count", count: "6", date: "", total: "" });
  });
});
