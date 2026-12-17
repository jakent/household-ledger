/**
 * Checks a database restored from the Litestream replica.
 *
 *   node dist/restore-check.js <restored.db> [<live.db>]
 *
 * Fails unless the restore passes `PRAGMA integrity_check`, has every migration
 * the live database has, has a Household with a Person, and its Balance derives
 * (every Household's confirmed Entries and Shares feed `deriveBalances`). With a
 * live database it compares row counts per table: the replica may trail the live
 * file by the last second or so of writes, so a small shortfall is a warning; an
 * empty table that is not empty live, extra rows or a larger gap is a failure.
 * Prints counts only, never rows.
 */
import { deriveBalances, type BalanceEntry } from "@hl/shared";
import Database from "better-sqlite3";

const [restoredPath, livePath] = process.argv.slice(2);
if (!restoredPath) {
  console.error("usage: restore-check <restored.db> [<live.db>]");
  process.exit(2);
}

const failures: string[] = [];
const warnings: string[] = [];

const restored = new Database(restoredPath, { readonly: true, fileMustExist: true });
const integrity = restored.pragma("integrity_check", { simple: true });
if (integrity !== "ok") failures.push(`integrity_check: ${String(integrity)}`);

const counts = tableCounts(restored);
if (!counts.household) failures.push("no household row");
if (!counts.person) failures.push("no person row");
checkBalances(restored);

let live: Record<string, number> | undefined;
if (livePath) {
  const liveDb = new Database(livePath, { readonly: true, fileMustExist: true });
  live = tableCounts(liveDb);
  const migrations = (db: Database.Database) => db.prepare("select count(*) n from __drizzle_migrations").get() as { n: number };
  if (migrations(restored).n !== migrations(liveDb).n) failures.push("restored migrations differ from live");
  for (const [table, n] of Object.entries(live)) {
    const r = counts[table];
    if (r === undefined) failures.push(`${table}: missing from restore`);
    else if (r !== n) {
      const gap = n - r;
      const tolerable = gap > 0 && (r > 0 || n <= 5) && gap <= Math.max(5, Math.ceil(n * 0.01));
      (tolerable ? warnings : failures).push(`${table}: restored ${r}, live ${n}`);
    }
  }
  liveDb.close();
}
restored.close();

console.log("table counts (restored" + (live ? " / live" : "") + "):");
for (const [table, n] of Object.entries(counts)) console.log(`  ${table}: ${n}${live ? ` / ${live[table] ?? "-"}` : ""}`);
for (const w of warnings) console.log(`warning: ${w}`);
for (const f of failures) console.log(`FAIL: ${f}`);
console.log(failures.length ? "restore test FAILED" : "restore test passed");
process.exit(failures.length ? 1 : 0);

function tableCounts(db: Database.Database): Record<string, number> {
  const tables = db
    .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\' and name not like '\\_litestream%' escape '\\' order by name")
    .all() as { name: string }[];
  return Object.fromEntries(tables.map(({ name }) => [name, (db.prepare(`select count(*) n from "${name}"`).get() as { n: number }).n]));
}

/** The Balance derives for every Household from the restored Entries and Shares (what `getBalance` does, read-only). */
function checkBalances(db: Database.Database): void {
  try {
    const households = db.prepare("select id from household").all() as { id: string }[];
    let pairs = 0;
    for (const { id } of households) {
      const entries = db
        .prepare("select id, kind, payer_party_id p, payee_party_id q, amount_cents a from entry where household_id = ? and status = 'confirmed' and deleted_at is null")
        .all(id) as { id: string; kind: string; p: string; q: string | null; a: number }[];
      const shares = db
        .prepare("select s.entry_id e, s.party_id p, s.owed_cents o from share s join entry e on e.id = s.entry_id where e.household_id = ? and e.status = 'confirmed' and e.deleted_at is null")
        .all(id) as { e: string; p: string; o: number }[];
      const byEntry = new Map<string, { partyId: string; owedCents: number }[]>();
      for (const s of shares) byEntry.set(s.e, [...(byEntry.get(s.e) ?? []), { partyId: s.p, owedCents: s.o }]);
      const balanceEntries = entries.map((e): BalanceEntry =>
        e.kind === "settlement"
          ? { kind: "settlement", status: "confirmed", deletedAt: null, payerPartyId: e.p, payeePartyId: e.q!, amountCents: e.a }
          : { kind: "expense", status: "confirmed", deletedAt: null, payerPartyId: e.p, shares: byEntry.get(e.id) ?? [] });
      pairs += deriveBalances(balanceEntries).length;
    }
    console.log(`balance derived for ${households.length} household(s): ${pairs} unsettled pair(s)`);
  } catch (e) {
    failures.push(`balance does not derive: ${e instanceof Error ? e.message : String(e)}`);
  }
}
