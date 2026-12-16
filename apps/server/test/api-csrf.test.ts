import { describe, expect, it } from "vitest";
import { ledgerWorld } from "./api-world";

describe("the Origin check covers the ledger routes", () => {
  const evil = "https://evil.example";
  it.each([
    ["POST", (id: string) => ({ path: "/api/entries", json: { kind: "expense", date: "2026-12-01", amountCents: 1, payerPartyId: "x", description: id } })],
    ["PATCH", (id: string) => ({ path: `/api/entries/${id}`, json: { description: "pwned" } })],
    ["PUT", (id: string) => ({ path: `/api/entries/${id}/schedule`, json: { scheduleId: "x" } })],
    ["DELETE", (id: string) => ({ path: `/api/entries/${id}`, json: undefined })],
  ])("a cross-site or originless %s is 403 not_permitted and changes nothing", async (method, make) => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    const { path, json } = make(e.id);
    for (const origin of [evil, null]) {
      const res = await avery.fetch(path, { method, json, origin });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "not_permitted" });
    }
    const after = await (await avery.get(`/api/entries/${e.id}`)).json();
    expect(after).toMatchObject({ description: "Market", deletedAt: null, scheduleId: null });
    expect((await (await avery.get("/api/entries")).json()).entries).toHaveLength(1);
  });
});
