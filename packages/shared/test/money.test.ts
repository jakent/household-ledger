import { describe, expect, it } from "vitest";
import { formatCents, parseDollars } from "../src/index";

describe("formatCents", () => {
  it("formats with thousands separators and two decimals", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(100000000)).toBe("$1,000,000.00");
  });
  it("puts the minus sign before the dollar sign", () => {
    expect(formatCents(-250)).toBe("-$2.50");
  });
  it("refuses non-integer cents", () => {
    expect(() => formatCents(1.5)).toThrow();
  });
});

describe("parseDollars", () => {
  it("reads dollar strings as cents", () => {
    expect(parseDollars("142.37")).toBe(14237);
    expect(parseDollars("$1,234.56")).toBe(123456);
    expect(parseDollars("142")).toBe(14200);
    expect(parseDollars("0.5")).toBe(50);
    expect(parseDollars("-3.10")).toBe(-310);
    expect(Object.is(parseDollars("-0"), 0)).toBe(true);
  });
  it("returns null for anything that is not an exact dollar amount", () => {
    expect(parseDollars("")).toBeNull();
    expect(parseDollars("abc")).toBeNull();
    expect(parseDollars("1.234")).toBeNull();
    expect(parseDollars("1,23.00")).toBeNull();
  });
});
