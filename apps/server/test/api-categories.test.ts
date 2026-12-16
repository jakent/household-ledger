import { describe, expect, it } from "vitest";
import { firstPerson, invitedPerson, makeTestApp } from "./harness";

const half = { rule: "fraction", numerator: 1, denominator: 2 };

async function world() {
  const t = makeTestApp();
  const { browser } = await firstPerson(t, "Avery");
  const shares = { [t.riverside]: half, [t.hilltop]: { rule: "amount", amountCents: 4000 } };
  return { t, browser, shares };
}

describe("Categories over HTTP", () => {
  it("creates a Category with default Shares and lists it", async () => {
    const { browser, shares } = await world();
    const res = await browser.post("/api/categories", { name: "  Groceries ", shares });
    expect(res.status).toBe(201);
    const cat = await res.json();
    expect(cat).toMatchObject({ name: "Groceries", archivedAt: null, shares });
    expect(await (await browser.get("/api/categories")).json()).toEqual([cat]);
  });

  it("edits the name and the default Shares", async () => {
    const { t, browser, shares } = await world();
    const cat = await (await browser.post("/api/categories", { name: "Groceries", shares })).json();
    const edited = await (await browser.patch(`/api/categories/${cat.id}`, { name: "Food", shares: { [t.riverside]: half, [t.hilltop]: half } })).json();
    expect(edited).toMatchObject({ name: "Food", shares: { [t.hilltop]: half } });
  });

  it("archives and unarchives; the list hides archived ones unless asked", async () => {
    const { browser, shares } = await world();
    const cat = await (await browser.post("/api/categories", { name: "Old", shares })).json();
    const archived = await (await browser.post(`/api/categories/${cat.id}/archive`)).json();
    expect(archived.archivedAt).toEqual(expect.any(String));
    expect(await (await browser.get("/api/categories")).json()).toEqual([]);
    expect(await (await browser.get("/api/categories?includeArchived=true")).json()).toHaveLength(1);
    expect((await (await browser.post(`/api/categories/${cat.id}/unarchive`)).json()).archivedAt).toBeNull();
    expect(await (await browser.get("/api/categories")).json()).toHaveLength(1);
  });

  it("answers a service refusal with its status: Shares missing a Party is 400 invalid_shares", async () => {
    const { t, browser } = await world();
    const res = await browser.post("/api/categories", { name: "Bad", shares: { [t.riverside]: half } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_shares" });
  });

  it("a Category that does not exist is 404", async () => {
    const { browser } = await world();
    expect((await browser.patch("/api/categories/nope", { name: "x" })).status).toBe(404);
    expect((await browser.post("/api/categories/nope/archive")).status).toBe(404);
  });

  it.each([
    ["no name", { shares: {} }],
    ["an empty name", { name: "  ", shares: {} }],
    ["a rule that is neither fraction nor amount", { name: "x", shares: { a: { rule: "all" } } }],
    ["a fractional amount", { name: "x", shares: { a: { rule: "amount", amountCents: 10.5 } } }],
    ["an unknown field", { name: "x", shares: {}, colour: "red" }],
  ])("refuses a new Category with %s", async (_n, body) => {
    const { browser } = await world();
    const res = await browser.post("/api/categories", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });

  it("refuses an edit with an unknown field or an empty patch", async () => {
    const { browser, shares } = await world();
    const cat = await (await browser.post("/api/categories", { name: "Groceries", shares })).json();
    expect((await browser.patch(`/api/categories/${cat.id}`, { archivedAt: null })).status).toBe(400);
    expect((await browser.patch(`/api/categories/${cat.id}`, { name: 5 })).status).toBe(400);
  });

  it("Categories are shared by the Household's People", async () => {
    const { t, browser, shares } = await world();
    const casey = await invitedPerson(t, browser, t.hilltop, "Casey");
    const cat = await (await browser.post("/api/categories", { name: "Groceries", shares })).json();
    expect(await (await casey.browser.get("/api/categories")).json()).toEqual([cat]);
  });
});
