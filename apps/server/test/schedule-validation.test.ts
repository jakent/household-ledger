import { describe, expect, it } from "vitest";
import * as t from "../src/db/schema";
import { half, makeOtherHousehold, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

function setup() {
  const w = makeWorld();
  w.setToday("2026-03-15");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const base = { description: "Rent", amountCents: 120000, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 1, firstDueDate: "2026-02-01" };
  const s = w.avery.createSchedule(base);
  const actions = () => w.avery.getHistory({ kind: "schedule", id: s.id }).map((h) => h.action);
  return { w, rent, base, s, actions };
}

describe("validation never reaches the database", () => {
  it("create refuses bad description, amount, day, end and unknown ids with a LedgerError", () => {
    const { w, base } = setup();
    const code = (patch: object) => refusal(() => w.avery.createSchedule({ ...base, ...patch })).code;
    for (const day of [29, 30, 31, -1, 1.5, Number.NaN]) expect(code({ dayOfMonth: day })).toBe("invalid_input");
    for (const amountCents of [0, -5, 1.5]) expect(code({ amountCents })).toBe("invalid_input");
    expect(code({ end: { kind: "weekly" } })).toBe("invalid_input");
    expect(code({ end: { kind: "count", count: 1.5 } })).toBe("invalid_input");
    expect(code({ end: { kind: "total", totalCents: -1 } })).toBe("invalid_input");
  });

  it("edit refuses the same, as invalid_input", () => {
    const { w, s } = setup();
    const code = (patch: object) => refusal(() => w.avery.editSchedule(s.id, patch)).code;
    expect(code({ description: "   " })).toBe("invalid_input");
    for (const dayOfMonth of [0, 29, 31, 2.5]) expect(code({ dayOfMonth })).toBe("invalid_input");
    for (const amountCents of [0, -1, 0.5]) expect(code({ amountCents })).toBe("invalid_input");
    expect(code({ end: { kind: "count", count: 0 } })).toBe("invalid_input");
    expect(code({ end: { kind: "total", totalCents: 0 } })).toBe("invalid_input");
    expect(code({ end: { kind: "date", date: "2026-02-30" } })).toBe("invalid_input");
    expect(code({ end: { kind: "never" } })).toBe("invalid_input");
    expect(code({ payerPartyId: "nope" })).toBe("not_found");
    expect(code({ categoryId: "nope" })).toBe("not_found");
  });

  it("trims the description on create and edit", () => {
    const { w, base, s } = setup();
    expect(w.avery.createSchedule({ ...base, description: "  Water  " }).description).toBe("Water");
    expect(w.avery.editSchedule(s.id, { description: "  Flat  " }).description).toBe("Flat");
    expect(w.avery.editSchedule(s.id, { description: "Flat " }).description).toBe("Flat");
  });
});

describe("Shares on edit", () => {
  const quarter = (w: ReturnType<typeof makeWorld>) => ({ [w.hilltop]: { rule: "fraction", numerator: 1, denominator: 4 } }) as const;

  it("a Shares-only edit replaces the rules and records History", () => {
    const { w, s, actions } = setup();
    const v = w.avery.editSchedule(s.id, { shares: quarter(w) });
    expect(v.shares).toEqual(quarter(w));
    expect(actions()).toEqual(["create", "edit"]);
  });

  it("an invalid Shares-only edit is invalid_shares and changes nothing", () => {
    const { w, s, actions } = setup();
    expect(refusal(() => w.avery.editSchedule(s.id, { shares: { [w.hilltop]: { rule: "fraction", numerator: 3, denominator: 2 } } })).code).toBe("invalid_shares");
    expect(refusal(() => w.avery.editSchedule(s.id, { shares: { nope: half } })).code).toBe("not_found");
    expect(w.avery.getSchedule(s.id).shares).toEqual({ [w.hilltop]: half });
    expect(actions()).toEqual(["create"]);
  });

  it("an amount-only edit refuses when the stored Shares no longer resolve", () => {
    const { w, s } = setup();
    w.avery.editSchedule(s.id, { shares: { [w.hilltop]: { rule: "amount", amountCents: 50000 } } });
    expect(refusal(() => w.avery.editSchedule(s.id, { amountCents: 100 })).code).toBe("invalid_shares");
    expect(w.avery.getSchedule(s.id).amountCents).toBe(120000);
  });

  it("unchanged Shares (even spelled differently, or with the payer's ignored rule) write nothing", () => {
    const { w, s, actions } = setup();
    w.avery.editSchedule(s.id, { shares: { [w.riverside]: { rule: "amount", amountCents: 1 }, [w.hilltop]: { denominator: 2, numerator: 1, rule: "fraction" } } });
    expect(actions()).toEqual(["create"]);
  });

  it("an unchanged end condition (keys in another order) writes nothing", () => {
    const { w, s, actions } = setup();
    w.avery.editSchedule(s.id, { end: { kind: "count", count: 5 } });
    w.avery.editSchedule(s.id, { end: { count: 5, kind: "count" } });
    expect(actions()).toEqual(["create", "edit"]);
  });
});

describe("skips", () => {
  it("come back oldest first", () => {
    const { w, s } = setup();
    w.avery.skipDueDate(s.id, "2026-06-01");
    w.avery.skipDueDate(s.id, "2026-04-01");
    w.avery.skipDueDate(s.id, "2026-05-01");
    expect(w.avery.getSchedule(s.id).skips).toEqual(["2026-04-01", "2026-05-01", "2026-06-01"]);
  });

  it("a day change keeps a skip that is still a Due date and drops the rest", () => {
    const { w, s } = setup();
    w.avery.skipDueDate(s.id, "2026-04-01");
    w.db.insert(t.scheduleSkip).values({ scheduleId: s.id, dueDate: "2026-04-02" }).run(); // as if it was skipped under day 2
    expect(w.avery.editSchedule(s.id, { dayOfMonth: 2 }).skips).toEqual(["2026-04-02"]);
  });

  it("unskipping a Due date that is not skipped writes no History", () => {
    const { w, s, actions } = setup();
    w.avery.unskipDueDate(s.id, "2026-04-01");
    expect(actions()).toEqual(["create"]);
  });
});

describe("who may change a Schedule", () => {
  it("an agent is refused resume, skip and unskip too", () => {
    const { w, s } = setup();
    const agent = w.as("Casey", "mcp", "Claude");
    for (const f of [() => agent.resumeSchedule(s.id), () => agent.skipDueDate(s.id, "2026-04-01"), () => agent.unskipDueDate(s.id, "2026-04-01")]) {
      expect(refusal(f).code).toBe("not_permitted");
    }
    const clock = w.as(null, "schedule");
    expect(refusal(() => clock.editSchedule(s.id, { amountCents: 5 })).code).toBe("not_permitted");
  });

  it("another Household cannot read a Schedule's History", () => {
    const { w, s } = setup();
    const other = makeOtherHousehold(w.db);
    expect(refusal(() => other.hdb.getHistory({ kind: "schedule", id: s.id })).code).toBe("not_found");
  });
});
