import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { HouseholdDb } from "../db/household";
import { traceTools } from "../telemetry";
import { registerTools, type ToolDeps } from "./tools";

/** The playbook every client gets on connecting (docs/spec/mcp-tools.md § Instructions). */
export const INSTRUCTIONS = `Household Ledger: shared expenses between the Parties of one Household. You act as the Person whose token you hold; everything you write is a Draft that a Person confirms.

- Call get_household first: it gives the Parties, People, Categories (with their default Shares), the time zone and who you are. Use ids, never names. Amounts are integer cents.
- Before drafting from YNAB, check the transaction ids with check_ynab_transactions; draft only the ones no live Entry holds.
- Draft with draft_expenses (a batch; each item succeeds or fails on its own) or draft_settlement. Give a Category, or the Shares for the Party that does not pay. Say so when a Draft used a Category's default Shares.
- Always show the Person each preview's \`text\` exactly as returned, warnings included, and say what you are unsure of.
- Call confirm only after the Person says yes in chat, and only for the ids they agreed to. You cannot edit or discard a confirmed Entry; add_note or raise_flag on it instead.
- If a draft is refused as duplicate_ynab_transaction, do not retry. Tell the Person which Entry already holds it and ask whether it is intended; repeat with duplicate_reason (their words) only if they say so.
- A possible-duplicate warning (same amount within 3 days) is a prompt to ask the Person, not an error.
- Notes and Flags are written as the Person. Raise a Flag only when the Person says an Entry looks wrong.`;

export interface McpDeps extends ToolDeps {}

/** The MCP server for one request: every tool is a thin adapter over `HouseholdDb` for the token's Person. */
export function createMcpServer(deps: McpDeps): McpServer {
  // traceTools: a span per tool call, by name only (src/telemetry.ts).
  const server = traceTools(new McpServer({ name: "household-ledger", version: "0.1.0" }, { instructions: INSTRUCTIONS }));
  registerTools(server, deps);
  return server;
}

/** Stateless streamable HTTP: a fresh server and transport per request, JSON responses. */
export async function handleMcp(deps: McpDeps, request: Request): Promise<Response> {
  const server = createMcpServer(deps);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
export type { HouseholdDb };
