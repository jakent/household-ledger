import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

// A seam to reach the HTTP server `startServer` makes, so a test can raise an `error` on it.
const made: Server[] = [];
vi.mock("@hono/node-server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@hono/node-server")>();
  return { ...real, serve: ((...args: Parameters<typeof real.serve>) => (made.push(real.serve(...args) as Server), made.at(-1)!)) as typeof real.serve };
});

const { loadConfig } = await import("../src/config");
const { startServer } = await import("../src/server");

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("startServer once listening", () => {
  it("no longer treats a server error as a failed start: the database stays open and the app keeps answering", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hl-server-err-"));
    dirs.push(dir);
    const config = { ...loadConfig({ DATABASE_PATH: join(dir, "household.db"), ORIGIN: "http://localhost:8080" }), port: 0 };
    const server = await startServer(config);
    try {
      // With the start handler gone nothing listens for `error`, so emitting it throws; with it still there the database would be closed.
      expect(() => made[0]!.emit("error", new Error("late"))).toThrow("late");
      const res = await fetch(`http://127.0.0.1:${server.port}/healthz`);
      expect(res.status).toBe(200);
    } finally {
      await server.stop();
    }
  });
});
