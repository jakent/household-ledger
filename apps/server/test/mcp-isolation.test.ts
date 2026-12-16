import { describe, expect, it } from "vitest";
import { mcpWorld, type McpWorld } from "./mcp-harness";

/**
 * Household isolation over MCP (docs/spec/auth.md § Rules the code enforces).
 *
 * Every registered tool needs an entry in CASES: a function that calls it with a
 * token of a second Household (Drew), aimed at the first Household's ids, and checks
 * it is `not_found` (or empty) and changed nothing. Adding a tool without a case
 * fails "every tool has an isolation case".
 */
interface World extends McpWorld {
  otherPartyId: string;
  otherPayee: string;
  a: { draftId: string; confirmedId: string; noteId: string; scheduleId: string; ynabId: string };
}

async function world(): Promise<Omit<World, "otherPartyId" | "otherPayee">> {
  const w = await mcpWorld();
  const confirmed = w.ui.confirmEntry(w.agent.createExpense({ date: "2026-12-01", amountCents: 20000, description: "Secret electric", payerPartyId: w.t.riverside, categoryId: w.utilities.id, ynabTransactionId: "a-ynab" }).id);
  const noteId = w.ui.addNote(confirmed.id, "private note").id;
  const scheduleId = w.ui.createSchedule({ description: "Secret rent", amountCents: 100000, payerPartyId: w.t.riverside, categoryId: w.utilities.id, dayOfMonth: 1, firstDueDate: "2027-01-01" }).id;
  const drafted = await w.asAvery.call("draft_expenses", { items: [{ date: "2026-12-05", amount_cents: 999, description: "Secret draft", payer_party_id: w.t.riverside, category_id: w.utilities.id }] });
  return { ...w, a: { draftId: drafted.items[0].entry_id, confirmedId: confirmed.id, noteId, scheduleId, ynabId: "a-ynab" } };
}

const SECRET = /Secret|private note|Riverside|Hilltop|Avery|Casey|Utilities/;
const noLeak = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(SECRET);
const notFound = (res: any) => {
  expect(res.error?.code).toBe("not_found");
  noLeak(res);
};
/** Household A as its own Person sees it: nothing the intruder did is there. */
const untouched = async (w: World) => {
  const all = (await w.asAvery.call("search_entries", { include_deleted: true })).entries;
  expect(all.map((e: any) => [e.id, e.status, e.amount_cents, e.deleted_at]).sort()).toEqual(
    [[w.a.confirmedId, "confirmed", 20000, null], [w.a.draftId, "draft", 999, null]].sort(),
  );
  const entry = await w.asAvery.call("get_entry", { entry_id: w.a.confirmedId });
  expect(entry.notes).toHaveLength(1);
  expect(entry.notes[0].body).toBe("private note");
  expect(entry.flags).toEqual([]);
};

const item = (w: World, over: Record<string, unknown> = {}) => ({ date: "2026-12-12", amount_cents: 1000, payer_party_id: w.t.riverside, category_id: w.utilities.id, ...over });

const CASES: Record<string, (w: World) => Promise<void>> = {
  get_household: async (w) => {
    const h = await w.asDrew.call("get_household");
    noLeak(h);
    expect(h.categories).toEqual([]);
    expect(h.parties.map((p: any) => p.name).sort()).toEqual(["Elm", "Oak"]);
  },
  get_balance: async (w) => {
    const b = await w.asDrew.call("get_balance");
    expect(b).toMatchObject({ pairs: [], draft_count: 0, open_flag_count: 0 });
    noLeak(b);
  },
  search_entries: async (w) => {
    for (const args of [{}, { query: "Secret" }, { category_id: w.utilities.id }, { schedule_id: w.a.scheduleId }, { status: "draft" }]) {
      const r = await w.asDrew.call("search_entries", args);
      expect(r.entries).toEqual([]);
    }
  },
  get_entry: async (w) => {
    notFound(await w.asDrew.call("get_entry", { entry_id: w.a.confirmedId }));
    notFound(await w.asDrew.call("get_entry", { entry_id: w.a.draftId }));
  },
  list_schedules: async (w) => {
    expect(await w.asDrew.call("list_schedules")).toEqual({ schedules: [] });
  },
  check_ynab_transactions: async (w) => {
    expect((await w.asDrew.call("check_ynab_transactions", { ids: [w.a.ynabId] })).results).toEqual([{ ynab_transaction_id: w.a.ynabId, entry: null }]);
  },
  draft_expenses: async (w) => {
    const res = await w.asDrew.call("draft_expenses", {
      items: [
        item(w), // A's payer Party and Category
        item(w, { payer_party_id: w.otherPartyId, category_id: w.utilities.id }), // own payer, A's Category
        item(w, { payer_party_id: w.otherPartyId, category_id: undefined, shares: [{ party_id: w.t.hilltop, fraction: "1/2" }] }), // A's Party in Shares
        item(w, { payer_party_id: w.otherPartyId, category_id: undefined, shares: [{ party_id: w.otherPayee, fraction: "1/2" }], schedule_id: w.a.scheduleId, due_date: "2027-01-01" }),
        item(w, { payer_party_id: w.otherPartyId, category_id: undefined, shares: [{ party_id: w.otherPayee, fraction: "1/2" }], paid_by_person_id: w.averyId }),
      ],
    });
    for (const i of res.items) notFound(i);
    expect(res.balance.after).toEqual([]);
    await untouched(w);
  },
  draft_settlement: async (w) => {
    notFound(await w.asDrew.call("draft_settlement", { date: "2026-12-12", amount_cents: 100, payer_party_id: w.t.hilltop, payee_party_id: w.t.riverside }));
    notFound(await w.asDrew.call("draft_settlement", { date: "2026-12-12", amount_cents: 100, payer_party_id: w.otherPartyId, payee_party_id: w.t.riverside }));
    await untouched(w);
  },
  edit_draft: async (w) => {
    notFound(await w.asDrew.call("edit_draft", { entry_id: w.a.draftId, amount_cents: 1 }));
    notFound(await w.asDrew.call("edit_draft", { entry_id: w.a.draftId, schedule_id: null }));

    // The intruder's own Drafts, edited to point at Household A's Parties, Category, People and Schedule.
    const own = (await w.asDrew.call("draft_expenses", { items: [item(w, { payer_party_id: w.otherPartyId, category_id: undefined, shares: [{ party_id: w.otherPayee, fraction: "1/2" }] })] })).items[0].entry_id;
    const ownSettlement = (await w.asDrew.call("draft_settlement", { date: "2026-12-12", amount_cents: 100, payer_party_id: w.otherPartyId, payee_party_id: w.otherPayee })).entry_id;
    const aims = [
      { category_id: w.utilities.id },
      { payer_party_id: w.t.riverside, reapply_category_defaults: false, shares: [{ party_id: w.otherPartyId, fraction: "1/2" }] },
      { shares: [{ party_id: w.t.hilltop, fraction: "1/2" }] },
      { paid_by_person_id: w.averyId },
      { schedule_id: w.a.scheduleId, due_date: "2027-01-01" },
      { amount_cents: 5, schedule_id: w.a.scheduleId },
    ];
    for (const aim of aims) notFound(await w.asDrew.call("edit_draft", { entry_id: own, ...aim }));
    notFound(await w.asDrew.call("edit_draft", { entry_id: ownSettlement, payee_party_id: w.t.riverside }));
    notFound(await w.asDrew.call("edit_draft", { entry_id: ownSettlement, amount_cents: 5, payee_party_id: w.t.riverside }));
    // Nothing of those edits was kept, not even the amount that came with a refused reference.
    expect((await w.asDrew.call("get_entry", { entry_id: own })).amount_cents).toBe(1000);
    expect((await w.asDrew.call("get_entry", { entry_id: ownSettlement })).amount_cents).toBe(100);
    await untouched(w);
  },
  discard: async (w) => {
    const r = await w.asDrew.call("discard", { entry_ids: [w.a.draftId, w.a.confirmedId] });
    for (const x of r.results) notFound(x);
    await untouched(w);
  },
  confirm: async (w) => {
    const r = await w.asDrew.call("confirm", { entry_ids: [w.a.draftId] });
    notFound(r.results[0]);
    expect(r.balance.pairs).toEqual([]);
    await untouched(w);
  },
  add_note: async (w) => {
    notFound(await w.asDrew.call("add_note", { entry_id: w.a.confirmedId, body: "sneaky" }));
    await untouched(w);
  },
  edit_note: async (w) => {
    notFound(await w.asDrew.call("edit_note", { note_id: w.a.noteId, body: "sneaky" }));
    await untouched(w);
  },
  delete_note: async (w) => {
    notFound(await w.asDrew.call("delete_note", { note_id: w.a.noteId }));
    await untouched(w);
  },
  raise_flag: async (w) => {
    notFound(await w.asDrew.call("raise_flag", { entry_id: w.a.confirmedId, note: "sneaky" }));
    await untouched(w);
  },
  resolve_flag: async (w) => {
    await w.asCasey.call("raise_flag", { entry_id: w.a.confirmedId, note: "wrong amount" });
    notFound(await w.asDrew.call("resolve_flag", { entry_id: w.a.confirmedId }));
    expect((await w.asAvery.call("get_balance")).open_flag_count).toBe(1);
  },
};

describe("Household isolation over MCP", () => {
  it("every tool has an isolation case", async () => {
    const w = await mcpWorld();
    const tools = (await w.asAvery.client.listTools()).tools.map((t) => t.name).sort();
    expect(tools.filter((t) => !(t in CASES))).toEqual([]);
    expect(Object.keys(CASES).filter((c) => !tools.includes(c))).toEqual([]);
  });

  it.each(Object.keys(CASES))("%s, with a token of another Household", async (tool) => {
    const w = await world();
    const hh = (await w.asDrew.call("get_household")).parties;
    await CASES[tool]!({ ...w, otherPartyId: hh.find((p: any) => p.name === "Elm").id, otherPayee: hh.find((p: any) => p.name === "Oak").id } as never);
  });
});
