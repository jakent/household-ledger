import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import * as t from "../src/db/schema";
import { runOperator } from "../src/operator";
import { half, makeOtherHousehold, makeWorld } from "./fixtures";
import { testEnv } from "./harness";
import { refusal } from "./helpers";

// Made-up Expenses standing in for the Splitwise history.
function setup() {
  const w = makeWorld();
  w.setToday("2026-03-15");
  const cat = w.avery.createCategory({ name: "Bills", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const sched = w.avery.createSchedule({ description: "Internet", amountCents: 8000, payerPartyId: w.riverside, categoryId: cat.id, dayOfMonth: 1, firstDueDate: "2026-04-01", shares: { [w.hilltop]: half } });
  const row = (date: string, description: string, amountCents: number) => ({
    kind: "expense" as const, date, description, amountCents, payerPartyId: w.riverside,
    shares: { [w.hilltop]: { rule: "amount" as const, amountCents: amountCents / 2 } }, sourceImport: "{}",
  });
  w.importer.importEntries([
    row("2026-01-02", "Fiber INTERNET bill", 7000),
    row("2026-02-02", "internet", 7500),
    row("2026-02-05", "Groceries", 3000),
    { kind: "settlement" as const, date: "2026-02-06", description: "Internet settle", amountCents: 500, payerPartyId: w.hilltop, payeePartyId: w.riverside, sourceImport: "{}" },
  ]);
  const config = loadConfig(testEnv);
  const op = (...argv: string[]) => runOperator(argv, { db: w.db, config });
  const linked = () => w.db.select().from(t.entry).all().filter((e) => e.scheduleId === sched.id);
  return { w, sched, op, linked, row };
}

describe("operator link-schedule", () => {
  it("a dry run reports count, total and dates, and writes nothing", () => {
    const { sched, op, linked } = setup();
    const out = op("link-schedule", sched.id, "--description", "Internet");
    expect(out).toMatch(/2 Expenses/);
    expect(out).toMatch(/\$145\.00/);
    expect(out).toMatch(/2026-01-02 to 2026-02-02/);
    expect(out).toMatch(/Dry run.*nothing written/i);
    expect(linked()).toEqual([]);
  });

  it("--commit links without a Due date, records History, and counts toward paid so far; Settlements never match", () => {
    const { w, sched, op, linked } = setup();
    expect(op("link-schedule", sched.id, "--description", "internet", "--commit")).toMatch(/Linked 2 Expenses/);
    const rows = linked();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.dueDate === null && r.kind === "expense")).toBe(true);
    const view = w.avery.getSchedule(sched.id);
    expect(view.paidSoFarCents).toBe(14500);
    expect(view.next?.dueDate).toBe("2026-04-01");
    const h = w.importer.getHistory({ kind: "entry", id: rows[0]!.id });
    expect(h.map((x) => x.action)).toEqual(["create", "link"]);
    expect(h[1]).toMatchObject({ channel: "import", actorPersonId: null });
  });

  it("re-running links nothing new; already-linked Expenses are skipped and counted", () => {
    const { sched, op, linked } = setup();
    op("link-schedule", sched.id, "--description", "Internet", "--commit");
    const again = op("link-schedule", sched.id, "--description", "Internet", "--commit");
    expect(again).toMatch(/Linked 0 Expenses/);
    expect(again).toMatch(/2 already linked/);
    expect(linked()).toHaveLength(2);
  });

  it("matching nothing is not an error", () => {
    const { sched, op } = setup();
    expect(op("link-schedule", sched.id, "--description", "nothing like this", "--commit")).toMatch(/0 Expenses/);
  });

  it("skips Expenses that are deleted or not imported", () => {
    const { w, sched, op, linked } = setup();
    const hand = w.avery.createExpense({ date: "2026-03-01", amountCents: 900, description: "Internet extra", payerPartyId: w.riverside, shares: { [w.hilltop]: half } });
    const gone = w.db.select().from(t.entry).all().find((e) => e.description === "internet")!;
    w.avery.deleteEntry(gone.id);
    op("link-schedule", sched.id, "--description", "Internet", "--commit");
    expect(linked().map((e) => e.id)).not.toContain(hand.id);
    expect(linked().map((e) => e.id)).not.toContain(gone.id);
    expect(linked()).toHaveLength(1);
  });

  it("refuses an unknown, deleted or another Household's Schedule with not_found", () => {
    const { w, sched, op } = setup();
    expect(refusal(() => op("link-schedule", "nope", "--description", "x")).code).toBe("not_found");
    w.avery.deleteSchedule(sched.id);
    expect(refusal(() => op("link-schedule", sched.id, "--description", "x")).code).toBe("not_found");
    const other = makeOtherHousehold(w.db);
    const theirs = other.hdb.createSchedule({ description: "Internet", amountCents: 100, payerPartyId: other.elm, categoryId: other.category.id, dayOfMonth: 1, firstDueDate: "2026-04-01", shares: { [other.oak]: half } });
    expect(refusal(() => w.importer.linkImportedToSchedule(theirs.id, "Internet")).code).toBe("not_found");
  });

  it("needs an id and --description", () => {
    const { sched, op } = setup();
    expect(refusal(() => op("link-schedule")).code).toBe("invalid_input");
    expect(refusal(() => op("link-schedule", sched.id)).code).toBe("invalid_input");
    expect(refusal(() => op("link-schedule", sched.id, "--description", "  ")).code).toBe("invalid_input");
  });

  it("only the import actor may do it", () => {
    const { w, sched } = setup();
    expect(refusal(() => w.avery.linkImportedToSchedule(sched.id, "Internet")).code).toBe("not_permitted");
  });

  it("the link rules for other channels are unchanged", () => {
    const { w, sched } = setup();
    const hand = w.avery.createExpense({ date: "2026-03-01", amountCents: 900, description: "x", payerPartyId: w.riverside, shares: { [w.hilltop]: half } });
    expect(refusal(() => w.as("Avery", "mcp", "bot").linkSchedule(hand.id, sched.id)).code).toBe("not_a_draft");
    expect(w.avery.linkSchedule(hand.id, sched.id).scheduleId).toBe(sched.id);
  });

  it("undo-import still works after linking, and removes the link History too", () => {
    const { w, sched, op } = setup();
    op("link-schedule", sched.id, "--description", "Internet", "--commit");
    expect(op("undo-import")).toMatch(/4/);
    expect(w.db.select().from(t.entry).all()).toEqual([]);
    expect(w.db.select().from(t.history).all().filter((h) => h.subjectKind === "entry")).toEqual([]);
    expect(w.avery.getSchedule(sched.id).paidSoFarCents).toBe(0);
  });
});
