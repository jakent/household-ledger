import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

/** GLOSSARY: entries a Person types in by hand have no Source. The service enforces it for every adapter. */
function setup() {
  const w = makeWorld();
  const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const base = { date: "2026-01-04", amountCents: 4237, payerPartyId: w.riverside, categoryId: cat.id };
  const settlement = { date: "2026-01-04", amountCents: 100, payerPartyId: w.hilltop, payeePartyId: w.riverside };
  return { w, base, settlement };
}

const SOURCE_FIELDS = [["sourceChat", "chat"], ["ynabTransactionId", "y1"], ["duplicateReason", "why"]] as const;

describe("Source fields from the UI", () => {
  it.each(SOURCE_FIELDS)("refuses %s on a new Expense as invalid_input", (field, value) => {
    const { w, base } = setup();
    expect(refusal(() => w.avery.createExpense({ ...base, [field]: value })).code).toBe("invalid_input");
    expect(w.avery.search({}).entries).toEqual([]);
  });

  it.each(SOURCE_FIELDS)("refuses %s on a new Settlement as invalid_input", (field, value) => {
    const { w, settlement } = setup();
    expect(refusal(() => w.avery.createSettlement({ ...settlement, [field]: value })).code).toBe("invalid_input");
  });

  it.each(SOURCE_FIELDS)("refuses %s in an edit, and null too", (field, value) => {
    const { w, base } = setup();
    const e = w.avery.createExpense(base);
    expect(refusal(() => w.avery.editEntry(e.id, { [field]: value })).code).toBe("invalid_input");
    if (field !== "duplicateReason") expect(refusal(() => w.avery.editEntry(e.id, { [field]: null })).code).toBe("invalid_input");
  });

  it("allows them from an agent, an import and a restore by the UI", () => {
    const { w, base } = setup();
    const draft = w.as("Casey", "mcp", "Claude").createExpense({ ...base, sourceChat: "chat" });
    expect(draft.sourceChat).toBe("chat");
    const imported = w.as(null, "import").createExpense({ ...base, ynabTransactionId: "y1" });
    w.avery.deleteEntry(imported.id);
    w.as(null, "import").createExpense({ ...base, ynabTransactionId: "y1" });
    expect(w.avery.restoreEntry(imported.id, { duplicateReason: "two charges" }).duplicateReason).toBe("two charges");
  });
});

describe("editDraft", () => {
  it("is refused as not_a_draft for a confirmed Entry, whoever calls it", () => {
    const { w, base } = setup();
    const confirmed = w.avery.createExpense(base);
    expect(refusal(() => w.avery.editDraft(confirmed.id, { amountCents: 1 })).code).toBe("not_a_draft");
    expect(refusal(() => w.avery.editDraft(confirmed.id, {})).code).toBe("not_a_draft");
    expect(w.avery.getEntry(confirmed.id).amountCents).toBe(base.amountCents);
  });

  it("lets the mcp channel change a Draft's Source, and the YNAB rule and duplicate_reason apply", () => {
    const { w, base } = setup();
    const agent = w.as("Casey", "mcp", "Claude");
    const held = agent.createExpense({ ...base, ynabTransactionId: "y1" });
    const draft = agent.createExpense({ ...base, sourceChat: "first" });
    const edited = agent.editDraft(draft.id, { sourceChat: "second", ynabTransactionId: "y2" });
    expect(edited).toMatchObject({ sourceChat: "second", ynabTransactionId: "y2" });
    expect(refusal(() => agent.editDraft(draft.id, { ynabTransactionId: "y1" })).code).toBe("duplicate_ynab_transaction");
    expect(agent.editDraft(draft.id, { ynabTransactionId: "y1", duplicateReason: "two charges" })).toMatchObject({ ynabTransactionId: "y1", duplicateReason: "two charges" });
    expect(agent.editDraft(draft.id, { sourceChat: null, ynabTransactionId: null })).toMatchObject({ sourceChat: null, ynabTransactionId: null, duplicateReason: null });
    expect(held.ynabTransactionId).toBe("y1");
  });

  it.each(SOURCE_FIELDS)("refuses %s from the UI on a Draft as invalid_input", (field, value) => {
    const { w, base } = setup();
    const draft = w.as("Casey", "mcp", "Claude").createExpense(base);
    expect(refusal(() => w.avery.editDraft(draft.id, { [field]: value })).code).toBe("invalid_input");
  });
});
