import { type HouseholdWithCategories, CategoryListQuery, CategoryPatch, DisplayPreferencesPatch, NewCategory } from "@hl/shared";
import { Hono, type Context } from "hono";
import type { Env } from "../app";
import type { Accounts } from "../auth";
import { parseBody, parseQuery } from "./input";

/** The Household, the caller's display preferences and Categories. Mounted behind the session check. */
export function householdRoutes(accounts: Accounts) {
  const r = new Hono<Env>();
  const person = (c: Context<Env>) => c.get("session")!.person;
  const hdb = (c: Context<Env>) => c.get("hdb")!;

  r.get("/household", (c) => {
    const household: HouseholdWithCategories = { ...accounts.household(person(c).householdId)!, categories: hdb(c).listCategories() };
    return c.json(household);
  });

  r.get("/me/preferences", (c) => c.json(accounts.displayPreferences(person(c).id)));
  r.patch("/me/preferences", async (c) => c.json(accounts.setDisplayPreferences(person(c).id, await parseBody(c, DisplayPreferencesPatch))));

  r.get("/categories", (c) => c.json(hdb(c).listCategories(parseQuery(c, CategoryListQuery))));
  r.post("/categories", async (c) => c.json(hdb(c).createCategory(await parseBody(c, NewCategory)), 201));
  r.patch("/categories/:id", async (c) => c.json(hdb(c).editCategory(c.req.param("id"), await parseBody(c, CategoryPatch))));
  r.post("/categories/:id/archive", (c) => c.json(hdb(c).archiveCategory(c.req.param("id"))));
  r.post("/categories/:id/unarchive", (c) => c.json(hdb(c).unarchiveCategory(c.req.param("id"))));
  return r;
}
