import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { traceStatements } from "../telemetry";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../drizzle");

/**
 * Opens a SQLite file (or ":memory:") in WAL mode, applies pending migrations
 * and turns foreign keys on.
 */
export function openDb(path: string, migrationsDir: string = MIGRATIONS_DIR): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  traceStatements(sqlite); // a span per statement inside a traced request; a no-op otherwise
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");
  // SQLite's lower() folds ASCII only; search needs `CAFÉ` to match `café`.
  sqlite.function("fold", { deterministic: true }, (s) => (typeof s === "string" ? s.toLowerCase() : s));
  const db = drizzle(sqlite, { schema }) as Db;
  // Off while migrating: a migration that rebuilds a table would otherwise
  // cascade into its children. PRAGMA foreign_keys is ignored inside a transaction.
  sqlite.pragma("foreign_keys = OFF");
  migrate(db, { migrationsFolder: migrationsDir });
  const broken = sqlite.pragma("foreign_key_check") as unknown[];
  if (broken.length) throw new Error(`Migrations left ${broken.length} broken references: not starting.`);
  sqlite.pragma("foreign_keys = ON");
  return db;
}
