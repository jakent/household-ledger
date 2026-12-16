import { EntrySearchQuery, NewEntry } from "@hl/shared";
import { Hono, type Context } from "hono";
import type { Env } from "../app";
import { parseBody, parseQuery } from "./input";

/** Entries, Notes, Flags and the Balance: thin adapters over `householdDb`. Mounted behind the session check. */
export function ledgerRoutes() {
  const r = new Hono<Env>();
  const hdb = (c: Context<Env>) => c.get("hdb")!;

  r.get("/entries", (c) => c.json(hdb(c).search(parseQuery(c, EntrySearchQuery))));
  r.post("/entries", async (c) => {
    const { kind, ...input } = await parseBody(c, NewEntry);
    return c.json(kind === "expense" ? hdb(c).createExpense(input as never) : hdb(c).createSettlement(input as never), 201);
  });
  r.get("/entries/:id", (c) => c.json(hdb(c).getEntry(c.req.param("id"))));
  return r;
}
