import { describe, expect, it } from "vitest";
import { mcpWorld, type McpWorld } from "./mcp-harness";

const electric = (w: McpWorld, over: Record<string, unknown> = {}) => ({
  date: "2026-12-12",
  amount_cents: 14237,
  description: "Electric",
  payer_party_id: w.t.riverside,
  paid_by_person_id: w.averyId,
  category_id: w.utilities.id,
  source_chat: "December YNAB review",
  ...over,
});

describe("draft_expenses", () => {
  it("drafts an Expense from the Category default and returns the preview and the Balance after", async () => {
    const w = await mcpWorld();
    const res = await w.asAvery.call("draft_expenses", { items: [electric(w, { ynab_transaction_id: "ynab-1" })] });
    const [item] = res.items;
    expect(item.ok).toBe(true);
    expect(item.preview.text).toBe(
      [
        `Draft ${item.entry_id}: Electric $142.37, paid by Riverside (Avery), Utilities, 2026-12-12`,
        "  Hilltop owes $71.18 (1/2, Utilities default)",
        '  Source: Claude phone · "December YNAB review" · YNAB ynab-1',
        "  Balance: Hilltop and Riverside are square → Hilltop owes Riverside $71.18 after confirm",
        "  ⚠ Shares come from the Utilities default",
      ].join("\n"),
    );
    expect(item.preview.warnings).toEqual([{ code: "category_default_used", category_id: w.utilities.id, category: "Utilities" }]);
    const owed = { debtor_party_id: w.t.hilltop, creditor_party_id: w.t.riverside, cents: 7118, text: "Hilltop owes Riverside $71.18", you_owe_cents: -7118, you_text: "Hilltop owes you (Riverside) $71.18" };
    expect(item.preview.balance).toEqual({ now: [], after: [owed] });
    expect(item.preview.entry).toMatchObject({ id: item.entry_id, status: "draft", amount_cents: 14237, payer_party_id: w.t.riverside, category_id: w.utilities.id });
    expect(res.balance.after).toEqual(item.preview.balance.after);

    const entry = await w.asAvery.call("get_entry", { entry_id: item.entry_id });
    expect(entry).toMatchObject({ status: "draft", created_channel: "mcp", source_agent: "Claude phone", created_by_person_id: w.averyId });
    // Drafts do not move the Balance until confirmed.
    expect((await w.asAvery.call("get_balance")).pairs).toEqual([]);
  });

  it("succeeds and fails per item, and the combined Balance counts only the good ones", async () => {
    const w = await mcpWorld();
    const res = await w.asAvery.call("draft_expenses", {
      items: [electric(w), electric(w, { description: "Mystery", category_id: undefined }), electric(w, { amount_cents: 10000, description: "Gas", date: "2026-12-01" })],
    });
    expect(res.items.map((i: any) => i.ok)).toEqual([true, false, true]);
    expect(res.items[1]).toMatchObject({ index: 1, error: { code: "no_shares_and_no_category", message: expect.any(String) } });
    expect(res.balance.after[0].cents).toBe(7118 + 5000);
  });

  it("takes explicit Shares as fractions or exact amounts", async () => {
    const w = await mcpWorld();
    const res = await w.asAvery.call("draft_expenses", {
      items: [
        electric(w, { category_id: undefined, shares: [{ party_id: w.t.hilltop, fraction: "1/3" }] }),
        electric(w, { category_id: undefined, shares: [{ party_id: w.t.hilltop, amount_cents: 5000 }] }),
        electric(w, { category_id: undefined, shares: [{ party_id: w.t.hilltop, fraction: "one third" }] }),
      ],
    });
    expect(res.items[0].preview.text).toContain("Hilltop owes $47.45 (1/3)");
    expect(res.items[0].preview.text).not.toContain("default");
    expect(res.items[1].preview.text).toContain("Hilltop owes $50.00 (exact)");
    expect(res.items[2].error.code).toBe("invalid_shares");
  });

  it("refuses a YNAB transaction a live Entry already holds, naming it, and accepts it with a duplicate_reason", async () => {
    const w = await mcpWorld();
    const first = await w.asAvery.call("draft_expenses", { items: [electric(w, { ynab_transaction_id: "ynab-9" })] });
    const heldBy = first.items[0].entry_id;
    const refused = await w.asAvery.call("draft_expenses", { items: [electric(w, { ynab_transaction_id: "ynab-9" })] });
    expect(refused.items[0].error.code).toBe("duplicate_ynab_transaction");
    expect(refused.items[0].error.details.entry.id).toBe(heldBy);
    expect(refused.items[0].error.message).toContain(heldBy);
    expect(refused.balance.after).toEqual([]);

    const forced = await w.asAvery.call("draft_expenses", { items: [electric(w, { ynab_transaction_id: "ynab-9", duplicate_reason: "Two real bills the same day" })] });
    expect(forced.items[0].ok).toBe(true);
    expect((await w.asAvery.call("get_entry", { entry_id: forced.items[0].entry_id })).duplicate_reason).toBe("Two real bills the same day");
  });

  it("warns of a near-duplicate and of a linked Schedule with its Due date", async () => {
    const w = await mcpWorld();
    const schedule = w.ui.createSchedule({ description: "Power", amountCents: 14237, payerPartyId: w.t.riverside, categoryId: w.utilities.id, dayOfMonth: 12, firstDueDate: "2026-12-12" });
    const earlier = await w.asAvery.call("draft_expenses", { items: [electric(w, { date: "2026-12-11" })] });
    const res = await w.asAvery.call("draft_expenses", { items: [electric(w, { schedule_id: schedule.id, due_date: "2026-12-12" })] });
    const text = res.items[0].preview.text as string;
    expect(text).toContain('⚠ Linked to Schedule "Power", Due date 2026-12-12');
    expect(text).toContain(`⚠ Possible duplicate: ${earlier.items[0].entry_id} Electric $142.37 on 2026-12-11`);
  });

  it("still previews a Draft whose linked Schedule was deleted since", async () => {
    const w = await mcpWorld();
    const schedule = w.ui.createSchedule({ description: "Power", amountCents: 14237, payerPartyId: w.t.riverside, categoryId: w.utilities.id, dayOfMonth: 12, firstDueDate: "2026-12-12" });
    const id = await draftOf(w, { schedule_id: schedule.id, due_date: "2026-12-12" });
    w.ui.deleteSchedule(schedule.id);
    const res = await w.asAvery.call("edit_draft", { entry_id: id, amount_cents: 15000 });
    expect(res.error).toBeUndefined();
    expect(res.preview.text).toContain('⚠ Linked to Schedule "Power", Due date 2026-12-12');
  });

  it("rejects an empty batch and ids from another Household as not_found", async () => {
    const w = await mcpWorld();
    expect(await w.asAvery.call("draft_expenses", { items: [] })).toHaveProperty("error");
    const res = await w.asDrew.call("draft_expenses", { items: [electric(w)] });
    expect(res.items[0].error.code).toBe("not_found");
  });
});

const draftOf = async (w: McpWorld, over: Record<string, unknown> = {}) => (await w.asAvery.call("draft_expenses", { items: [electric(w, over)] })).items[0].entry_id as string;

describe("edit_draft is atomic", () => {
  it("refuses a due_date without a schedule_id and changes nothing", async () => {
    const w = await mcpWorld();
    const id = await draftOf(w);
    const res = await w.asAvery.call("edit_draft", { entry_id: id, amount_cents: 1000, due_date: "2026-12-12" });
    expect(res.error.code).toBe("invalid_input");
    const entry = await w.asAvery.call("get_entry", { entry_id: id });
    expect(entry.amount_cents).toBe(14237);
    expect(entry.history).toHaveLength(1);
  });

  it("refuses an unknown schedule_id as not_found and keeps the field edits out", async () => {
    const w = await mcpWorld();
    const id = await draftOf(w);
    const res = await w.asAvery.call("edit_draft", { entry_id: id, amount_cents: 1000, schedule_id: "NOSUCH" });
    expect(res.error.code).toBe("not_found");
    const entry = await w.asAvery.call("get_entry", { entry_id: id });
    expect(entry.amount_cents).toBe(14237);
    expect(entry.history).toHaveLength(1);
  });

  it("refuses a confirmed Entry as not_a_draft, even with nothing to change", async () => {
    const w = await mcpWorld();
    const confirmed = w.ui.createExpense({ date: "2026-12-01", amountCents: 20000, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    expect((await w.asAvery.call("edit_draft", { entry_id: confirmed.id })).error.code).toBe("not_a_draft");
    expect((await w.asAvery.call("edit_draft", { entry_id: confirmed.id, amount_cents: 1 })).error.code).toBe("not_a_draft");
  });
});

describe("edit_draft changes a Draft's Source", () => {
  const entryOf = (w: McpWorld, id: string) => w.asAvery.call("get_entry", { entry_id: id });

  it("sets source_chat and ynab_transaction_id, and null clears them", async () => {
    const w = await mcpWorld();
    const id = await draftOf(w);
    const res = await w.asAvery.call("edit_draft", { entry_id: id, source_chat: "Another chat", ynab_transaction_id: "ynab-5" });
    expect(res.error).toBeUndefined();
    expect(await entryOf(w, id)).toMatchObject({ source_chat: "Another chat", ynab_transaction_id: "ynab-5" });
    await w.asAvery.call("edit_draft", { entry_id: id, source_chat: null, ynab_transaction_id: null });
    expect(await entryOf(w, id)).toMatchObject({ source_chat: null, ynab_transaction_id: null });
  });

  it("refuses a YNAB transaction another Entry holds, unless duplicate_reason says it is intended", async () => {
    const w = await mcpWorld();
    const held = await draftOf(w, { ynab_transaction_id: "ynab-7" });
    const id = await draftOf(w);
    const refused = await w.asAvery.call("edit_draft", { entry_id: id, ynab_transaction_id: "ynab-7" });
    expect(refused.error.code).toBe("duplicate_ynab_transaction");
    expect(refused.error.details.entry.id).toBe(held);
    expect((await entryOf(w, id)).ynab_transaction_id).toBeNull();
    const forced = await w.asAvery.call("edit_draft", { entry_id: id, ynab_transaction_id: "ynab-7", duplicate_reason: "Two real bills the same day" });
    expect(forced.error).toBeUndefined();
    expect(await entryOf(w, id)).toMatchObject({ ynab_transaction_id: "ynab-7", duplicate_reason: "Two real bills the same day" });
  });
});

describe("the Balance from the caller's side", () => {
  it("tells the other Party's agent what they owe, in the Draft's previews and the combined Balance", async () => {
    const w = await mcpWorld();
    const res = await w.asCasey.call("draft_expenses", { items: [electric(w, { paid_by_person_id: undefined })] });
    const owed = { debtor_party_id: w.t.hilltop, creditor_party_id: w.t.riverside, cents: 7118, text: "Hilltop owes Riverside $71.18", you_owe_cents: 7118, you_text: "You (Hilltop) owe Riverside $71.18" };
    expect(res.items[0].preview.balance.after).toEqual([owed]);
    expect(res.balance.after).toEqual([owed]);
  });
});

describe("previews", () => {
  it("keep an archived Category's name and its default label", async () => {
    const w = await mcpWorld();
    const id = await draftOf(w);
    w.ui.archiveCategory(w.utilities.id);
    const res = await w.asAvery.call("edit_draft", { entry_id: id, description: "Electric, December" });
    expect(res.preview.text).toContain("paid by Riverside (Avery), Utilities, 2026-12-12");
    expect(res.preview.text).toContain("Hilltop owes $71.18 (1/2, Utilities default)");
    expect(res.preview.warnings.map((x: any) => x.code)).toContain("category_default_used");
  });

  it("show a Settlement's description", async () => {
    const w = await mcpWorld();
    const res = await w.asAvery.call("draft_settlement", { date: "2026-12-12", amount_cents: 5000, payer_party_id: w.t.hilltop, payee_party_id: w.t.riverside, description: "December rent" });
    expect(res.preview.text.split("\n")[0]).toBe(`Draft ${res.entry_id}: Settlement $50.00 "December rent", Hilltop paid Riverside, 2026-12-12`);
  });
});

describe("a Draft that was created is never reported as failed", () => {
  /** A confirmed Entry with a negative Share: the Balance cannot be derived, so no Draft preview can be built. */
  const breakBalance = (w: McpWorld) => {
    const e = w.ui.createExpense({ date: "2026-12-01", amountCents: 20000, payerPartyId: w.t.riverside, categoryId: w.utilities.id });
    w.t.db.$client.pragma("ignore_check_constraints = 1");
    w.t.db.$client.exec(`update share set owed_cents = -1 where entry_id = '${e.id}' and owed_cents > 0`);
    w.t.db.$client.pragma("ignore_check_constraints = 0");
  };
  const drafts = async (w: McpWorld) => (await w.asAvery.call("search_entries", { status: "draft" })).entries;

  it("draft_expenses: ok with its entry_id, a preview_error, and no combined Balance", async () => {
    const w = await mcpWorld();
    breakBalance(w);
    const res = await w.asAvery.call("draft_expenses", { items: [electric(w)] });
    const [item] = res.items;
    expect(item).toMatchObject({ index: 0, ok: true, entry_id: expect.any(String), preview_error: { code: "internal" } });
    expect(item.preview).toBeUndefined();
    expect(item.error).toBeUndefined();
    expect(res.balance).toBeNull();
    expect(res.balance_error).toMatchObject({ code: "internal" });
    expect((await drafts(w)).map((e: any) => e.id)).toEqual([item.entry_id]);
  });

  it("draft_settlement and edit_draft the same", async () => {
    const w = await mcpWorld();
    const id = await draftOf(w);
    breakBalance(w);
    const settled = await w.asAvery.call("draft_settlement", { date: "2026-12-12", amount_cents: 5000, payer_party_id: w.t.hilltop, payee_party_id: w.t.riverside });
    expect(settled).toMatchObject({ entry_id: expect.any(String), preview_error: { code: "internal" } });
    expect(settled.preview).toBeUndefined();
    const edited = await w.asAvery.call("edit_draft", { entry_id: id, amount_cents: 1000 });
    expect(edited).toMatchObject({ entry_id: id, preview_error: { code: "internal" } });
    expect((await w.asAvery.call("get_entry", { entry_id: id })).amount_cents).toBe(1000);
  });

  it("confirm: the confirmations stand when the Balance cannot be read", async () => {
    const w = await mcpWorld();
    const id = await draftOf(w);
    breakBalance(w);
    const res = await w.asAvery.call("confirm", { entry_ids: [id] });
    expect(res.results[0]).toMatchObject({ ok: true });
    expect(res.balance).toBeNull();
    expect(res.balance_error).toMatchObject({ code: "internal" });
    expect((await w.asAvery.call("get_entry", { entry_id: id })).status).toBe("confirmed");
  });
});
