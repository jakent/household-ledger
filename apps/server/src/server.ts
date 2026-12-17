import type { Server } from "node:http";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { startClock, type ClockOptions } from "./clock";
import type { Config } from "./config";
import { openDb } from "./db/client";

export interface RunningServer {
  /** The port the server is listening on (`config.port` unless that is 0). */
  port: number;
  /** Stops the clock, closes the HTTP server, then the database. Safe to call again. */
  stop(): Promise<void>;
}

export interface StartOptions {
  /** Overrides for the Schedule clock (interval, `now`, reporting): seams for tests. */
  clock?: Omit<ClockOptions, "db">;
  log?: (line: string) => void;
  /** How long `stop()` lets in-flight requests finish before cutting connections. Default 10 s. */
  stopDeadlineMs?: number;
}

/**
 * The whole process in one place: the database, the app, the Schedule clock over
 * every Household (it runs once now, then on its interval), and the HTTP listener.
 * `index.ts` only wires this to the environment and to SIGTERM/SIGINT.
 *
 * Stopping always finishes: once `stop()` is called every response carries
 * `Connection: close` so keep-alive clients drop off, and after the deadline any
 * connection still open is cut.
 */
export function startServer(config: Config, { clock, log, stopDeadlineMs = 10_000 }: StartOptions = {}): Promise<RunningServer> {
  const db = openDb(config.databasePath, config.migrationsDir ?? resolve("drizzle"));
  let app: ReturnType<typeof createApp>;
  try {
    app = createApp({ config, db, log });
  } catch (e) {
    db.$client.close();
    throw e;
  }
  return new Promise((resolveStarted, reject) => {
    let stopping: Promise<void> | undefined;
    let stopClock = () => {};
    /** Once stopping, every response tells its client to close the connection. */
    const closing: typeof app.fetch = async (...args) => {
      const res = await app.fetch(...args);
      if (!stopping) return res;
      const headers = new Headers(res.headers);
      headers.set("Connection", "close");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    };
    const http = () => server as Server; // plain HTTP: `serve` is given no TLS or HTTP/2 options
    const server = serve({ fetch: closing, port: config.port }, (info) => {
      server.off("error", onStartError);
      stopClock = startClock({ db, ...clock });
      resolveStarted({
        port: info.port,
        stop: () =>
          (stopping ??= new Promise<void>((done) => {
            server.close(() => {
              clearTimeout(deadline);
              stopClock();
              db.$client.close();
              done();
            });
            const deadline = setTimeout(() => http().closeAllConnections(), stopDeadlineMs);
            http().closeIdleConnections();
          })),
      });
    });
    const onStartError = (e: Error) => {
      db.$client.close();
      reject(e);
    };
    server.once("error", onStartError);
  });
}
