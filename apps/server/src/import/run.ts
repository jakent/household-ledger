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
  try {
    ledger.importEntries(items, { dryRun: !o.commit });
  } catch (e) {
    if (e instanceof LedgerError) throw new LedgerError(e.code, `${e.message} Nothing written.`, e.details);
    throw e;
  }
  return renderReport(plan, { committed: o.commit });
}

export function undoImport(db: Db): string {
  const { deleted } = householdDb(db, soleHouseholdId(db), { channel: "import", personId: null }).undoImport();
  return `Deleted ${deleted} imported Entries with their Shares and History.`;
}
