import { describe, expect, it } from "vitest";
import { describeSchedule, nextPostFrom, postable, type LinkedEntry, type ScheduleFacts } from "../src/index";

const monthly: ScheduleFacts = {
  firstDueDate: "2026-01-10", dayOfMonth: 10, postFrom: "2026-01-10", amountCents: 300,
  end: { kind: "none" }, paused: false, skips: [], postedMonths: [],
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
  it("leaves out a month held by a live Entry whatever its Due date's day", () => {
    const held: LinkedEntry = { dueDate: "2026-02-20", status: "confirmed", amountCents: 300 };
    expect(dates(postable(monthly, [held], "2026-03-10"))).toEqual(["2026-01-10", "2026-03-10"]);
  });
  it("leaves out a month the clock has posted, though its Expense is gone", () => {
    expect(dates(postable({ ...monthly, postedMonths: ["2026-02"] }, [], "2026-03-10"))).toEqual(["2026-01-10", "2026-03-10"]);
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
  it("counts a Draft holding a Due date as pending toward a count", () => {
    const s = { ...monthly, end: { kind: "count", count: 3 } } as const;
    const draft: LinkedEntry = { dueDate: "2026-01-10", status: "draft", amountCents: 300 };
    expect(dates(postable(s, [draft], "2026-12-10"))).toEqual(["2026-02-10", "2026-03-10"]);
  });
  it("does not count a Draft with no Due date", () => {
    const s = { ...monthly, end: { kind: "count", count: 1 } } as const;
    const draft: LinkedEntry = { dueDate: null, status: "draft", amountCents: 300 };
    expect(dates(postable(s, [draft], "2026-12-10"))).toEqual(["2026-01-10"]);
  });
  it("counts a Draft's amount as pending toward a total: 300, 300, 100 after a Draft for January", () => {
    const s = { ...monthly, end: { kind: "total", totalCents: 1000 } } as const;
    const draft: LinkedEntry = { dueDate: "2026-01-10", status: "draft", amountCents: 300 };
    const plan = postable(s, [draft], "2026-12-10");
    expect(plan.map((p) => [p.dueDate, p.amountCents])).toEqual([["2026-02-10", 300], ["2026-03-10", 300], ["2026-04-10", 100]]);
    // once the Draft is confirmed it is exactly the total
    expect(postable(s, [{ ...draft, status: "confirmed" }, ...plan.map((p) => posted(p.dueDate, p.amountCents))], "2026-12-10")).toEqual([]);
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
  it("shows paid so far from confirmed Expenses only, though Drafts holding a Due date are pending", () => {
    const draft: LinkedEntry = { dueDate: "2026-01-10", status: "draft", amountCents: 300 };
    const t = { ...monthly, end: { kind: "total", totalCents: 600 } } as const;
    const d = describeSchedule(t, [draft], "2026-01-20");
    expect(d).toMatchObject({ paidSoFarCents: 0, ended: false, next: { dueDate: "2026-02-10", amountCents: 300 } });
    expect(describeSchedule(t, [draft, posted("2026-02-10")], "2026-02-20")).toMatchObject({ paidSoFarCents: 300, ended: false, next: null });
  });
  it("has no next Due date when paused or Ended", () => {
    expect(describeSchedule({ ...monthly, paused: true }, [], "2026-01-20").next).toBeNull();
    const done = describeSchedule({ ...monthly, end: { kind: "count", count: 1 } }, [posted("2026-01-10")], "2026-01-20");
    expect(done).toMatchObject({ ended: true, next: null });
  });
  it("is Ended by a date only once today is past it", () => {
    const s = { ...monthly, end: { kind: "date", date: "2026-02-10" } } as const;
    const both = [posted("2026-01-10"), posted("2026-02-10")];
    expect(describeSchedule(s, both, "2026-02-10").ended).toBe(false);
    expect(describeSchedule(s, both, "2026-02-11").ended).toBe(true);
  });
  it("shows a missed posting before the end date as next, and not Ended, until it is posted", () => {
    const s = { ...monthly, end: { kind: "date", date: "2026-02-10" } } as const;
    const d = describeSchedule(s, [posted("2026-01-10")], "2026-06-01");
    expect(d).toMatchObject({ ended: false, next: { dueDate: "2026-02-10", amountCents: 300 } });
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

describe("nextPostFrom", () => {
  const rule = { firstDueDate: "2026-01-10", dayOfMonth: 10, postFrom: "2026-01-10" };
  const edit = { kind: "edit", futureOnly: true, endChanged: false, endedBefore: false, hasPosted: true } as const;
  it("moves past today when a future-only field changed and something has posted", () => {
    expect(nextPostFrom(edit, rule, "2026-03-15")).toBe("2026-04-10");
    expect(nextPostFrom(edit, rule, "2026-03-10")).toBe("2026-04-10");
  });
  it("a day change starts at the first new Due date after today; the clock's record stops a month posting twice", () => {
    expect(nextPostFrom(edit, { ...rule, dayOfMonth: 20 }, "2026-02-11")).toBe("2026-02-20");
  });
  it("never moves post_from backwards on an edit", () => {
    expect(nextPostFrom(edit, { ...rule, postFrom: "2026-09-10" }, "2026-03-15")).toBe("2026-09-10");
  });
  it("does not move before anything has posted, so catch-up survives a typo fix", () => {
    expect(nextPostFrom({ ...edit, hasPosted: false }, rule, "2026-03-15")).toBe("2026-01-10");
  });
  it("does not move for edits to fields that do not touch future postings", () => {
    expect(nextPostFrom({ ...edit, futureOnly: false }, rule, "2026-03-15")).toBe("2026-01-10");
    expect(nextPostFrom({ ...edit, futureOnly: false, endChanged: true }, rule, "2026-03-15")).toBe("2026-01-10");
  });
  it("moves when the end condition of an Ended Schedule changes, even with nothing linked", () => {
    const c = { kind: "edit", futureOnly: false, endChanged: true, endedBefore: true, hasPosted: false } as const;
    expect(nextPostFrom(c, rule, "2026-03-15")).toBe("2026-04-10");
  });
  it("resume starts at the first Due date today or later, never earlier than post_from", () => {
    expect(nextPostFrom({ kind: "resume" }, rule, "2026-03-10")).toBe("2026-03-10");
    expect(nextPostFrom({ kind: "resume" }, rule, "2026-03-11")).toBe("2026-04-10");
    expect(nextPostFrom({ kind: "resume" }, { ...rule, postFrom: "2026-09-10" }, "2026-03-11")).toBe("2026-09-10");
  });
  it("un-ending starts after today and never earlier than post_from", () => {
    expect(nextPostFrom({ kind: "unended" }, rule, "2026-03-10")).toBe("2026-04-10");
    expect(nextPostFrom({ kind: "unended" }, { ...rule, postFrom: "2026-09-10" }, "2026-03-10")).toBe("2026-09-10");
  });
});

describe("a total too far ahead to list", () => {
  const far = { ...monthly, amountCents: 100, end: { kind: "total", totalCents: 1_000_050 } } as const;
  it("counts the postings still to come, rounding up and counting a pending Draft, with no projected date", () => {
    const draft: LinkedEntry = { dueDate: "2026-01-10", status: "draft", amountCents: 100 };
    const d = describeSchedule(far, [draft, posted("2026-02-10", 100)], "2026-03-01");
    // 1_000_050 - 200 = 999_850 to go at 100 each: 9998 whole postings and a part one
    expect(d.remaining).toEqual({ kind: "total", amountCents: 999_950, postings: 9_999 });
    expect(d.projectedLastDate).toBeNull();
  });
  it("lists them when they fit inside the lookahead", () => {
    const d = describeSchedule({ ...monthly, amountCents: 100, end: { kind: "total", totalCents: 250 } }, [], "2026-03-01");
    expect(d.remaining).toEqual({ kind: "total", amountCents: 250, postings: 3 });
    expect(d.projectedLastDate).toBe("2026-03-10");
  });
});

describe("describeSchedule upcoming", () => {
  const list = (s: ScheduleFacts, entries: LinkedEntry[] = [], today = "2026-12-16") => describeSchedule(s, entries, today).upcoming;
  it("lists the first 6 postings, the same source as next", () => {
    const d = describeSchedule(monthly, [], "2026-01-05");
    expect(d.upcoming).toHaveLength(6);
    expect(d.upcoming[0]).toEqual(d.next);
    expect(dates(d.upcoming)).toEqual(["2026-01-10", "2026-02-10", "2026-03-10", "2026-04-10", "2026-05-10", "2026-06-10"]);
  });
  it("leaves out a month the clock has posted", () => {
    expect(dates(list({ ...monthly, postedMonths: ["2026-02"] }, [], "2026-01-05")).slice(0, 3)).toEqual(["2026-01-10", "2026-03-10", "2026-04-10"]);
  });
  it("leaves out a month a Draft holds, whatever its day", () => {
    const draft: LinkedEntry = { dueDate: "2026-12-20", status: "draft", amountCents: 300 };
    const s = { ...monthly, postFrom: "2026-12-10" };
    expect(dates(list(s, [draft])).slice(0, 2)).toEqual(["2027-01-10", "2027-02-10"]);
  });
  it("after a day change following a posting, never offers the posted month again", () => {
    const s = { ...monthly, dayOfMonth: 20, postFrom: "2026-12-20", postedMonths: ["2026-12"] };
    expect(dates(list(s)).slice(0, 2)).toEqual(["2027-01-20", "2027-02-20"]);
  });
  it("shortens a total's last amount", () => {
    const s = { ...monthly, end: { kind: "total", totalCents: 700 } } as const;
    expect(list(s, [], "2026-01-05")).toEqual([
      { dueDate: "2026-01-10", amountCents: 300 }, { dueDate: "2026-02-10", amountCents: 300 }, { dueDate: "2026-03-10", amountCents: 100 },
    ]);
  });
  it("with a date end, lists missed months still to post and stops at the end", () => {
    const s = { ...monthly, end: { kind: "date", date: "2026-03-20" } } as const;
    expect(dates(list(s, [], "2026-03-25"))).toEqual(["2026-01-10", "2026-02-10", "2026-03-10"]);
  });
  it("is empty while paused, Ended or at a count already reached", () => {
    expect(list({ ...monthly, paused: true })).toEqual([]);
    expect(list({ ...monthly, end: { kind: "count", count: 1 } }, [posted("2026-01-10")])).toEqual([]);
  });
});
