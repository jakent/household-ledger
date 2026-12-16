import { describe, expect, it } from "vitest";
import { dueDatesFrom, firstDueAfter, firstDueOnOrAfter, isDueDate, localToday } from "../src/index";

const rent = { firstDueDate: "2026-01-15", dayOfMonth: 15 };

describe("isDueDate", () => {
  it("accepts the day of month from the first Due date on", () => {
    expect(isDueDate(rent, "2026-01-15")).toBe(true);
    expect(isDueDate(rent, "2027-03-15")).toBe(true);
  });
  it("refuses other days, dates before the first Due date, and non-dates", () => {
    expect(isDueDate(rent, "2026-01-14")).toBe(false);
    expect(isDueDate(rent, "2025-12-15")).toBe(false);
    expect(isDueDate(rent, "2026-02-30")).toBe(false);
    expect(isDueDate(rent, "nope")).toBe(false);
  });
});

describe("next Due date", () => {
  it("finds the first Due date on or after a date", () => {
    expect(firstDueOnOrAfter(rent, "2026-03-15")).toBe("2026-03-15");
    expect(firstDueOnOrAfter(rent, "2026-03-16")).toBe("2026-04-15");
    expect(firstDueOnOrAfter(rent, "2026-03-01")).toBe("2026-03-15");
  });
  it("never goes before the first Due date", () => {
    expect(firstDueOnOrAfter(rent, "2020-06-01")).toBe("2026-01-15");
  });
  it("rolls over the year", () => {
    expect(firstDueOnOrAfter(rent, "2026-12-16")).toBe("2027-01-15");
  });
  it("finds the first Due date strictly after a date", () => {
    expect(firstDueAfter(rent, "2026-03-15")).toBe("2026-04-15");
    expect(firstDueAfter(rent, "2026-03-14")).toBe("2026-03-15");
  });
  it("lists Due dates lazily, oldest first", () => {
    const it = dueDatesFrom({ firstDueDate: "2026-11-28", dayOfMonth: 28 }, "2026-11-28");
    expect([it.next().value, it.next().value, it.next().value]).toEqual(["2026-11-28", "2026-12-28", "2027-01-28"]);
  });
});

describe("localToday", () => {
  it("reads the local calendar date in a time zone", () => {
    expect(localToday("2026-07-01T03:30:00Z", "America/New_York")).toBe("2026-06-30");
    expect(localToday("2026-07-01T04:00:00Z", "America/New_York")).toBe("2026-07-01");
    expect(localToday("2026-07-01T03:30:00Z", "Asia/Tokyo")).toBe("2026-07-01");
  });
  it("follows daylight saving changes", () => {
    // New York springs forward on 2026-03-08 (EST -5 to EDT -4) and falls back on 2026-11-01.
    expect(localToday("2026-03-08T04:59:59Z", "America/New_York")).toBe("2026-03-07");
    expect(localToday("2026-03-08T05:00:00Z", "America/New_York")).toBe("2026-03-08");
    expect(localToday("2026-03-09T03:59:59Z", "America/New_York")).toBe("2026-03-08");
    expect(localToday("2026-03-09T04:00:00Z", "America/New_York")).toBe("2026-03-09");
    expect(localToday("2026-11-01T03:59:59Z", "America/New_York")).toBe("2026-10-31");
    expect(localToday("2026-11-01T04:00:00Z", "America/New_York")).toBe("2026-11-01");
    expect(localToday("2026-11-02T04:59:59Z", "America/New_York")).toBe("2026-11-01");
    expect(localToday("2026-11-02T05:00:00Z", "America/New_York")).toBe("2026-11-02");
  });
});
