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
    const e = w.avery.createExpense({ ...base, ynabTransactionId: "y1" });
    w.avery.deleteEntry(e.id);
    w.avery.createExpense({ ...base, ynabTransactionId: "y1" });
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
