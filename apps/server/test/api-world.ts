import { householdDb } from "../src/db/household";
import { firstPerson, invitedPerson, makeTestApp, personId, type Browser, type TestApp } from "./harness";

export const half = { rule: "fraction", numerator: 1, denominator: 2 } as const;

/** Avery (Riverside) and Casey (Hilltop) signed in, with a Groceries Category splitting 50/50. */
export async function ledgerWorld() {
  const t = makeTestApp();
  const a = await firstPerson(t, "Avery");
  const c = await invitedPerson(t, a.browser, t.hilltop, "Casey");
  const avery = a.browser;
  const casey = c.browser;
  const averyId = await personId(avery);
  const caseyId = await personId(casey);
  const groceries = await (await avery.post("/api/categories", { name: "Groceries", shares: { [t.riverside]: half, [t.hilltop]: half } })).json();
  const expense = async (b: Browser = avery, over: Record<string, unknown> = {}) => {
    const res = await b.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 8437, description: "Market", payerPartyId: t.riverside, categoryId: groceries.id, ...over });
    if (res.status !== 201) throw new Error(`expense failed: ${res.status} ${await res.text()}`);
    return res.json() as Promise<{ id: string } & Record<string, any>>;
  };
  /** A Draft, written the way Avery's agent writes one: over the mcp channel. */
  const draft = (over: Record<string, unknown> = {}) => {
    const hdb = householdDb(t.db, t.household.householdId, { personId: averyId, channel: "mcp", agentName: "Claude" });
    return hdb.createExpense({ date: "2026-12-02", amountCents: 5000, description: "From agent", payerPartyId: t.riverside, categoryId: groceries.id, ...over });
  };
  /** A Schedule, made straight through the service: its routes are not part of this API yet. */
  const schedule = () =>
    householdDb(t.db, t.household.householdId, { personId: averyId, channel: "ui" }).createSchedule({
      description: "Rent", amountCents: 100000, payerPartyId: t.riverside, categoryId: groceries.id, dayOfMonth: 10, firstDueDate: "2027-01-10",
    });
  return { t, avery, casey, averyId, caseyId, groceries, expense, draft, schedule };
}
export type LedgerWorld = Awaited<ReturnType<typeof ledgerWorld>>;
export type { TestApp };
