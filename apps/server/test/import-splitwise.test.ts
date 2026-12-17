import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { createHousehold } from "../src/db/bootstrap";
import { openDb } from "../src/db/client";
import { householdDb } from "../src/db/household";
import * as t from "../src/db/schema";
import { runOperator } from "../src/operator";
import { LedgerError } from "../src/errors";
import { testEnv } from "./harness";
import { refusal } from "./helpers";

// Made-up: two couples as two Parties. Nothing here is real.
const HEADER = "Date,Description,Category,Cost,Currency,Avery,Blake,Casey,Drew";
const LONG = "z".repeat(250);
const GOLDEN = [
  HEADER,
  "2026-01-02,Groceries run,Groceries,60.00,USD,40.00,0.00,-10.00,-30.00",
  '2026-01-03,"Dinner, ""big""\nnight",Dining,100.00,USD,30.00,20.00,-25.00,-25.00',
  "",
  "2026-01-04,Blake owes Avery,,10.00,USD,10.00,-10.00,0.00,0.00",
  "2026-02-01,Casey paid Avery,Payment,30.00,USD,-30.00,0.00,30.00,0.00",
  "2026-02-02,Avery paid Casey,Payment,12.50,USD,12.50,0.00,-12.50,0.00",
  `2026-02-03,${LONG},,5.00,USD,-5.00,0.00,5.00,0.00`,
  "2026-02-28,Total balance,,,USD,57.50,10.00,-12.50,-55.00",
  "",
].join("\n");

function world() {
  const config = loadConfig(testEnv);
  const db = openDb(":memory:", resolve(import.meta.dirname, "../drizzle"));
  const h = createHousehold(db, {
    name: "Test Household", timeZone: "America/New_York",
    parties: [{ name: "Riverside", people: ["Avery", "Blake"] }, { name: "Hilltop", people: ["Casey", "Drew"] }],
  });
  const party = (n: string) => h.parties.find((p) => p.name === n)!.id;
  const person = (n: string) => h.people.find((p) => p.displayName === n)!.id;
  const avery = householdDb(db, h.householdId, { channel: "ui", personId: person("Avery") });
  const food = avery.createCategory({ name: "Food", shares: { [party("Riverside")]: { rule: "fraction", numerator: 1, denominator: 2 }, [party("Hilltop")]: { rule: "fraction", numerator: 1, denominator: 2 } } });
  const dir = mkdtempSync(join(tmpdir(), "import-"));
  const file = (name: string, content: string) => { const p = join(dir, name); writeFileSync(p, content); return p; };
  const mapping = {
    people: { Avery: party("Riverside"), Blake: party("Riverside"), Casey: party("Hilltop"), Drew: party("Hilltop") },
    persons: { Avery: person("Avery"), Blake: person("Blake"), Casey: person("Casey"), Drew: person("Drew") },
    categories: { Groceries: "Food" },
  };
  const map = file("mapping.json", JSON.stringify(mapping));
  const op = (...argv: string[]) => runOperator(argv, { db, config });
  const run = (csv: string, ...flags: string[]) => op("import-splitwise", file("export.csv", csv), "--map", map, ...flags);
  const entries = () => db.select().from(t.entry).all();
  const importer = householdDb(db, h.householdId, { channel: "import", personId: null });
  return { db, op, run, entries, avery, importer, food, riverside: party("Riverside"), hilltop: party("Hilltop"), person, file, mapping };
}

describe("operator import-splitwise", () => {
  it("a dry run reports and writes nothing", () => {
    const w = world();
    const out = w.run(GOLDEN);
    expect(out).toMatch(/Entries: 5 \(3 Expenses, 2 Settlements\)/);
    expect(out).toMatch(/skipped: 1/);
    expect(out).toMatch(/Blake owes Avery/);
    expect(out).toMatch(/line 8: 250 characters/);
    expect(out).toMatch(/Reconciliation/);
    expect(out).toMatch(/Dry run/);
    expect(w.entries()).toEqual([]);
    expect(w.db.select().from(t.history).all().filter((h) => h.subjectKind === "entry")).toEqual([]);
  });

  it("--commit writes confirmed import Entries whose Balance matches the export, with the full row as Source", () => {
    const w = world();
    expect(w.run(GOLDEN, "--commit")).toMatch(/Committed/);
    const rows = w.entries().sort((a, b) => a.date.localeCompare(b.date));
    expect(rows).toHaveLength(5);
    for (const r of rows) expect(r).toMatchObject({ status: "confirmed", createdChannel: "import", createdByPersonId: null, confirmedByPersonId: null });
    const [groceries, dinner, s1, s2, long] = rows;
    expect(groceries).toMatchObject({ kind: "expense", payerPartyId: w.riverside, paidByPersonId: w.person("Avery"), amountCents: 6000, date: "2026-01-02" });
    expect(groceries!.categoryId).toBe(w.food.id);
    expect(dinner).toMatchObject({ description: 'Dinner, "big"\nnight', paidByPersonId: null, categoryId: null });
    expect(s1).toMatchObject({ kind: "settlement", payerPartyId: w.hilltop, payeePartyId: w.riverside, amountCents: 3000 });
    expect(s2).toMatchObject({ kind: "settlement", payerPartyId: w.riverside, payeePartyId: w.hilltop, amountCents: 1250 });
    expect(long!.description).toBe("z".repeat(199) + "…");
    expect(JSON.parse(long!.sourceImport!).Description).toBe(LONG);
    expect(w.importer.getBalance().pairs).toEqual([{ debtorPartyId: w.hilltop, creditorPartyId: w.riverside, cents: 6750 }]);
    const h = w.importer.getHistory({ kind: "entry", id: groceries!.id });
    expect(h).toMatchObject([{ action: "create", channel: "import", actorPersonId: null }]);
    expect(w.importer.getEntry(groceries!.id).shares).toMatchObject([{ partyId: w.hilltop, owedCents: 4000, rule: { rule: "amount", amountCents: 4000 } }, { partyId: w.riverside, owedCents: 2000 }].sort((a, b) => a.partyId.localeCompare(b.partyId)));
  });

  it("refuses to commit twice", () => {
    const w = world();
    w.run(GOLDEN, "--commit");
    expect(() => w.run(GOLDEN, "--commit")).toThrow(/already/i);
    expect(w.entries()).toHaveLength(5);
  });

  it("writes nothing on a reconciliation mismatch and shows the difference", () => {
    const w = world();
    const bad = GOLDEN.replace("57.50,10.00,-12.50,-55.00", "57.50,10.00,-12.50,-54.99");
    const e = refusal(() => w.run(bad, "--commit"));
    expect(e.message).toMatch(/mismatch/i);
    expect(e.message).toContain("0.01");
    expect(w.entries()).toEqual([]);
  });

  it("refuses a non-USD row and an unmapped column, writing nothing", () => {
    const w = world();
    expect(() => w.run(GOLDEN.replace("30.00,USD,-30.00", "30.00,EUR,-30.00"), "--commit")).toThrow(/USD/);
    expect(() => w.run(GOLDEN.replace(HEADER, HEADER + ",Eden").replace(/\n(?=.)/g, ",0\n").replace(",Eden,0", ",Eden"), "--commit")).toThrow(LedgerError);
    expect(w.entries()).toEqual([]);
  });

  it("refuses a mapping that names a Category or Party the Household lacks, writing nothing", () => {
    const w = world();
    const csv = w.file("export.csv", GOLDEN);
    const map = (m: object) => w.file("m.json", JSON.stringify(m));
    expect(() => w.op("import-splitwise", csv, "--map", map({ ...w.mapping, categories: { Groceries: "Nope" } }), "--commit")).toThrow(/Category/);
    expect(() => w.op("import-splitwise", csv, "--map", map({ ...w.mapping, people: { ...w.mapping.people, Casey: "nobody" } }), "--commit")).toThrow(/Party/);
    expect(() => w.op("import-splitwise", csv, "--map", w.file("bad.json", "{"), "--commit")).toThrow(LedgerError);
    expect(w.entries()).toEqual([]);
  });

  it("a dry run with a Person the Party lacks fails like the commit would", () => {
    const w = world();
    const m = { ...w.mapping, persons: { ...w.mapping.persons, Avery: w.person("Casey") } };
    expect(() => w.op("import-splitwise", w.file("e.csv", GOLDEN), "--map", w.file("m2.json", JSON.stringify(m)))).toThrow(/Person|Party/);
  });
});

describe("reconciling what was written", () => {
  it("allows an import when manual Entries already exist, and a rerun is refused by import Entries only", () => {
    const w = world();
    w.avery.createExpense({ date: "2026-03-01", amountCents: 1000, payerPartyId: w.riverside, shares: { [w.hilltop]: { rule: "amount", amountCents: 500 } } });
    expect(w.run(GOLDEN, "--commit")).toMatch(/Committed/);
    expect(w.entries()).toHaveLength(6);
    expect(() => w.run(GOLDEN, "--commit")).toThrow(/already/i);
  });

  it("a write that derives a different Balance than the plan rolls everything back, dry run and commit alike", () => {
    const w = world();
    const items = [{ kind: "expense" as const, date: "2026-01-02", amountCents: 6000, payerPartyId: w.riverside, shares: { [w.hilltop]: { rule: "amount" as const, amountCents: 4000 } } }];
    const expectedNets = { [w.riverside]: 4000, [w.hilltop]: -4000 };
    for (const dryRun of [true, false]) {
      expect(w.importer.importEntries(items, { dryRun: true, expectedNets }).nets).toEqual(expectedNets);
      expect(refusal(() => w.importer.importEntries(items, { dryRun, expectedNets: { [w.riverside]: 3999, [w.hilltop]: -3999 } })).code).toBe("import_failed");
      expect(w.entries()).toEqual([]);
    }
  });
});

describe("operator undo-import", () => {
  it("hard-deletes every import Entry with its Shares and History, and leaves everything else", () => {
    const w = world();
    const cat = w.avery.listCategories().length;
    w.run(GOLDEN, "--commit");
    const note = w.importer.getEntry(w.entries()[0]!.id);
    expect(note.history).toHaveLength(1);
    expect(w.op("undo-import")).toMatch(/5/);
    expect(w.entries()).toEqual([]);
    expect(w.db.select().from(t.share).all()).toEqual([]);
    expect(w.db.select().from(t.history).all().filter((h) => h.subjectKind === "entry")).toEqual([]);
    expect(w.avery.listCategories()).toHaveLength(cat);
    expect(w.db.select().from(t.history).all().some((h) => h.subjectKind === "category")).toBe(true);
    // and the import can be run again
    expect(w.run(GOLDEN, "--commit")).toMatch(/Committed/);
  });

  it("also removes Notes and Flags a Person added to an imported Entry", () => {
    const w = world();
    w.run(GOLDEN, "--commit");
    const id = w.entries()[0]!.id;
    w.avery.addNote(id, "check this");
    w.avery.raiseFlag(id, "odd");
    w.op("undo-import");
    expect(w.db.select().from(t.note).all()).toEqual([]);
    expect(w.db.select().from(t.flag).all()).toEqual([]);
    expect(w.db.select().from(t.history).all().filter((h) => h.subjectKind === "note")).toEqual([]);
  });

  it("is refused once any non-import Entry exists", () => {
    const w = world();
    w.run(GOLDEN, "--commit");
    w.avery.createExpense({ date: "2026-03-01", amountCents: 1000, payerPartyId: w.riverside, shares: { [w.hilltop]: { rule: "fraction", numerator: 1, denominator: 2 } } });
    expect(() => w.op("undo-import")).toThrow(/non-import|after go-live|not an import/i);
    expect(w.entries()).toHaveLength(6);
  });

  it("is refused for anyone but the import actor, and deletes nothing else (History stays append-only)", () => {
    const w = world();
    w.run(GOLDEN, "--commit");
    expect(() => (w.avery as unknown as { undoImport(): void }).undoImport()).toThrow(LedgerError);
    expect(w.entries()).toHaveLength(5);
  });
});

describe("source_import", () => {
  it("only the import may set it", () => {
    const w = world();
    const base = { date: "2026-03-01", amountCents: 1000, payerPartyId: w.riverside, shares: { [w.hilltop]: { rule: "amount", amountCents: 500 } } } as const;
    expect(refusal(() => w.avery.createExpense({ ...base, sourceImport: "{}" })).code).toBe("invalid_input");
    expect(w.importer.createExpense({ ...base, sourceImport: "{}" }).sourceImport).toBe("{}");
  });
});
