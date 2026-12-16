import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";

const config = loadConfig();
const db = openDb(config.databasePath, config.migrationsDir ?? resolve("drizzle"));
const app = createApp({ config, db });

// SEAM: the Schedule clock starts here (docs/spec/schedules.md), once Schedules are built:
// it runs in this process, at start and then on an interval, over every Household.

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`household-ledger listening on :${info.port} (${config.origin})`);
});

function shutdown() {
  server.close(() => {
    db.$client.close();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
