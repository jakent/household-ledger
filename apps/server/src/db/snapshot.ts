import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";
import { LedgerError } from "../errors";
import type { Db } from "./client";

/** A Snapshot on disk (docs/spec/server.md § Snapshot route). `remove` deletes it and its directory; call it exactly when done. */
export interface Snapshot {
  path: string;
  /** Hex SHA-256 of the file. */
  sha256: string;
  /** Applied migrations, so a restore can tell which release wrote it. */
  migrations: number;
  remove: () => Promise<void>;
}

/**
 * SQLite's online backup of the whole database into a fresh directory under
 * `dir`. Writes carry on while it runs. The copy is switched to a rollback
 * journal, so it is one self-contained file that opens read-only anywhere (the
 * app puts it back into WAL when it opens it), then must pass `quick_check`.
 * Any failure removes what was written and is `snapshot_failed`.
 */
export async function takeSnapshot(db: Db, dir: string): Promise<Snapshot> {
  let work: string | undefined;
  try {
    work = await mkdtemp(join(dir, "ledger-snapshot-"));
    const path = join(work, "ledger.db");
    await db.$client.backup(path);
    const copy = new Database(path, { fileMustExist: true });
    let check: unknown;
    let migrations: number;
    try {
      copy.pragma("journal_mode = DELETE");
      check = copy.pragma("quick_check", { simple: true });
      migrations = (copy.prepare("select count(*) n from __drizzle_migrations").get() as { n: number }).n;
    } finally {
      copy.close();
    }
    if (check !== "ok") throw new Error("quick_check");
    const sha256 = await hashFile(path);
    const owned = work;
    return { path, sha256, migrations, remove: () => rm(owned, { recursive: true, force: true }) };
  } catch {
    if (work) await rm(work, { recursive: true, force: true });
    throw new LedgerError("snapshot_failed", "The Snapshot could not be taken.");
  }
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}
