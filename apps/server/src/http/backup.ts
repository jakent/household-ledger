import { timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { finished, Readable } from "node:stream";
import { createGzip } from "node:zlib";
import { Hono, type Context } from "hono";
import { hashToken } from "../auth/tokens";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { takeSnapshot } from "../db/snapshot";
import { LedgerError } from "../errors";

export interface BackupRouteDeps {
  db: Db;
  config: Pick<Config, "backupTokenSha256">;
  now: () => number;
  /** Where Snapshots are written while they are sent. */
  snapshotDir: string;
}

/**
 * `/backup/snapshot` (docs/spec/server.md § Snapshot route): the backup token
 * only (auth.md § Backup token). It never reads the session cookie, and the
 * backup token opens nothing else. Without a configured token the route is a
 * 404, as if it did not exist.
 */
export function backupRoutes({ db, config, now, snapshotDir }: BackupRouteDeps) {
  const app = new Hono();
  const expected = config.backupTokenSha256 ? Buffer.from(config.backupTokenSha256, "hex") : undefined;
  let busy = false;

  app.get("/snapshot", async (c) => {
    if (!expected) return notFound(c);
    if (!authorized(c.req.header("authorization"), expected)) {
      c.header("WWW-Authenticate", 'Bearer realm="household-ledger"');
      return c.json({ code: "unauthenticated", message: "Not signed in.", details: {} }, 401);
    }
    // Hono answers HEAD with the GET handler; a Snapshot nobody reads is not worth taking.
    if (c.req.raw.method === "HEAD") return c.json({ code: "not_permitted", message: "GET only.", details: {} }, 405, { Allow: "GET" });
    if (busy) throw new LedgerError("snapshot_in_progress", "A Snapshot is already being taken; try again shortly.");
    busy = true;
    let snapshot: Awaited<ReturnType<typeof takeSnapshot>>;
    try {
      snapshot = await takeSnapshot(db, snapshotDir);
    } catch (e) {
      busy = false;
      throw e;
    }
    const file = createReadStream(snapshot.path);
    const gzip = createGzip();
    file.on("error", (e) => gzip.destroy(e));
    file.pipe(gzip);
    // Sent, failed or hung up on: the file goes and the next Snapshot may start.
    finished(gzip, () => {
      file.destroy();
      busy = false;
      void snapshot.remove();
    });
    const stamp = new Date(now()).toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
    return new Response(Readable.toWeb(gzip) as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="ledger-${stamp}.db.gz"`,
        "Cache-Control": "no-store",
        "X-Snapshot-Sha256": snapshot.sha256,
        "X-Snapshot-Migrations": String(snapshot.migrations),
      },
    });
  });

  app.all("*", (c) => notFound(c));
  return app;
}

/** `Bearer <token>` whose SHA-256 is the configured one, compared in constant time. */
function authorized(header: string | undefined, expected: Buffer): boolean {
  const match = /^Bearer ([^\s]+)$/i.exec(header ?? "");
  if (!match) return false;
  return timingSafeEqual(Buffer.from(hashToken(match[1]!), "hex"), expected);
}

const notFound = (c: Context) => c.json({ code: "not_found", message: "No such route.", details: {} }, 404);
