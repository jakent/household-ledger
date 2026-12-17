import { formatCents } from "@hl/shared";
import { readFileSync } from "node:fs";
import { soleHouseholdId } from "../db/bootstrap";
import type { Db } from "../db/client";
import { householdDb, type ImportItem } from "../db/household";
import { LedgerError } from "../errors";
import { parseMapping, planSplitwiseImport, renderReport, type ImportPlan, type Mapping } from "./splitwise";

const read = (path: string, what: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new LedgerError("invalid_input", `Cannot read the ${what} at ${path}.`);
  }
};

function loadMapping(path: string): Mapping {
  try {
    return parseMapping(JSON.parse(read(path, "mapping file")));
  } catch (e) {
    if (e instanceof LedgerError) throw e;
    throw new LedgerError("invalid_input", `The mapping file is not valid: ${e instanceof Error ? e.message : "unreadable"}`);
  }
}

/** The thin apply step: parse and plan (pure), resolve names to ids, then write through `householdDb` as the import actor. */
export function importSplitwise(db: Db, o: { csvPath: string; mappingPath: string; commit: boolean }): string {
  const mapping = loadMapping(o.mappingPath);
  const plan: ImportPlan = planSplitwiseImport(read(o.csvPath, "export"), mapping);
  if (!plan.ok) throw new LedgerError("import_failed", renderReport(plan));
  const ledger = householdDb(db, soleHouseholdId(db), { channel: "import", personId: null });
  const categories = new Map(ledger.listCategories({ includeArchived: true }).map((c) => [c.name, c.id]));
  const items: ImportItem[] = plan.entries.map((e) => {
    if (e.kind === "settlement") {
      const { kind, date, amountCents, description, payerPartyId, payeePartyId, sourceImport } = e;
      return { kind, date, amountCents, description, payerPartyId, payeePartyId, sourceImport };
    }
    const categoryId = e.categoryName ? categories.get(e.categoryName) : undefined;
    if (e.categoryName && !categoryId) throw new LedgerError("import_failed", `Category "${e.categoryName}" (from the mapping) does not exist in the Household. Nothing written.`);
    const { categoryName: _name, ...rest } = e;
    return { ...rest, ...(categoryId ? { categoryId } : {}) };
  });
  const expectedNets = Object.fromEntries(plan.reconciliation.map((r) => [r.partyId, r.expectedCents]));
  // The reconciliation shown is the Balance of the rows actually written (rolled back on a dry run), not the plan's.
  const reconcile = (nets: Record<string, number>) => {
    for (const r of plan.reconciliation) { r.derivedCents = nets[r.partyId] ?? 0; r.differenceCents = r.derivedCents - r.expectedCents; }
  };
  try {
    reconcile(ledger.importEntries(items, { dryRun: !o.commit, expectedNets }).nets);
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    const nets = e.details.nets as Record<string, number> | undefined;
    if (nets) {
      reconcile(nets);
      plan.errors.push(e.message);
      plan.ok = false;
      throw new LedgerError("import_failed", renderReport(plan));
    }
    throw new LedgerError(e.code, `${e.message} Nothing written.`, e.details);
  }
  return renderReport(plan, { committed: o.commit });
}

export function undoImport(db: Db): string {
  const { deleted } = householdDb(db, soleHouseholdId(db), { channel: "import", personId: null }).undoImport();
  return `Deleted ${deleted} imported Entries with their Shares and History.`;
}

/** Links imported Expenses matching `text` to a Schedule (no Due date). A dry run unless `commit`. */
export function linkSchedule(db: Db, o: { scheduleId: string; text: string; commit: boolean }): string {
  const r = householdDb(db, soleHouseholdId(db), { channel: "import", personId: null }).linkImportedToSchedule(o.scheduleId, o.text, { dryRun: !o.commit });
  const n = (count: number) => `${count} ${count === 1 ? "Expense" : "Expenses"}`;
  const skipped = r.alreadyLinked ? ` ${r.alreadyLinked} already linked, skipped.` : "";
  if (o.commit) return `Linked ${n(r.matched)} totalling ${formatCents(r.totalCents)}${range(r)}.${skipped}`;
  return `Would link ${n(r.matched)} totalling ${formatCents(r.totalCents)}${range(r)}.${skipped}\nDry run: nothing written. Add --commit to link them.`;
}

const range = (r: { firstDate: string | null; lastDate: string | null }) => (r.firstDate ? ` (${r.firstDate} to ${r.lastDate})` : "");
