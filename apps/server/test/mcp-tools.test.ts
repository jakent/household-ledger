import { describe, expect, it } from "vitest";
import { mcpWorld } from "./mcp-harness";

const READS = ["get_household", "get_balance", "search_entries", "get_entry", "list_schedules", "check_ynab_transactions"];
const WRITES = ["draft_expenses", "draft_settlement", "edit_draft", "discard", "confirm", "add_note", "edit_note", "delete_note", "raise_flag", "resolve_flag"];

describe("the tool list", () => {
  it("has exactly the spec's tools, reads marked read-only and writes not", async () => {
    const w = await mcpWorld();
    const { tools } = await w.asAvery.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READS, ...WRITES].sort());
    for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(READS.includes(t.name));
    for (const t of tools) expect(t.description, t.name).toBeTruthy();
  });

  it("marks only confirm and discard destructive", async () => {
    const w = await mcpWorld();
    const { tools } = await w.asAvery.client.listTools();
    for (const t of tools.filter((t) => WRITES.includes(t.name))) expect(t.annotations?.destructiveHint, t.name).toBe(["confirm", "discard"].includes(t.name));
    for (const t of tools.filter((t) => READS.includes(t.name))) expect(t.annotations?.destructiveHint, t.name).toBeUndefined();
  });

  it("takes no acting-as argument and no names where ids belong", async () => {
    const w = await mcpWorld();
    const { tools } = await w.asAvery.client.listTools();
    const props = JSON.stringify(tools.map((t) => t.inputSchema));
    expect(props).not.toMatch(/acting_as|as_person|person_name|party_name|category_name/);
  });
});

describe("errors", () => {
  it("are tool errors with the stable code, a message and details", async () => {
    const w = await mcpWorld();
    const res = await w.asAvery.client.callTool({ name: "get_entry", arguments: { entry_id: "NOPE" } });
    expect(res.isError).toBe(true);
    expect(JSON.parse((res.content as any)[0].text)).toEqual({ code: "not_found", message: expect.stringContaining("NOPE"), details: { what: "Entry", id: "NOPE" } });
  });

  it("report anything that is not a refusal as a bare internal error", async () => {
    const w = await mcpWorld();
    w.t.db.$client.exec("alter table entry rename to entry_moved");
    const res = await w.asAvery.client.callTool({ name: "get_entry", arguments: { entry_id: "X" } });
    expect(res.isError).toBe(true);
    const text = (res.content as any)[0].text as string;
    expect(JSON.parse(text)).toEqual({ code: "internal", message: "Something went wrong.", details: {} });
    expect(text).not.toMatch(/sqlite|table|entry|no such/i);
  });

  it("report malformed input as a tool error, not a crash", async () => {
    const w = await mcpWorld();
    expect((await w.asAvery.call("draft_expenses", { items: [{ date: "2026-12-12" }] })).error).toBeTruthy();
    expect((await w.asAvery.call("get_entry", {})).error).toBeTruthy();
  });
});

describe("limits", () => {
  const w = mcpWorld();
  const item = async () => {
    const world = await w;
    return { date: "2026-12-12", amount_cents: 1000, payer_party_id: world.t.riverside, category_id: world.utilities.id };
  };

  it("take a batch of 50 and refuse 51, for drafts, discard and confirm", async () => {
    const world = await w;
    const one = await item();
    const ok = await world.asAvery.call("draft_expenses", { items: Array.from({ length: 50 }, () => ({ ...one, payer_party_id: "NOSUCH" })) });
    expect(ok.items).toHaveLength(50);
    expect((await world.asAvery.call("draft_expenses", { items: Array.from({ length: 51 }, () => one) })).error).toBeTruthy();
    for (const tool of ["discard", "confirm"]) {
      const ids = (n: number) => Array.from({ length: n }, (_, i) => `NOSUCH${i}`);
      expect((await world.asAvery.call(tool, { entry_ids: ids(50) })).results, tool).toHaveLength(50);
      expect((await world.asAvery.call(tool, { entry_ids: ids(51) })).error, tool).toBeTruthy();
    }
  });

  it("take 500 YNAB ids to check and refuse 501", async () => {
    const world = await w;
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `y-${i}`);
    expect((await world.asAvery.call("check_ynab_transactions", { ids: ids(500) })).results).toHaveLength(500);
    expect((await world.asAvery.call("check_ynab_transactions", { ids: ids(501) })).error).toBeTruthy();
  });

  it("cap free text: description 200, source_chat 500, duplicate_reason 500, Notes 2,000", async () => {
    const world = await w;
    const one = await item();
    const long = (n: number) => "x".repeat(n);
    const tooLong = async (tool: string, args: Record<string, unknown>) => expect((await world.asAvery.call(tool, args)).error?.code, `${tool} ${Object.keys(args).join()}`).toBe("invalid_params");
    const settlement = { date: "2026-12-12", amount_cents: 100, payer_party_id: world.t.hilltop, payee_party_id: world.t.riverside };

    await tooLong("draft_expenses", { items: [{ ...one, description: long(201) }] });
    await tooLong("draft_expenses", { items: [{ ...one, source_chat: long(501) }] });
    await tooLong("draft_expenses", { items: [{ ...one, duplicate_reason: long(501) }] });
    await tooLong("draft_settlement", { ...settlement, description: long(201) });
    await tooLong("draft_settlement", { ...settlement, source_chat: long(501) });
    await tooLong("draft_settlement", { ...settlement, duplicate_reason: long(501) });
    await tooLong("edit_draft", { entry_id: "X", description: long(201) });
    await tooLong("edit_draft", { entry_id: "X", source_chat: long(501) });
    await tooLong("edit_draft", { entry_id: "X", duplicate_reason: long(501) });
    await tooLong("add_note", { entry_id: "X", body: long(2001) });
    await tooLong("edit_note", { note_id: "X", body: long(2001) });
    await tooLong("raise_flag", { entry_id: "X", note: long(2001) });
    await tooLong("resolve_flag", { entry_id: "X", note: long(2001) });

    // Exactly at the cap is accepted.
    const drafted = await world.asAvery.call("draft_expenses", { items: [{ ...one, description: long(200), source_chat: long(500) }] });
    expect(drafted.items[0].ok).toBe(true);
    const note = await world.asAvery.call("add_note", { entry_id: drafted.items[0].entry_id, body: long(2000) });
    expect(note.body).toHaveLength(2000);
  });
});
