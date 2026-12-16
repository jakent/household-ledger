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
    expect(item.preview.balance).toEqual({ now: [], after: [{ debtor_party_id: w.t.hilltop, creditor_party_id: w.t.riverside, cents: 7118, text: "Hilltop owes Riverside $71.18" }] });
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

  it("rejects an empty batch and ids from another Household as not_found", async () => {
    const w = await mcpWorld();
    expect(await w.asAvery.call("draft_expenses", { items: [] })).toHaveProperty("error");
    const res = await w.asDrew.call("draft_expenses", { items: [electric(w)] });
    expect(res.items[0].error.code).toBe("not_found");
  });
});
