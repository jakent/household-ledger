import { resolve } from "node:path";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { LedgerError } from "./errors";
import { runOperator } from "./operator";

// `pnpm --filter @hl/server operator <command> ...` (docs/spec/auth.md). Reads the same environment as the server.
const config = loadConfig();
const db = openDb(config.databasePath, config.migrationsDir ?? resolve("drizzle"));
try {
  console.log(runOperator(process.argv.slice(2), { db, config }));
} catch (e) {
  console.error(e instanceof LedgerError ? e.message : e instanceof Error ? e.message : "Failed.");
  process.exitCode = 1;
} finally {
  db.$client.close();
}
