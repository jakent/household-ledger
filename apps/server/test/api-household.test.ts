import { describe, expect, it } from "vitest";
import { firstPerson, invitedPerson, makeTestApp } from "./harness";

async function world() {
  const t = makeTestApp();
  const avery = await firstPerson(t, "Avery");
  const casey = await invitedPerson(t, avery.browser, t.hilltop, "Casey");
  return { t, avery: avery.browser, casey: casey.browser };
}
const half = { rule: "fraction", numerator: 1, denominator: 2 };

describe("GET /api/me", () => {
  it("names the caller's Person and Party, and the Household's time zone", async () => {
    const { t, avery } = await world();
    const me = await (await avery.get("/api/me")).json();
    expect(me.person).toMatchObject({ displayName: "Avery", partyId: t.riverside });
    expect(me.household).toMatchObject({ name: "Test Household", timeZone: "America/New_York" });
  });
});

describe("GET /api/household", () => {
  it("lists Parties with their People, the time zone, and the Categories with default Shares", async () => {
    const { t, avery } = await world();
    const cat = await (await avery.post("/api/categories", { name: "Groceries", shares: { [t.riverside]: half, [t.hilltop]: half } })).json();
    const h = await (await avery.get("/api/household")).json();
    expect(h).toMatchObject({ name: "Test Household", timeZone: "America/New_York" });
    expect(h.parties.map((p: { name: string; people: { displayName: string }[] }) => [p.name, p.people.map((x) => x.displayName)])).toEqual([["Hilltop", ["Casey"]], ["Riverside", ["Avery"]]]);
    expect(h.categories).toEqual([cat]);
  });

  it("leaves archived Categories to GET /api/categories?includeArchived", async () => {
    const { t, avery } = await world();
    const cat = await (await avery.post("/api/categories", { name: "Old", shares: { [t.riverside]: half, [t.hilltop]: half } })).json();
    await avery.post(`/api/categories/${cat.id}/archive`);
    expect((await (await avery.get("/api/household")).json()).categories).toEqual([]);
  });
});

describe("display preferences", () => {
  it("start at the defaults", async () => {
    const { avery } = await world();
    expect(await (await avery.get("/api/me/preferences")).json()).toEqual({ textSize: 0, bold: false, highContrast: false });
  });

  it("change one at a time, per Person", async () => {
    const { avery, casey } = await world();
    const res = await avery.patch("/api/me/preferences", { textSize: 3 });
    expect(await res.json()).toEqual({ textSize: 3, bold: false, highContrast: false });
    await avery.patch("/api/me/preferences", { bold: true, highContrast: true });
    expect(await (await avery.get("/api/me/preferences")).json()).toEqual({ textSize: 3, bold: true, highContrast: true });
    expect(await (await casey.get("/api/me/preferences")).json()).toEqual({ textSize: 0, bold: false, highContrast: false });
  });

  it.each([{ textSize: 4 }, { textSize: -1 }, { textSize: 1.5 }, { bold: "yes" }, { colour: "red" }])("refuses %j", async (body) => {
    const { avery } = await world();
    const res = await avery.patch("/api/me/preferences", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });
});
