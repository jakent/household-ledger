import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/import/csv";
import { parseMapping, planSplitwiseImport, renderReport, type Mapping, type PlannedEntry } from "../src/import/splitwise";

// Made-up: two couples as two Parties, four People columns.
const mapping: Mapping = {
  people: { Avery: "riv", Blake: "riv", Casey: "hill", Drew: "hill" },
  persons: { Avery: "p-avery", Blake: "p-blake", Casey: "p-casey", Drew: "p-drew" },
  categories: { Groceries: "Food" },
};
const HEADER = "Date,Description,Category,Cost,Currency,Avery,Blake,Casey,Drew";
const csv = (...lines: string[]) => [HEADER, ...lines].join("\n") + "\n";
const plan = (text: string, m: Mapping = mapping) => planSplitwiseImport(text, m);
const expense = (e: PlannedEntry | undefined) => { if (e?.kind !== "expense") throw new Error("expected an expense"); return e; };

describe("parseCsv (RFC 4180)", () => {
  it("handles quotes, commas, newlines in fields, a BOM and CRLF", () => {
    expect(parseCsv('﻿a,"b,1","say ""hi""\nthere"\r\nx,,y\r\n')).toEqual([["a", "b,1", 'say "hi"\nthere'], ["x", "", "y"]]);
  });
  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('a,"b\n')).toThrow(/quote/i);
  });
});

describe("planSplitwiseImport", () => {
  it("turns a one-payer row into an Expense with the other Party's exact Share and the payer as remainder", () => {
    const p = plan(csv(
      "2026-01-02,Groceries run,Groceries,60.00,USD,40.00,0.00,-10.00,-30.00",
      "2026-01-31,Total balance,,,USD,40.00,0.00,-10.00,-30.00",
    ));
    expect(p.errors).toEqual([]);
    expect(p.ok).toBe(true);
    expect(p.entries).toHaveLength(1);
    expect(p.entries[0]).toMatchObject({
      kind: "expense", date: "2026-01-02", amountCents: 6000, description: "Groceries run", payerPartyId: "riv",
      paidByPersonId: "p-avery", categoryName: "Food", shares: { hill: { rule: "amount", amountCents: 4000 } },
    });
    expect(JSON.parse(p.entries[0]!.sourceImport)).toMatchObject({ Description: "Groceries run", Cost: "60.00", Casey: "-10.00" });
  });

  it("leaves paid_by_person_id off when both People of the payer Party paid", () => {
    const p = plan(csv(
      "2026-01-03,Dinner,Dining,100.00,USD,30.00,20.00,-25.00,-25.00",
      "Total balance,,,,USD,30.00,20.00,-25.00,-25.00",
    ));
    expect(p.entries[0]).toMatchObject({ payerPartyId: "riv", shares: { hill: { rule: "amount", amountCents: 5000 } } });
    expect(expense(p.entries[0]).paidByPersonId).toBeUndefined();
    expect(expense(p.entries[0]).categoryName).toBeUndefined();
  });

  it("leaves paid_by_person_id off when the Person is not mapped, and sums People of the same Party", () => {
    const p = plan(csv(
      "2026-01-03,Gas,,20.00,USD,-10.00,0.00,15.00,-5.00",
      "2026-01-03,Total balance,,,USD,-10.00,0.00,15.00,-5.00",
    ), { people: mapping.people });
    // Hilltop net +10.00, Riverside net -10.00 (Casey +15, Drew -5)
    expect(p.entries[0]).toMatchObject({ payerPartyId: "hill", amountCents: 2000, shares: { riv: { rule: "amount", amountCents: 1000 } } });
    expect(expense(p.entries[0]).paidByPersonId).toBeUndefined();
  });

  it("turns Payment rows into Settlements from the positive Party, both ways", () => {
    const p = plan(csv(
      "2026-02-01,Casey paid Avery,Payment,30.00,USD,-30.00,0.00,30.00,0.00",
      "2026-02-02,Avery paid Casey,Payment,12.50,USD,12.50,0.00,-12.50,0.00",
      "Total balance,,,,USD,-17.50,0.00,17.50,0.00",
    ));
    expect(p.errors).toEqual([]);
    expect(p.entries).toMatchObject([
      { kind: "settlement", payerPartyId: "hill", payeePartyId: "riv", amountCents: 3000 },
      { kind: "settlement", payerPartyId: "riv", payeePartyId: "hill", amountCents: 1250 },
    ]);
  });

  it("skips and reports rows with every Party's net zero", () => {
    const p = plan(csv(
      "2026-01-04,Blake owes Avery,,10.00,USD,10.00,-10.00,0.00,0.00",
      "2026-01-05,Self paid,,9.00,USD,0.00,0.00,0.00,0.00",
      "Total balance,,,,USD,0.00,0.00,0.00,0.00",
    ));
    expect(p.ok).toBe(true);
    expect(p.entries).toEqual([]);
    expect(p.skipped.map((s) => s.description)).toEqual(["Blake owes Avery", "Self paid"]);
  });

  it("reads the Total balance row with its label in Date or in Description, ignoring blank lines", () => {
    const rows = ["2026-01-02,Lunch,,10.00,USD,10.00,0.00,-10.00,0.00"];
    for (const total of ["Total balance,,,,USD,10.00,0.00,-10.00,0.00", "2026-01-31,Total balance,,,USD,10.00,0.00,-10.00,0.00"]) {
      const p = plan(csv(...rows, "", total, ""));
      expect(p.errors).toEqual([]);
      expect(p.ok).toBe(true);
    }
  });

  it("keeps quoted descriptions with commas and newlines, and a BOM does not break the header", () => {
    const p = plan("﻿" + csv('2026-01-02,"Pizza, ""large""\nextra cheese",,20.00,USD,20.00,0.00,-20.00,0.00', "Total balance,,,,USD,20.00,0.00,-20.00,0.00"));
    expect(p.errors).toEqual([]);
    expect(p.entries[0]!.description).toBe('Pizza, "large"\nextra cheese');
  });

  it("cuts a long description to 199 characters plus an ellipsis, keeps the full row, and reports the cut", () => {
    const long = "x".repeat(250);
    const p = plan(csv(`2026-01-02,${long},,5.00,USD,5.00,0.00,-5.00,0.00`, "Total balance,,,,USD,5.00,0.00,-5.00,0.00"));
    expect(p.entries[0]!.description).toBe("x".repeat(199) + "…");
    expect(p.entries[0]!.description).toHaveLength(200);
    expect(JSON.parse(p.entries[0]!.sourceImport).Description).toBe(long);
    expect(p.cutDescriptions).toEqual([{ line: 2, from: 250 }]);
    // exactly 200 is kept
    expect(plan(csv(`2026-01-02,${"y".repeat(200)},,5.00,USD,5.00,0.00,-5.00,0.00`, "Total balance,,,,USD,5.00,0.00,-5.00,0.00")).cutDescriptions).toEqual([]);
  });

  it("falls back to the Splitwise category, then to 'Splitwise import', for an empty description", () => {
    const p = plan(csv(
      "2026-01-02,,Groceries,5.00,USD,5.00,0.00,-5.00,0.00",
      "2026-01-03,,,5.00,USD,5.00,0.00,-5.00,0.00",
      "Total balance,,,,USD,10.00,0.00,-10.00,0.00",
    ));
    expect(p.entries.map((e) => e.description)).toEqual(["Groceries", "Splitwise import"]);
  });

  it("converts amounts to cents exactly", () => {
    const p = plan(csv(
      "2026-01-02,a,,0.29,USD,0.29,0,-0.29,0",
      "2026-01-03,b,,1234567.8,USD,1234567.8,0,-1234567.8,0",
      "Total balance,,,,USD,1234568.09,0,-1234568.09,0",
    ));
    expect(p.entries.map((e) => e.amountCents)).toEqual([29, 123456780]);
    expect(p.ok).toBe(true);
  });

  it("fails reconciliation when the Total balance differs, writing nothing and showing the difference", () => {
    const p = plan(csv("2026-01-02,Lunch,,10.00,USD,10.00,0.00,-10.00,0.00", "Total balance,,,,USD,10.00,0.00,-9.99,0.00"));
    expect(p.ok).toBe(false);
    expect(p.reconciliation).toEqual([
      { partyId: "hill", expectedCents: -999, derivedCents: -1000, differenceCents: -1 },
      { partyId: "riv", expectedCents: 1000, derivedCents: 1000, differenceCents: 0 },
    ]);
    expect(renderReport(p)).toMatch(/NOT WRITTEN|mismatch/i);
    expect(renderReport(p)).toContain("-0.01");
  });

  it.each([
    ["a non-USD row", csv("2026-01-02,Lunch,,10.00,EUR,10.00,0.00,-10.00,0.00", "Total balance,,,,USD,10.00,0.00,-10.00,0.00"), /USD/],
    ["an unmapped column", ["Date,Description,Category,Cost,Currency,Avery,Blake,Casey,Drew,Eden", "2026-01-02,Lunch,,10.00,USD,10.00,0,-10.00,0,0", "Total balance,,,,USD,10.00,0,-10.00,0,0"].join("\n"), /Eden/],
    ["a non-English header", csv("2026-01-02,Lunch,,10.00,USD,10.00,0.00,-10.00,0.00").replace("Description", "Beschreibung"), /header/i],
    ["a missing Total balance row", csv("2026-01-02,Lunch,,10.00,USD,10.00,0.00,-10.00,0.00"), /Total balance/],
    ["a bad amount", csv("2026-01-02,Lunch,,10.0.0,USD,10.00,0.00,-10.00,0.00", "Total balance,,,,USD,0,0,0,0"), /amount/i],
    ["a bad date", csv("02/01/2026,Lunch,,10.00,USD,10.00,0.00,-10.00,0.00", "Total balance,,,,USD,10.00,0.00,-10.00,0.00"), /date/i],
    ["a row that does not sum to zero", csv("2026-01-02,Lunch,,10.00,USD,10.00,0.00,-9.00,0.00", "Total balance,,,,USD,10.00,0.00,-9.00,0.00"), /sum/i],
    ["a Payment whose Cost differs from the net", csv("2026-02-01,Pay,Payment,31.00,USD,-30.00,0.00,30.00,0.00", "Total balance,,,,USD,-30.00,0.00,30.00,0.00"), /Line 2.*Payment/],
    ["two paying Parties", csv("2026-01-02,Odd,,10.00,USD,10.00,0.00,5.00,-15.00", "Total balance,,,,USD,10.00,0.00,5.00,-15.00"), /paid|Parties/i],
  ])("aborts on %s", (_what, text, why) => {
    const p = plan(text, { people: { ...mapping.people, Drew: "third" } });
    expect(p.ok).toBe(false);
    expect(p.entries).toEqual([]);
    expect(p.errors.join("\n")).toMatch(why);
  });
});

describe("parseMapping", () => {
  it("accepts people, optional persons and categories, and refuses anything else", () => {
    expect(parseMapping({ people: { A: "x" } })).toEqual({ people: { A: "x" } });
    expect(() => parseMapping({ people: { A: "x" }, extra: 1 })).toThrow();
    expect(() => parseMapping({})).toThrow();
  });
});
