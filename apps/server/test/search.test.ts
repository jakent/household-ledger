import { describe, expect, it } from "vitest";
import { half, insertSchedule, makeWorld } from "./fixtures";

function setup() {
  const w = makeWorld();
  const groceries = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const utilities = w.avery.createCategory({ name: "Utilities", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const mk = (o: Partial<Parameters<typeof w.avery.createExpense>[0]> = {}) =>
    w.avery.createExpense({ date: "2026-01-04", amountCents: 1000, description: "", payerPartyId: w.riverside, categoryId: groceries.id, ...o });
  const ids = (r: { entries: { id: string }[] }) => r.entries.map((e) => e.id);
  return { w, groceries, utilities, mk, ids };
}

describe("search text", () => {
  it("needs every word to match somewhere, case-insensitively", () => {
    const { w, mk, ids } = setup();
    const a = mk({ description: "Electric bill December" });
    const b = mk({ description: "Electric deposit" });
    expect(ids(w.avery.search({ text: "electric december" }))).toEqual([a.id]);
    expect(ids(w.avery.search({ text: "ELECTRIC" })).sort()).toEqual([a.id, b.id].sort());
    expect(ids(w.avery.search({ text: "electric nothing" }))).toEqual([]);
  });

  it("matches Category name, paying Party, source chat, live Note body, Note author, amount and date", () => {
    const { w, utilities, mk, ids } = setup();
    const e = w.as("Casey", "mcp", "Claude").createExpense({ categoryId: utilities.id, payerPartyId: w.hilltop, sourceChat: "December YNAB review", amountCents: 14237, date: "2026-12-12" });
    w.as("Blake").addNote(e.id, "water heater");
    const gone = w.as("Blake").addNote(e.id, "secretword");
    w.as("Blake").deleteNote(gone.id);
    for (const q of ["utilities", "hilltop", "ynab", "heater", "blake", "142.37", "142", "2026-12", "hilltop 142.37 blake"]) {
      expect(ids(w.avery.search({ text: q })), q).toEqual([e.id]);
    }
    expect(ids(w.avery.search({ text: "secretword" }))).toEqual([]);
    expect(ids(w.avery.search({ text: "riverside" }))).toEqual([]);
  });

  it("treats % and _ literally", () => {
    const { w, mk, ids } = setup();
    mk({ description: "100% organic" });
    mk({ description: "plain" });
    expect(ids(w.avery.search({ text: "%" })).length).toBe(1);
    expect(ids(w.avery.search({ text: "_" })).length).toBe(0);
  });
});

describe("search filters, order and paging", () => {
  it("filters by kind, status, flag, source agent, notes, category, schedule, dates", () => {
    const { w, groceries, utilities, mk, ids } = setup();
    const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
    const plain = mk({ date: "2026-01-01" });
    const flagged = mk({ date: "2026-01-02", categoryId: utilities.id });
    w.avery.raiseFlag(flagged.id, "hm");
    const draft = w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-01-03", amountCents: 1000, payerPartyId: w.riverside, categoryId: groceries.id });
    const scheduled = mk({ date: "2026-01-04", scheduleId: sid, dueDate: "2026-01-01" });
    const settlement = w.avery.createSettlement({ date: "2026-01-05", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside });
    const only = (q: Parameters<typeof w.avery.search>[0]) => ids(w.avery.search(q));
    expect(only({ kind: "settlement" })).toEqual([settlement.id]);
    expect(only({ status: "draft" })).toEqual([draft.id]);
    expect(only({ hasOpenFlag: true })).toEqual([flagged.id]);
    expect(only({ hasSourceAgent: true })).toEqual([draft.id]);
    expect(only({ hasNotes: true })).toEqual([flagged.id]);
    expect(only({ categoryId: utilities.id })).toEqual([flagged.id]);
    expect(only({ scheduleId: sid })).toEqual([scheduled.id]);
    expect(only({ dateFrom: "2026-01-02", dateTo: "2026-01-03" })).toEqual([draft.id, flagged.id]);
    expect(only({ hasOpenFlag: false, kind: "expense", dateTo: "2026-01-02" })).toEqual([plain.id]);
  });

  it("hides deleted Entries unless asked", () => {
    const { w, mk, ids } = setup();
    const e = mk();
    w.avery.deleteEntry(e.id);
    expect(ids(w.avery.search({}))).toEqual([]);
    expect(ids(w.avery.search({ includeDeleted: true }))).toEqual([e.id]);
  });

  it("returns newest first and pages with a cursor", () => {
    const { w, mk, ids } = setup();
    const a = mk({ date: "2026-01-01" });
    const b = mk({ date: "2026-01-03" });
    const c = mk({ date: "2026-01-03" });
    const d = mk({ date: "2026-01-02" });
    const p1 = w.avery.search({ limit: 3 });
    expect(ids(p1)).toEqual([c.id, b.id, d.id]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = w.avery.search({ limit: 3, cursor: p1.nextCursor! });
    expect(ids(p2)).toEqual([a.id]);
    expect(p2.nextCursor).toBeNull();
  });

  it("includes imported Entries", () => {
    const { w, groceries, ids } = setup();
    const imported = w.as(null, "import").createExpense({ date: "2019-03-01", amountCents: 500, description: "Old Splitwise row", payerPartyId: w.hilltop, categoryId: groceries.id });
    expect(ids(w.avery.search({ text: "splitwise" }))).toEqual([imported.id]);
  });
});

describe("search words", () => {
  it("ignores $ and , so a typed dollar amount matches", () => {
    const { w, mk, ids } = setup();
    const e = mk({ amountCents: 123450 });
    expect(ids(w.avery.search({ text: "$1,234.50" }))).toEqual([e.id]);
    expect(ids(w.avery.search({ text: "$ ," }))).toEqual([e.id]);
  });

  it("folds case beyond ASCII", () => {
    const { w, mk, ids } = setup();
    const e = mk({ description: "CAFÉ NOIR" });
    mk({ description: "Cafe plain" });
    expect(ids(w.avery.search({ text: "café" }))).toEqual([e.id]);
    expect(ids(w.avery.search({ text: "ÉÉ" }))).toEqual([]);
    expect(ids(w.avery.search({ text: "noir CAFÉ" }))).toEqual([e.id]);
  });
});
