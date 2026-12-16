import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startClock } from "../src/clock";
import { half, makeWorld } from "./fixtures";

function setup(end?: { kind: "total"; totalCents: number }) {
  const w = makeWorld();
  w.setToday("2026-01-01");
  const rent = w.avery.createCategory({ name: "Rent", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const s = w.avery.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: w.riverside, categoryId: rent.id, dayOfMonth: 10, firstDueDate: "2026-01-10", end });
  return { w, s, posted: () => w.avery.getSchedule(s.id).expenses.map((e) => e.date) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("startClock", () => {
  it("runs once straight away, catching up every missed month", () => {
    const { w, posted } = setup();
    const stop = startClock({ db: w.db, now: () => "2026-03-12T12:00:00Z" });
    expect(posted()).toEqual(["2026-01-10", "2026-02-10", "2026-03-10"]);
    stop();
  });

  it("runs again every interval (15 minutes by default) with the time then", () => {
    const { w, posted } = setup();
    let instant = "2026-01-09T12:00:00Z";
    const stop = startClock({ db: w.db, now: () => instant });
    expect(posted()).toEqual([]);
    instant = "2026-01-10T12:00:00Z";
    vi.advanceTimersByTime(14 * 60_000);
    expect(posted()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(posted()).toEqual(["2026-01-10"]);
    stop();
  });

  it("honours a custom interval and stops when told", () => {
    const { w, posted } = setup();
    let instant = "2026-01-09T12:00:00Z";
    const stop = startClock({ db: w.db, intervalMs: 1000, now: () => instant });
    stop();
    instant = "2026-01-10T12:00:00Z";
    vi.advanceTimersByTime(60_000);
    expect(posted()).toEqual([]);
  });

  it("posts the remainder of a total: 300, 300, 300, 100, and nothing after", () => {
    const { w, s } = setup({ kind: "total", totalCents: 1000 });
    const stop = startClock({ db: w.db, intervalMs: 1000, now: () => "2026-09-01T12:00:00Z" });
    vi.advanceTimersByTime(5000);
    expect(w.avery.getSchedule(s.id).expenses.map((e) => e.amountCents)).toEqual([300, 300, 300, 100]);
    stop();
  });

  it("two clocks running together produce no duplicates", () => {
    const { w, posted } = setup();
    const a = startClock({ db: w.db, intervalMs: 1000, now: () => "2026-03-12T12:00:00Z" });
    const b = startClock({ db: w.db, intervalMs: 1000, now: () => "2026-03-12T12:00:00Z" });
    vi.advanceTimersByTime(3000);
    expect(posted()).toEqual(["2026-01-10", "2026-02-10", "2026-03-10"]);
    a();
    b();
  });

  it("survives a failing run and reports it", () => {
    const { w, posted } = setup();
    const errors: unknown[] = [];
    let boom = true;
    const flaky = new Proxy(w.db, {
      get(target, prop, receiver) {
        if (prop === "select" && boom) { boom = false; throw new Error("database went away"); }
        return Reflect.get(target, prop, receiver);
      },
    });
    const stop = startClock({ db: flaky, intervalMs: 1000, onError: (e) => errors.push(e), now: () => "2026-01-10T12:00:00Z" });
    expect(errors).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(posted()).toEqual(["2026-01-10"]);
    stop();
  });

  it("passes every run's result to onRun", () => {
    const { w } = setup();
    const results: { posted: unknown[] }[] = [];
    const stop = startClock({ db: w.db, intervalMs: 1000, now: () => "2026-01-12T12:00:00Z", onRun: (r) => results.push(r) });
    vi.advanceTimersByTime(1000);
    expect(results.map((r) => r.posted.length)).toEqual([1, 0]);
    stop();
  });

  it("logs a Due date it could not post by default: Schedule id and code only", () => {
    const { w, s } = setup();
    const broken = w.avery.createSchedule({
      description: "Secret Rent Name", amountCents: 300, payerPartyId: w.riverside, categoryId: s.categoryId, dayOfMonth: 10, firstDueDate: "2026-01-10",
      shares: { [w.hilltop]: { rule: "amount", amountCents: 100 } }, end: { kind: "total", totalCents: 350 },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const stop = startClock({ db: w.db, now: () => "2026-03-12T12:00:00Z" });
    stop();
    const lines = log.mock.calls.map((c) => c.join(" "));
    log.mockRestore();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(broken.id);
    expect(lines[0]).toContain("invalid_shares");
    expect(lines[0]).not.toMatch(/Secret|Shares/);
  });
});
