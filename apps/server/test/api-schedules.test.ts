import { describe, expect, it } from "vitest";
import { half, ledgerWorld } from "./api-world";

const rent = (w: Awaited<ReturnType<typeof ledgerWorld>>, over: Record<string, unknown> = {}) => ({
  description: "Rent", amountCents: 100000, payerPartyId: w.t.riverside, categoryId: w.groceries.id, dayOfMonth: 10, firstDueDate: "2027-01-10", ...over,
});

describe("POST /api/schedules", () => {
  it("creates a Schedule, Shares from the Category, and returns the view", async () => {
    const w = await ledgerWorld();
    const res = await w.avery.post("/api/schedules", rent(w));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      description: "Rent", amountCents: 100000, dayOfMonth: 10, firstDueDate: "2027-01-10", end: { kind: "none" }, pausedAt: null, skips: [],
      shares: { [w.t.hilltop]: half }, ended: false, paidSoFarCents: 0, blockedReason: null, expenses: [], next: { dueDate: "2027-01-10", amountCents: 100000 },
    });
  });

  it("takes an end condition of each kind", async () => {
    const w = await ledgerWorld();
    for (const end of [{ kind: "count", count: 12 }, { kind: "date", date: "2027-12-10" }, { kind: "total", totalCents: 500000 }]) {
      const res = await w.avery.post("/api/schedules", rent(w, { end }));
      expect(res.status).toBe(201);
      expect((await res.json()).end).toEqual(end);
    }
  });

  it.each([
    ["an unknown field", { householdId: "x" }],
    ["a day of 29", { dayOfMonth: 29 }],
    ["a day of 0", { dayOfMonth: 0 }],
    ["a fractional amount", { amountCents: 1.5 }],
    ["a zero amount", { amountCents: 0 }],
    ["an impossible date", { firstDueDate: "2027-02-30" }],
    ["an unknown end kind", { end: { kind: "forever" } }],
    ["a count of zero", { end: { kind: "count", count: 0 } }],
    ["a total of zero", { end: { kind: "total", totalCents: 0 } }],
    ["an end with a stray field", { end: { kind: "none", count: 3 } }],
    ["a missing Category", { categoryId: undefined }],
  ])("refuses %s as 400 invalid_input", async (_n, over) => {
    const w = await ledgerWorld();
    const res = await w.avery.post("/api/schedules", rent(w, over));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });

  it.each([
    ["a day above 28", { dayOfMonth: 29 }, "dayOfMonth"],
    ["a count above 1,200", { end: { kind: "count", count: 1201 } }, "end.count"],
    ["a total that is not a number", { end: { kind: "total", totalCents: "100" } }, "end.totalCents"],
    ["a description of spaces", { description: "   " }, "description"],
    ["a description over 200 characters", { description: "x".repeat(201) }, "description"],
    ["an amount that is not an integer", { amountCents: 1.5 }, "amountCents"],
    ["a total that is not an integer", { end: { kind: "total", totalCents: 100.5 } }, "end.totalCents"],
  ])("names the field at fault for %s", async (_n, over, field) => {
    const w = await ledgerWorld();
    const res = await w.avery.post("/api/schedules", rent(w, over));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input", details: { fields: [field] } });
  });

  it("is 400 invalid_due_date when the first Due date is off its day", async () => {
    const w = await ledgerWorld();
    const res = await w.avery.post("/api/schedules", rent(w, { firstDueDate: "2027-01-11" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_due_date" });
  });
});

describe("GET /api/schedules", () => {
  it("lists live Schedules, oldest first, without History", async () => {
    const w = await ledgerWorld();
    const a = await (await w.avery.post("/api/schedules", rent(w))).json();
    const b = await (await w.avery.post("/api/schedules", rent(w, { description: "Internet", dayOfMonth: 5, firstDueDate: "2027-01-05" }))).json();
    const gone = await (await w.avery.post("/api/schedules", rent(w, { description: "Old" }))).json();
    await w.avery.delete(`/api/schedules/${gone.id}`);
    const list = await (await w.avery.get("/api/schedules")).json();
    expect(list.map((s: { id: string }) => s.id)).toEqual([a.id, b.id]);
    expect(list[0]).not.toHaveProperty("history");
  });
});

describe("GET /api/schedules/:id", () => {
  it("returns the Schedule with derived values, linked Expenses and History", async () => {
    const w = await ledgerWorld();
    const s = await (await w.avery.post("/api/schedules", rent(w, { end: { kind: "total", totalCents: 300000 } }))).json();
    const linked = await w.expense(w.avery, { scheduleId: s.id, dueDate: "2027-01-10", amountCents: 100000 });
    const detail = await (await w.avery.get(`/api/schedules/${s.id}`)).json();
    expect(detail).toMatchObject({ id: s.id, paidSoFarCents: 100000, ended: false, blockedReason: null, next: { dueDate: "2027-02-10" } });
    expect(detail.expenses.map((e: { id: string }) => e.id)).toEqual([linked.id]);
    expect(detail.history).toEqual([expect.objectContaining({ action: "create", channel: "ui" })]);
  });

  it("lists the upcoming postings, leaving out a month a Draft holds", async () => {
    const w = await ledgerWorld();
    const s = await (await w.avery.post("/api/schedules", rent(w, { firstDueDate: "2026-12-10", dayOfMonth: 10 }))).json();
    await w.expense(w.avery, { scheduleId: s.id, dueDate: "2026-12-10", amountCents: 100000 });
    const detail = await (await w.avery.get(`/api/schedules/${s.id}`)).json();
    expect(detail.upcoming).toHaveLength(6);
    expect(detail.upcoming[0]).toEqual({ dueDate: "2027-01-10", amountCents: 100000 });
    expect(detail.upcoming[0]).toEqual(detail.next);
    expect(detail.upcoming.map((p: { dueDate: string }) => p.dueDate)).not.toContain("2026-12-10");
  });

  it("is 404 for an unknown id and for a deleted Schedule", async () => {
    const w = await ledgerWorld();
    expect((await w.avery.get("/api/schedules/nope")).status).toBe(404);
    const s = await (await w.avery.post("/api/schedules", rent(w))).json();
    await w.avery.delete(`/api/schedules/${s.id}`);
    expect((await w.avery.get(`/api/schedules/${s.id}`)).status).toBe(404);
  });
});

async function made(over: Record<string, unknown> = {}) {
  const w = await ledgerWorld();
  const s = await (await w.avery.post("/api/schedules", rent(w, over))).json();
  return { w, s, url: `/api/schedules/${s.id}` };
}

describe("PATCH /api/schedules/:id", () => {
  it("changes only the fields given and records an edit in History", async () => {
    const { w, s, url } = await made();
    const res = await w.avery.patch(url, { description: "Rent (new lease)", amountCents: 110000, end: { kind: "count", count: 6 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: s.id, description: "Rent (new lease)", amountCents: 110000, dayOfMonth: 10, end: { kind: "count", count: 6 } });
    const detail = await (await w.avery.get(url)).json();
    expect(detail.history.map((h: { action: string }) => h.action)).toEqual(["create", "edit"]);
  });

  it("needs Shares with a payer change, as 400 payer_change_needs_shares", async () => {
    const { w, url } = await made();
    const res = await w.avery.patch(url, { payerPartyId: w.t.hilltop });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "payer_change_needs_shares" });
    const ok = await w.avery.patch(url, { payerPartyId: w.t.hilltop, shares: { [w.t.riverside]: half } });
    expect(ok.status).toBe(200);
  });

  it.each([
    ["an unknown field", { firstDueDate: "2027-02-10" }],
    ["a day of 29", { dayOfMonth: 29 }],
    ["an empty description", { description: "  " }],
    ["a count of zero", { end: { kind: "count", count: 0 } }],
  ])("refuses %s as 400 invalid_input", async (_n, patch) => {
    const { w, url } = await made();
    const res = await w.avery.patch(url, patch);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
  });

  it("names the field at fault: a description of 201 characters, a day of 29", async () => {
    const { w, url } = await made();
    expect(await (await w.avery.patch(url, { description: "x".repeat(201) })).json()).toMatchObject({ details: { fields: ["description"] } });
    expect(await (await w.avery.patch(url, { dayOfMonth: 29 })).json()).toMatchObject({ details: { fields: ["dayOfMonth"] } });
  });

  it("is 404 for an unknown Schedule", async () => {
    const { w } = await made();
    expect((await w.avery.patch("/api/schedules/nope", { description: "x" })).status).toBe(404);
  });
});

describe("pause and resume", () => {
  it("pauses and resumes, and repeating either changes nothing", async () => {
    const { w, url } = await made();
    const paused = await w.avery.post(`${url}/pause`);
    expect(paused.status).toBe(200);
    const view = await paused.json();
    expect(view).toMatchObject({ next: null });
    expect(view.pausedAt).toEqual(expect.any(String));
    await w.avery.post(`${url}/pause`);
    const resumed = await (await w.avery.post(`${url}/resume`)).json();
    expect(resumed).toMatchObject({ pausedAt: null, next: { dueDate: "2027-01-10" } });
    await w.avery.post(`${url}/resume`);
    expect((await (await w.avery.get(url)).json()).history.map((h: { action: string }) => h.action)).toEqual(["create", "pause", "resume"]);
  });

  it("is 404 for an unknown Schedule", async () => {
    const { w } = await made();
    expect((await w.avery.post("/api/schedules/nope/pause")).status).toBe(404);
    expect((await w.avery.post("/api/schedules/nope/resume")).status).toBe(404);
  });
});

describe("skip and unskip a Due date", () => {
  it("skips a Due date, moving next on, and puts it back", async () => {
    const { w, url } = await made();
    const skipped = await w.avery.post(`${url}/skip`, { dueDate: "2027-01-10" });
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toMatchObject({ skips: ["2027-01-10"], next: { dueDate: "2027-02-10" } });
    const back = await (await w.avery.post(`${url}/unskip`, { dueDate: "2027-01-10" })).json();
    expect(back).toMatchObject({ skips: [], next: { dueDate: "2027-01-10" } });
  });

  it("refuses a date that is not a Due date as 400 invalid_due_date, and a bad body as invalid_input", async () => {
    const { w, url } = await made();
    const off = await w.avery.post(`${url}/skip`, { dueDate: "2027-01-11" });
    expect(off.status).toBe(400);
    expect(await off.json()).toMatchObject({ code: "invalid_due_date" });
    expect((await w.avery.post(`${url}/skip`, {})).status).toBe(400);
    for (const body of [{ dueDate: 5 }, { dueDate: "2027-01-10", extra: 1 }]) {
      const res = await w.avery.post(`${url}/skip`, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "invalid_input" });
    }
    expect((await w.avery.post(`${url}/unskip`, { dueDate: "2027-01-10", extra: 1 })).status).toBe(400);
  });

  it("names dueDate when the date is not written YYYY-MM-DD", async () => {
    const { w, url } = await made();
    for (const verb of ["skip", "unskip"]) {
      const res = await w.avery.post(`${url}/${verb}`, { dueDate: "2027-1-10" });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "invalid_input", details: { fields: ["dueDate"] } });
    }
  });

  it("is 409 schedule_due_taken for a month a linked Expense already holds", async () => {
    const { w, s, url } = await made();
    await w.expense(w.avery, { scheduleId: s.id, dueDate: "2027-01-10" });
    const res = await w.avery.post(`${url}/skip`, { dueDate: "2027-01-10" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "schedule_due_taken" });
  });

  it("is 404 for an unknown Schedule", async () => {
    const { w } = await made();
    expect((await w.avery.post("/api/schedules/nope/skip", { dueDate: "2027-01-10" })).status).toBe(404);
    expect((await w.avery.post("/api/schedules/nope/unskip", { dueDate: "2027-01-10" })).status).toBe(404);
  });
});

describe("DELETE /api/schedules/:id", () => {
  it("soft deletes: the Schedule goes, the Expenses it holds stay linked", async () => {
    const { w, s, url } = await made();
    const e = await w.expense(w.avery, { scheduleId: s.id, dueDate: "2027-01-10" });
    const res = await w.avery.delete(url);
    expect(res.status).toBe(200);
    expect((await res.json()).deletedAt).toEqual(expect.any(String));
    expect((await w.avery.get(url)).status).toBe(404);
    expect((await (await w.avery.get(`/api/entries/${e.id}`)).json()).scheduleId).toBe(s.id);
  });

  it("is 404 for an unknown Schedule", async () => {
    const { w } = await made();
    expect((await w.avery.delete("/api/schedules/nope")).status).toBe(404);
  });
});

describe("POST /api/schedules with ids that do not exist", () => {
  it("answers an id that matches no Category, Party or Share payer as 404", async () => {
    const { w } = await made();
    expect((await w.avery.post("/api/schedules", rent(w, { categoryId: "nope" }))).status).toBe(404);
    expect((await w.avery.post("/api/schedules", rent(w, { payerPartyId: "nope" }))).status).toBe(404);
    expect((await w.avery.post("/api/schedules", rent(w, { shares: { nope: half } }))).status).toBe(404);
  });
});
