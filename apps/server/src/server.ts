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
}

/**
 * The whole process in one place: the database, the app, the Schedule clock over
 * every Household (it runs once now, then on its interval), and the HTTP listener.
 * `index.ts` only wires this to the environment and to SIGTERM/SIGINT.
 */
export function startServer(config: Config, { clock, log }: StartOptions = {}): Promise<RunningServer> {
  const db = openDb(config.databasePath, config.migrationsDir ?? resolve("drizzle"));
  const app = createApp({ config, db, log });
  const stopClock = startClock({ db, ...clock });
  return new Promise((resolveStarted, reject) => {
    const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
      let stopping: Promise<void> | undefined;
      resolveStarted({
        port: info.port,
        stop: () =>
          (stopping ??= new Promise<void>((done) => {
            stopClock();
            server.close(() => {
              db.$client.close();
              done();
            });
            if ("closeIdleConnections" in server) server.closeIdleConnections();
          })),
      });
    });
    server.on("error", (e) => {
      stopClock();
      db.$client.close();
      reject(e);
    });
  });
}
