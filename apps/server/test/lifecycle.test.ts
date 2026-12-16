import { describe, expect, it } from "vitest";
import { half, insertSchedule, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

function setup() {
  const w = makeWorld();
  const groceries = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const cleaning = w.avery.createCategory({ name: "Cleaning", shares: { [w.riverside]: half, [w.hilltop]: { rule: "amount", amountCents: 4000 } } });
  const agent = w.as("Casey", "mcp", "Claude");
  const base = { date: "2026-01-04", amountCents: 1001, description: "Stuff", payerPartyId: w.riverside, categoryId: groceries.id };
  const owed = (e: { shares: { partyId: string; owedCents: number }[] }, party: string) => e.shares.find((s) => s.partyId === party)!.owedCents;
  return { w, groceries, cleaning, agent, base, owed };
}

describe("editing an Expense", () => {
  it("re-resolves every Share from its rules when the amount changes", () => {
    const { w, base, owed } = setup();
    const e = w.avery.createExpense(base);
    expect(owed(e, w.hilltop)).toBe(500);
    const edited = w.avery.editEntry(e.id, { amountCents: 2001 });
    expect(owed(edited, w.hilltop)).toBe(1000);
    expect(owed(edited, w.riverside)).toBe(1001);
    expect(edited.shares.find((s) => s.partyId === w.riverside)!.rule).toBe("remainder");
  });

  it("requires Shares or an explicit reapply when the payer changes", () => {
    const { w, base, cleaning, owed } = setup();
    const e = w.avery.createExpense({ ...base, categoryId: cleaning.id, amountCents: 10000 });
    expect(refusal(() => w.avery.editEntry(e.id, { payerPartyId: w.hilltop })).code).toBe("payer_change_needs_shares");
    const given = w.avery.editEntry(e.id, { payerPartyId: w.hilltop, shares: { [w.riverside]: { rule: "amount", amountCents: 100 } } });
    expect(owed(given, w.riverside)).toBe(100);
    const reapplied = w.avery.editEntry(e.id, { payerPartyId: w.riverside, reapplyCategoryDefaults: true });
    expect(owed(reapplied, w.hilltop)).toBe(4000);
  });

  it("leaves Shares alone when only the description changes", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    expect(w.avery.editEntry(e.id, { description: "Renamed" }).shares).toEqual(e.shares);
  });

  it("records before and after, Shares included", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    w.avery.editEntry(e.id, { amountCents: 2001 });
    const edit = w.avery.getHistory({ kind: "entry", id: e.id }).find((h) => h.action === "edit")!;
    const sharesOf = (x: unknown) => (x as { shares: { owedCents: number }[] }).shares.map((s) => s.owedCents).sort();
    expect(sharesOf(edit.before)).toEqual([500, 501]);
    expect(sharesOf(edit.after)).toEqual([1000, 1001]);
  });

  it("refuses Share changes on a Settlement and edits to a deleted Entry", () => {
    const { w, base } = setup();
    const s = w.avery.createSettlement({ date: "2026-01-30", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside });
    expect(refusal(() => w.avery.editEntry(s.id, { shares: {} })).code).toBe("invalid_input");
    expect(w.avery.editEntry(s.id, { amountCents: 250, settlementMethod: "zelle" })).toMatchObject({ amountCents: 250, settlementMethod: "zelle" });
    const e = w.avery.createExpense(base);
    w.avery.deleteEntry(e.id);
    expect(refusal(() => w.avery.editEntry(e.id, { description: "x" })).code).toBe("entry_deleted");
  });
});

describe("Drafts", () => {
  it("lets any Person confirm a Draft, once", () => {
    const { w, base, agent } = setup();
    const d = agent.createExpense(base);
    const c = w.as("Blake").confirmEntry(d.id);
    expect(c).toMatchObject({ status: "confirmed", confirmedByPersonId: w.person("Blake") });
    expect(c.confirmedAt).not.toBeNull();
    expect(refusal(() => w.avery.confirmEntry(d.id)).code).toBe("not_a_draft");
  });

  it("lets an agent edit and discard Drafts but nothing confirmed", () => {
    const { w, base, agent } = setup();
    const d = agent.createExpense(base);
    expect(agent.editEntry(d.id, { description: "Better" }).description).toBe("Better");
    const confirmed = w.avery.createExpense(base);
    for (const act of [
      () => agent.editEntry(confirmed.id, { description: "x" }),
      () => agent.discardEntry(confirmed.id),
      () => agent.deleteEntry(confirmed.id),
      () => agent.restoreEntry(confirmed.id),
      () => agent.unlinkSchedule(confirmed.id),
    ]) expect(refusal(act).code).toBe("not_a_draft");
    expect(agent.discardEntry(d.id).deletedAt).not.toBeNull();
  });

  it("discards Drafts only and a discarded Draft is gone", () => {
    const { w, base, agent } = setup();
    expect(refusal(() => w.avery.discardEntry(w.avery.createExpense(base).id)).code).toBe("not_a_draft");
    const d = agent.createExpense(base);
    w.avery.discardEntry(d.id);
    expect(refusal(() => w.avery.confirmEntry(d.id)).code).toBe("entry_deleted");
    expect(refusal(() => w.avery.restoreEntry(d.id)).code).toBe("not_confirmed");
  });
});

describe("deleting and restoring", () => {
  it("soft-deletes confirmed Entries only, and restores them", () => {
    const { w, base, agent } = setup();
    expect(refusal(() => w.avery.deleteEntry(agent.createExpense(base).id)).code).toBe("not_confirmed");
    const e = w.avery.createExpense(base);
    expect(w.avery.deleteEntry(e.id).deletedAt).not.toBeNull();
    expect(refusal(() => w.avery.deleteEntry(e.id)).code).toBe("entry_deleted");
    expect(w.avery.restoreEntry(e.id).deletedAt).toBeNull();
    expect(refusal(() => w.avery.restoreEntry(e.id)).code).toBe("not_deleted");
    expect(w.avery.getHistory({ kind: "entry", id: e.id }).map((h) => h.action)).toEqual(["create", "delete", "restore"]);
  });

  it("refuses a restore whose YNAB id was taken meanwhile", () => {
    const { w, base } = setup();
    const e = w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    w.avery.deleteEntry(e.id);
    w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    expect(refusal(() => w.avery.restoreEntry(e.id)).code).toBe("duplicate_ynab_transaction");
  });
});

describe("linking to a Schedule", () => {
  it("links and unlinks an Expense, recording link and unlink", () => {
    const { w, base, groceries } = setup();
    const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
    const e = w.avery.createExpense(base);
    const linked = w.avery.linkSchedule(e.id, sid, "2026-01-01");
    expect(linked).toMatchObject({ scheduleId: sid, dueDate: "2026-01-01" });
    expect(w.avery.unlinkSchedule(e.id)).toMatchObject({ scheduleId: null, dueDate: null });
    expect(refusal(() => w.avery.unlinkSchedule(e.id)).code).toBe("not_linked");
    expect(w.avery.getHistory({ kind: "entry", id: e.id }).map((h) => h.action)).toEqual(["create", "link", "unlink"]);
  });

  it("allows one live Entry per (Schedule, Due date) and refuses a Settlement", () => {
    const { w, base, groceries } = setup();
    const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
    const a = w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2026-01-01" });
    const b = w.avery.createExpense(base);
    expect(refusal(() => w.avery.linkSchedule(b.id, sid, "2026-01-01")).code).toBe("schedule_due_taken");
    expect(refusal(() => w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2026-01-01" })).code).toBe("schedule_due_taken");
    expect(refusal(() => w.avery.createExpense({ ...base, dueDate: "2026-01-01" })).code).toBe("invalid_input");
    void a;
    const s = w.avery.createSettlement({ date: "2026-01-30", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside });
    expect(refusal(() => w.avery.linkSchedule(s.id, sid)).code).toBe("wrong_kind");
  });
});

describe("the paying Person", () => {
  it("must belong to the payer Party, on create and edit", () => {
    const { w, base } = setup();
    expect(refusal(() => w.avery.createExpense({ ...base, paidByPersonId: w.person("Casey") })).code).toBe("invalid_input");
    const e = w.avery.createExpense({ ...base, paidByPersonId: w.person("Blake") });
    expect(e.paidByPersonId).toBe(w.person("Blake"));
    expect(refusal(() => w.avery.editEntry(e.id, { paidByPersonId: w.person("Casey") })).code).toBe("invalid_input");
  });

  it("is cleared when the payer changes without a new one, or replaced when given", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense({ ...base, paidByPersonId: w.person("Avery") });
    const cleared = w.avery.editEntry(e.id, { payerPartyId: w.hilltop, reapplyCategoryDefaults: true });
    expect(cleared.paidByPersonId).toBeNull();
    expect(w.avery.editEntry(e.id, { payerPartyId: w.riverside, reapplyCategoryDefaults: true, paidByPersonId: w.person("Blake") }).paidByPersonId).toBe(w.person("Blake"));
    expect(refusal(() => w.avery.editEntry(e.id, { payerPartyId: w.hilltop, reapplyCategoryDefaults: true, paidByPersonId: w.person("Blake") })).code).toBe("invalid_input");
  });
});

describe("inputs that would hit a database check", () => {
  it("treats a blank YNAB id as none", () => {
    const { w, base } = setup();
    const e = w.importer.createExpense({ ...base, ynabTransactionId: "   " });
    expect(e.ynabTransactionId).toBeNull();
    w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    expect(w.importer.editEntry(e.id, { ynabTransactionId: " " }).ynabTransactionId).toBeNull();
    expect(w.importer.createSettlement({ date: "2026-01-30", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside, ynabTransactionId: "" }).ynabTransactionId).toBeNull();
  });

  it("refuses an unknown settlement method as invalid_input", () => {
    const { w } = setup();
    const bad = { date: "2026-01-30", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside };
    expect(refusal(() => w.avery.createSettlement({ ...bad, method: "bitcoin" as never })).code).toBe("invalid_input");
    const s = w.avery.createSettlement(bad);
    expect(refusal(() => w.avery.editEntry(s.id, { settlementMethod: "bitcoin" as never })).code).toBe("invalid_input");
  });
});

describe("History of status changes", () => {
  it("records confirm and discard with actor, channel and before/after", () => {
    const { w, base, agent } = setup();
    const d = agent.createExpense(base);
    const confirmed = w.as("Blake").confirmEntry(d.id);
    const d2 = agent.createExpense(base);
    agent.discardEntry(d2.id);
    const h1 = w.avery.getHistory({ kind: "entry", id: d.id });
    expect(h1[0]).toMatchObject({ action: "create", channel: "mcp", actorPersonId: w.person("Casey") });
    const confirm = h1[1]!;
    expect(confirm).toMatchObject({ action: "confirm", channel: "ui", actorPersonId: w.person("Blake") });
    expect(confirm.before).toMatchObject({ status: "draft", confirmedAt: null });
    expect(confirm.after).toMatchObject({ status: "confirmed", confirmedAt: confirmed.confirmedAt, confirmedByPersonId: w.person("Blake") });
    expect(confirm.before).not.toEqual(confirm.after);
    const discard = w.avery.getHistory({ kind: "entry", id: d2.id })[1]!;
    expect(discard).toMatchObject({ action: "discard", channel: "mcp", actorPersonId: w.person("Casey") });
    expect(discard.before).toMatchObject({ deletedAt: null });
    expect((discard.after as { deletedAt: string }).deletedAt).toBeTruthy();
  });

  it("uses one timestamp for the change and its History row", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    const edited = w.avery.editEntry(e.id, { description: "later" });
    const edit = w.avery.getHistory({ kind: "entry", id: e.id }).find((h) => h.action === "edit")!;
    expect(edit.at).toBe(edited.updatedAt);
  });
});

describe("refusals and no-ops leave nothing behind", () => {
  it("a refused edit changes neither the Entry, its Shares nor History", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    const before = w.avery.getEntry(e.id);
    expect(refusal(() => w.avery.editEntry(e.id, { amountCents: 5000, description: "x", shares: { [w.hilltop]: { rule: "amount", amountCents: 9999 } } })).code).toBe("invalid_shares");
    expect(w.avery.getEntry(e.id)).toEqual(before);
  });

  it("an edit that changes nothing writes no History row and keeps updatedAt", () => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    const same = w.avery.editEntry(e.id, {});
    w.avery.editEntry(e.id, { description: base.description, amountCents: base.amountCents, shares: { [w.hilltop]: half } });
    expect(same.updatedAt).toBe(e.updatedAt);
    expect(w.avery.getEntry(e.id).history.map((h) => h.action)).toEqual(["create"]);
  });
});

describe("restoring over a conflict", () => {
  it("is refused when the Due date was taken meanwhile", () => {
    const { w, base, groceries } = setup();
    const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
    const a = w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2026-01-01" });
    w.avery.deleteEntry(a.id);
    w.avery.createExpense({ ...base, scheduleId: sid, dueDate: "2026-01-01" });
    expect(refusal(() => w.avery.restoreEntry(a.id)).code).toBe("schedule_due_taken");
  });

  it("can override a YNAB duplicate with a reason, recorded in History", () => {
    const { w, base } = setup();
    const e = w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    w.avery.deleteEntry(e.id);
    w.importer.createExpense({ ...base, ynabTransactionId: "y1" });
    const restored = w.avery.restoreEntry(e.id, { duplicateReason: "two charges" });
    expect(restored).toMatchObject({ deletedAt: null, duplicateReason: "two charges" });
    expect(w.avery.getHistory({ kind: "entry", id: e.id }).at(-1)).toMatchObject({ action: "restore", reason: "two charges" });
  });
});

describe("agents and linking", () => {
  it("an agent cannot link a confirmed Entry", () => {
    const { w, base, agent, groceries } = setup();
    const sid = insertSchedule(w.db, w.householdId, w.riverside, groceries.id);
    expect(refusal(() => agent.linkSchedule(w.avery.createExpense(base).id, sid)).code).toBe("not_a_draft");
  });
});
