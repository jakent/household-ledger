import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { createHousehold } from "../src/db/bootstrap";
import { openDb } from "../src/db/client";
import { householdDb } from "../src/db/household";
import { startServer, type RunningServer } from "../src/server";
import { half } from "./fixtures";

const dirs: string[] = [];
const running: RunningServer[] = [];
afterEach(async () => {
  for (const s of running.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A database file holding a Household whose Rent Schedule fell due in January 2026. */
function seededFile() {
  const dir = mkdtempSync(join(tmpdir(), "hl-server-"));
  dirs.push(dir);
  const path = join(dir, "household.db");
  const db = openDb(path);
  const h = createHousehold(db, { name: "Test Household", timeZone: "America/New_York", parties: [{ name: "Riverside", people: ["Avery"] }, { name: "Hilltop", people: [] }] });
  const [riverside, hilltop] = [h.parties[0]!.id, h.parties[1]!.id];
  const hdb = householdDb(db, h.householdId, { personId: h.people[0]!.id, channel: "ui" }, { now: () => "2026-01-01T12:00:00Z" });
  const cat = hdb.createCategory({ name: "Rent", shares: { [riverside]: half, [hilltop]: half } });
  const schedule = hdb.createSchedule({ description: "Rent", amountCents: 300, payerPartyId: riverside, categoryId: cat.id, dayOfMonth: 10, firstDueDate: "2026-01-10" });
  db.$client.close();
  return { path, dir, householdId: h.householdId, personId: h.people[0]!.id, scheduleId: schedule.id };
}

const configFor = (path: string) => ({ ...loadConfig({ DATABASE_PATH: path, ORIGIN: "http://localhost:8080" }), port: 0 });

describe("startServer", () => {
  it("serves the app, runs the Schedule clock at start and every interval, and stops cleanly", async () => {
    const f = seededFile();
    let instant = "2026-01-12T12:00:00Z";
    let runs = 0;
    const server = await startServer(configFor(f.path), { clock: { now: () => instant, intervalMs: 20, onRun: () => void runs++, onError: () => void runs++ } });
    running.push(server);

    expect((await fetch(`http://127.0.0.1:${server.port}/healthz`)).status).toBe(200);

    const reader = openDb(f.path);
    const posted = () => householdDb(reader, f.householdId, { personId: f.personId, channel: "ui" }).getSchedule(f.scheduleId).expenses.map((e) => e.date);
    expect(posted()).toEqual(["2026-01-10"]); // the first run, at start

    instant = "2026-02-11T12:00:00Z";
    await expect.poll(posted).toEqual(["2026-01-10", "2026-02-10"]); // a later run, on the interval

    await server.stop();
    const runsAtStop = runs;
    instant = "2026-03-11T12:00:00Z";
    await new Promise((r) => setTimeout(r, 100));
    expect(runs).toBe(runsAtStop);
    expect(posted()).toEqual(["2026-01-10", "2026-02-10"]);
    await expect(fetch(`http://127.0.0.1:${server.port}/healthz`)).rejects.toThrow();

    reader.$client.close();
    expect(existsSync(`${f.path}-wal`)).toBe(false); // the server's connection was closed too: SQLite removes the WAL with the last one
  });

  it("stops more than once without harm: the same promise, the database closed once", async () => {
    const f = seededFile();
    const server = await startServer(configFor(f.path));
    const first = server.stop();
    expect(server.stop()).toBe(first);
    await first;
    await server.stop();
    expect(existsSync(`${f.path}-wal`)).toBe(false);
  });

  it("always finishes stopping: a busy keep-alive connection is told to close and a stalled one is cut at the deadline", async () => {
    const f = seededFile();
    const server = await startServer(configFor(f.path), { stopDeadlineMs: 150 });

    // A request in flight when stop() is called: its body is still arriving.
    const busy = connect(server.port, "127.0.0.1");
    const seen: string[] = [];
    busy.on("data", (d) => seen.push(d.toString()));
    busy.on("error", () => {});
    busy.write("POST /healthz HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\n\r\nab");
    // A request that never finishes.
    const stalled = connect(server.port, "127.0.0.1");
    stalled.on("error", () => {});
    stalled.resume();
    const stalledClosed = new Promise<void>((r) => stalled.on("close", () => r()));
    // Headers that never finish arriving.
    stalled.write("GET /healthz HTTP/1.1\r\nHost: x\r\nX-Slow: ");
    await new Promise((r) => setTimeout(r, 50));

    const stopped = server.stop();
    await new Promise((r) => setTimeout(r, 20));
    busy.write("cd"); // the request completes while stopping
    await expect.poll(() => seen.join("")).toContain("HTTP/1.1");
    const ticker = setInterval(() => busy.write("GET /healthz HTTP/1.1\r\nHost: x\r\n\r\n"), 10); // and the client keeps going
    await stopped; // resolves only if neither connection holds it open
    clearInterval(ticker);
    await stalledClosed;
    expect(seen.join("").toLowerCase()).toContain("connection: close");
    await expect(fetch(`http://127.0.0.1:${server.port}/healthz`)).rejects.toThrow();
    busy.destroy();
    expect(existsSync(`${f.path}-wal`)).toBe(false);
  });

  it("a failed start writes nothing and closes the database: the port in use", async () => {
    const f = seededFile();
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, () => r()));
    const port = (blocker.address() as { port: number }).port;
    let runs = 0;
    await expect(startServer({ ...configFor(f.path), port }, { clock: { now: () => "2026-02-11T12:00:00Z", onRun: () => void runs++ } })).rejects.toMatchObject({ code: "EADDRINUSE" });
    blocker.close();
    expect(runs).toBe(0);
    const reader = openDb(f.path);
    expect(householdDb(reader, f.householdId, { personId: f.personId, channel: "ui" }).getSchedule(f.scheduleId).expenses).toEqual([]);
    reader.$client.close();
    expect(existsSync(`${f.path}-wal`)).toBe(false);
  });
});
