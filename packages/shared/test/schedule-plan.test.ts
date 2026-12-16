import { describe, expect, it } from "vitest";
import { describeSchedule, postable, type LinkedEntry, type ScheduleFacts } from "../src/index";

const monthly: ScheduleFacts = {
  firstDueDate: "2026-01-10", dayOfMonth: 10, postFrom: "2026-01-10", amountCents: 300,
  end: { kind: "none" }, paused: false, skips: [],
};
const posted = (dueDate: string, amountCents = 300): LinkedEntry => ({ dueDate, status: "confirmed", amountCents });
const dates = (p: { dueDate: string }[]) => p.map((x) => x.dueDate);

describe("postable", () => {
  it("posts every Due date up to today, oldest first (catch-up)", () => {
    expect(postable(monthly, [], "2026-03-12")).toEqual([
      { dueDate: "2026-01-10", amountCents: 300 }, { dueDate: "2026-02-10", amountCents: 300 }, { dueDate: "2026-03-10", amountCents: 300 },
    ]);
  });
  it("posts a Due date on the day itself but not the day before", () => {
    expect(dates(postable(monthly, [], "2026-01-10"))).toEqual(["2026-01-10"]);
    expect(postable(monthly, [], "2026-01-09")).toEqual([]);
  });
  it("leaves out dates held by a live Entry, a Draft included", () => {
    const draft: LinkedEntry = { dueDate: "2026-02-10", status: "draft", amountCents: 300 };
    expect(dates(postable(monthly, [posted("2026-01-10"), draft], "2026-03-10"))).toEqual(["2026-03-10"]);
  });
  it("leaves out skipped dates and dates before post_from", () => {
    const s = { ...monthly, postFrom: "2026-02-10", skips: ["2026-03-10"] };
    expect(dates(postable(s, [], "2026-04-10"))).toEqual(["2026-02-10", "2026-04-10"]);
  });
  it("posts nothing while paused", () => {
    expect(postable({ ...monthly, paused: true }, [], "2026-03-10")).toEqual([]);
  });
  it("stops at a count: linked confirmed Expenses count, wherever they came from", () => {
    const s = { ...monthly, end: { kind: "count", count: 3 } } as const;
    expect(dates(postable(s, [{ dueDate: null, status: "confirmed", amountCents: 50 }], "2026-12-10"))).toEqual(["2026-01-10", "2026-02-10"]);
  });
  it("does not count Drafts toward a count", () => {
    const s = { ...monthly, end: { kind: "count", count: 1 } } as const;
    const draft: LinkedEntry = { dueDate: null, status: "draft", amountCents: 300 };
    expect(dates(postable(s, [draft], "2026-12-10"))).toEqual(["2026-01-10"]);
  });
  it("posts Due dates up to and including the end date, none after", () => {
    const s = { ...monthly, end: { kind: "date", date: "2026-02-10" } } as const;
    expect(dates(postable(s, [], "2026-06-10"))).toEqual(["2026-01-10", "2026-02-10"]);
  });
  it("posts the remainder last for a total: 300, 300, 300, 100", () => {
    const s = { ...monthly, end: { kind: "total", totalCents: 1000 } } as const;
    expect(postable(s, [], "2026-12-10").map((p) => p.amountCents)).toEqual([300, 300, 300, 100]);
  });
  it("counts what is already paid toward a total", () => {
    const s = { ...monthly, end: { kind: "total", totalCents: 1000 } } as const;
    expect(postable(s, [posted("2026-01-10"), posted("2026-02-10", 500)], "2026-12-10").map((p) => p.amountCents)).toEqual([200]);
  });
});

describe("describeSchedule", () => {
  it("sums paid so far from the confirmed Expenses only", () => {
    const draft: LinkedEntry = { dueDate: null, status: "draft", amountCents: 999 };
    expect(describeSchedule(monthly, [posted("2026-01-10"), draft], "2026-01-20").paidSoFarCents).toBe(300);
  });
  it("gives the next Due date and amount, skipping skipped dates", () => {
    const s = { ...monthly, skips: ["2026-02-10"] };
    expect(describeSchedule(s, [posted("2026-01-10")], "2026-01-20").next).toEqual({ dueDate: "2026-03-10", amountCents: 300 });
  });
  it("has no next Due date when paused or Ended", () => {
    expect(describeSchedule({ ...monthly, paused: true }, [], "2026-01-20").next).toBeNull();
    const done = describeSchedule({ ...monthly, end: { kind: "count", count: 1 } }, [posted("2026-01-10")], "2026-01-20");
    expect(done).toMatchObject({ ended: true, next: null });
  });
  it("is Ended by a date only once today is past it", () => {
    const s = { ...monthly, end: { kind: "date", date: "2026-02-10" } } as const;
    expect(describeSchedule(s, [], "2026-02-10").ended).toBe(false);
    expect(describeSchedule(s, [], "2026-02-11").ended).toBe(true);
  });
  it("is Ended by a total once paid so far reaches it, and un-ends when an Expense is unlinked", () => {
    const s = { ...monthly, end: { kind: "total", totalCents: 600 } } as const;
    expect(describeSchedule(s, [posted("2026-01-10"), posted("2026-02-10")], "2026-02-11").ended).toBe(true);
    expect(describeSchedule(s, [posted("2026-01-10")], "2026-02-11").ended).toBe(false);
  });
  it("shows the shortened last amount, remaining and projected last posting for a total", () => {
    const s = { ...monthly, end: { kind: "total", totalCents: 1000 } } as const;
    const d = describeSchedule(s, [posted("2026-01-10"), posted("2026-02-10"), posted("2026-03-10")], "2026-03-11");
    expect(d.next).toEqual({ dueDate: "2026-04-10", amountCents: 100 });
    expect(d.remaining).toEqual({ kind: "total", amountCents: 100, postings: 1 });
    expect(d.projectedLastDate).toBe("2026-04-10");
    const fresh = describeSchedule({ ...s, skips: ["2026-02-10"] }, [], "2026-01-01");
    expect(fresh.remaining).toEqual({ kind: "total", amountCents: 1000, postings: 4 });
    expect(fresh.projectedLastDate).toBe("2026-05-10");
  });
  it("shows remaining postings for a count and the end date for a date", () => {
    expect(describeSchedule({ ...monthly, end: { kind: "count", count: 5 } }, [posted("2026-01-10")], "2026-01-20").remaining).toEqual({ kind: "count", postings: 4 });
    expect(describeSchedule({ ...monthly, end: { kind: "date", date: "2026-09-10" } }, [], "2026-01-20").remaining).toEqual({ kind: "date", endDate: "2026-09-10" });
    expect(describeSchedule(monthly, [], "2026-01-20")).toMatchObject({ remaining: { kind: "none" }, projectedLastDate: null });
  });
});
