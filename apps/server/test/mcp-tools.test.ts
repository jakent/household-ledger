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
