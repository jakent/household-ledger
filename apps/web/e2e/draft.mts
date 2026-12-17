/**
 * Seed helper for the e2e suite: an agent writes a Draft into the running
 * server's database, as the MCP tool would (the MCP route is its own slice).
 * Usage: tsx e2e/draft.mts <database> <person> <agent> <description> <cents> <category>
 */
import { resolve } from "node:path";
import { openDb } from "../../server/src/db/client";
import { householdDb } from "../../server/src/db/household";

const [path, personName, agentName, description, cents, categoryName] = process.argv.slice(2) as [string, string, string, string, string, string];
const db = openDb(path, resolve(import.meta.dirname, "../../server/drizzle"));
const sql = db.$client;
const person = sql.prepare("select id, household_id as h, party_id as p from person where display_name = ?").get(personName) as { id: string; h: string; p: string };
const category = sql.prepare("select id from category where household_id = ? and name = ?").get(person.h, categoryName) as { id: string };
const agent = householdDb(db, person.h, { personId: person.id, channel: "mcp", agentName });
const draft = agent.createExpense({ date: new Date().toISOString().slice(0, 10), description, amountCents: Number(cents), payerPartyId: person.p, paidByPersonId: person.id, categoryId: category.id });
console.log(draft.id);
sql.close();
