import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { householdDb } from "../src/db/household";
import { firstPerson, invitedPerson, makeTestApp, secondHousehold, type Browser, type TestApp } from "./harness";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };

/** An MCP client (the SDK's own) talking to the app in-process with a bearer token, as Claude does. */
export async function connect(app: App, token: string) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: (url, init) => Promise.resolve(app.request(String(url), init)),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  /** Calls a tool; a tool error comes back as `{ error: {code, message, details} }`. */
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { type: string; text: string }[])[0]!.text;
    if (!res.isError) return JSON.parse(text);
    // Our tool errors are JSON; the SDK's own input validation is plain text.
    try {
      return { error: JSON.parse(text) };
    } catch {
      return { error: { code: "invalid_params", message: text, details: {} } };
    }
  };
  return { client, call };
}

export const half = { rule: "fraction", numerator: 1, denominator: 2 } as const;

/**
 * Household A (Riverside: Avery; Hilltop: Casey) with a Utilities Category defaulting to halves and an
 * agent token for Avery ("Claude phone"), and Household B (Elm: Drew) with its own token.
 */
export async function mcpWorld() {
  const t = makeTestApp();
  const { browser: avery } = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, avery, t.hilltop, "Casey");
  const averyId = (await (await avery.get("/api/me")).json()).person.id as string;
  const caseyId = (await (await casey.browser.get("/api/me")).json()).person.id as string;
  const ui = householdDb(t.db, t.household.householdId, { channel: "ui", personId: averyId });
  /** Avery's agent: the only channel that may give an Entry a Source (a YNAB transaction id). */
  const agent = householdDb(t.db, t.household.householdId, { channel: "mcp", personId: averyId, agentName: "Claude phone" });
  const utilities = ui.createCategory({ name: "Utilities", shares: { [t.riverside]: half, [t.hilltop]: half } });
  const tokenFor = async (b: Browser, name: string) => (await (await b.post("/api/account/agent-tokens", { name })).json()) as { id: string; token: string };
  const averyToken = await tokenFor(avery, "Claude phone");
  const caseyToken = await tokenFor(casey.browser, "Casey's agent");

  const drew = await secondHousehold(t);
  const drewToken = await tokenFor(drew, "Drew agent");
  const drewId = (await (await drew.get("/api/me")).json()).person.id as string;
  const otherHouseholdId = (await (await drew.get("/api/me")).json()).person.householdId as string;

  const asAvery = await connect(t.app, averyToken.token);
  const asCasey = await connect(t.app, caseyToken.token);
  const asDrew = await connect(t.app, drewToken.token);
  return { t, avery, averyId, caseyId, drewId, otherHouseholdId, ui, agent, utilities, averyToken, caseyToken, drewToken, asAvery, asCasey, asDrew };
}
export type McpWorld = Awaited<ReturnType<typeof mcpWorld>>;

/** A raw JSON-RPC POST to /mcp. */
export const rawMcp = (t: TestApp, headers: Record<string, string> = {}) =>
  t.app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
