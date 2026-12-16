import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Accounts, Identity } from "../auth";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { householdDb } from "../db/household";
import { handleMcp } from "./server";

/** Large enough for a batch of drafts, small enough that nobody streams a gigabyte at us. */
export const MCP_MAX_BODY_BYTES = 256 * 1024;

export interface McpRouteDeps {
  db: Db;
  config: Pick<Config, "origin">;
  identity: Identity;
  accounts: Accounts;
  now: () => number;
}

/**
 * `/mcp` (docs/spec/mcp-tools.md): stateless streamable HTTP, bearer agent tokens only.
 * It calls `identity.authenticateAgent` and nothing else; it never reads the session
 * cookie, so a browser carrying cookies can never act here.
 */
export function mcpRoutes({ db, config, identity, accounts, now }: McpRouteDeps) {
  const app = new Hono<{ Variables: { agent: NonNullable<ReturnType<Identity["authenticateAgent"]>> } }>();

  // The endpoint is /mcp itself (and /mcp/); nothing beneath it exists, with or without a token, and nothing is cached.
  app.use(async (c, next) => {
    if (c.req.path !== "/mcp" && c.req.path !== "/mcp/") return c.notFound();
    await next();
    c.header("Cache-Control", "no-store");
  });

  app.use(async (c, next) => {
    // Claude's clients send no Origin; a browser page that does, from anywhere but this app, is refused (DNS rebinding).
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== config.origin) return c.json({ code: "not_permitted", message: "Requests must not come from a web page.", details: {} }, 403);
    await next();
  });

  app.use(async (c, next) => {
    const agent = identity.authenticateAgent(c.req.raw);
    if (!agent) {
      c.header("WWW-Authenticate", 'Bearer realm="household-ledger"');
      return c.json({ code: "unauthenticated", message: "Not signed in.", details: {} }, 401);
    }
    c.set("agent", agent);
    await next();
  });
  // Stateless: no stream to open and no session to end.
  app.on(["GET", "DELETE"], "/", (c) => c.json({ code: "not_permitted", message: "POST only.", details: {} }, 405, { Allow: "POST" }));
  app.use(
    bodyLimit({
      maxSize: MCP_MAX_BODY_BYTES,
      onError: (c) => c.json({ code: "payload_too_large", message: "That request is too large.", details: {} }, 413),
    }),
  );
  app.post("/", (c) => {
    const agent = c.get("agent");
    const { person } = agent;
    const hdb = householdDb(db, person.householdId, { channel: "mcp", personId: person.id, agentName: agent.agentName }, { now: () => new Date(now()).toISOString() });
    return handleMcp({ hdb, household: accounts.household(person.householdId)!, you: agent }, c.req.raw);
  });

  return app;
}
