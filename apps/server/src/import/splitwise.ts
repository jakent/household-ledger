/**
 * The Splitwise import, pure: CSV text and a mapping in, a plan out (docs/spec/import.md). No I/O and no database;
 * the apply step writes the plan. A plan with any error, or whose reconciliation does not match, is not `ok`
 * and is never written.
 */
import { isDate, MAX_DESCRIPTION } from "@hl/shared";
import { z } from "zod";
import { parseCsv } from "./csv";

export const Mapping = z.strictObject({
  /** Splitwise column name to Party id. Every Person column of the export must be here. */
  people: z.record(z.string(), z.string().min(1)),
  /** Splitwise column name to Person id: sets `paid_by_person_id` when that Person alone paid for their Party. */
  persons: z.record(z.string(), z.string().min(1)).optional(),
  /** Splitwise category to the Household's Category name. */
  categories: z.record(z.string(), z.string().min(1)).optional(),
});
export type Mapping = z.output<typeof Mapping>;
export const parseMapping = (json: unknown): Mapping => Mapping.parse(json);

interface Planned {
  date: string;
  amountCents: number;
  description: string;
  /** The raw row as JSON. */
  sourceImport: string;
}
export type PlannedEntry =
  | (Planned & {
      kind: "expense";
      payerPartyId: string;
      paidByPersonId?: string;
      categoryName?: string;
      /** The other Parties' exact Shares; the payer takes the remainder. */
      shares: Record<string, { rule: "amount"; amountCents: number }>;
    })
  | (Planned & { kind: "settlement"; payerPartyId: string; payeePartyId: string });

export interface Reconciliation { partyId: string; expectedCents: number; derivedCents: number; differenceCents: number }

export interface ImportPlan {
  ok: boolean;
  errors: string[];
  entries: PlannedEntry[];
  skipped: { line: number; description: string }[];
  cutDescriptions: { line: number; from: number }[];
  reconciliation: Reconciliation[];
}

const FIXED = ["Date", "Description", "Category", "Cost", "Currency"];
const ELLIPSIS = "…";
const FALLBACK_DESCRIPTION = "Splitwise import";

/** "12.5" or "-0.29" to integer cents without floating point; null if it is not an amount. A blank cell is 0. */
function cents(cell: string): number | null {
  const s = cell.trim();
  if (s === "") return 0;
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const n = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(n) ? (m[1] ? -n : n) : null;
}

const isTotal = (cells: string[]) => cells.slice(0, 2).some((c) => c.trim().toLowerCase() === "total balance");

function cut(description: string): string {
  if (description.length <= MAX_DESCRIPTION) return description;
  let end = MAX_DESCRIPTION - 1;
  const last = description.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--; // never split a surrogate pair
  return description.slice(0, end) + ELLIPSIS;
}

export function planSplitwiseImport(text: string, mapping: Mapping): ImportPlan {
  const plan: ImportPlan = { ok: false, errors: [], entries: [], skipped: [], cutDescriptions: [], reconciliation: [] };
  const fail = (m: string) => plan.errors.push(m);
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (e) {
    fail(e instanceof Error ? e.message : "The CSV could not be read.");
    return plan;
  }
  // Line numbers are CSV records (1 = header), which equal file lines unless a field holds a newline.
  const numbered = rows.map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((c) => c.trim() !== ""));
  const head = numbered[0];
  if (!head || FIXED.some((h, i) => head.cells[i]?.trim() !== h)) {
    fail(`The header must start with ${FIXED.join(",")} (an English export), then one column per Person.`);
    return plan;
  }
  const header = head.cells.map((c) => c.trim());
  const columns = header.slice(FIXED.length);
  const unmapped = columns.filter((c) => !(c in mapping.people));
  for (const c of unmapped) fail(`Column "${c}" is not in the mapping's people.`);
  if (!columns.length) fail("The export has no Person columns.");
  if (plan.errors.length) return plan;
  const parties = [...new Set(columns.map((c) => mapping.people[c]!))].sort();

  const body = numbered.slice(1);
  const totals = body.filter((r) => isTotal(r.cells));
  if (totals.length !== 1) fail(totals.length ? "More than one Total balance row." : "No Total balance row, so the import cannot be reconciled.");

  const entries: PlannedEntry[] = [];
  for (const { cells, line } of body) {
    const where = `Line ${line}`;
    if (cells.length !== header.length) { fail(`${where}: has ${cells.length} cells, the header has ${header.length}.`); continue; }
    const raw = Object.fromEntries(header.map((h, i) => [h, cells[i]!]));
    if (cells[4]!.trim() !== "USD") { fail(`${where}: currency "${cells[4]!.trim()}" is not USD.`); continue; }
    if (isTotal(cells)) continue;
    const nets = columns.map((_, i) => cents(cells[FIXED.length + i]!));
    const date = cells[0]!.trim();
    const cost = cents(cells[3]!);
    if (cost === null || nets.includes(null)) { fail(`${where}: an amount is not a number with at most two decimals.`); continue; }
    if (!isDate(date)) { fail(`${where}: date "${date}" is not a real YYYY-MM-DD date.`); continue; }
    if ((nets as number[]).reduce((a, b) => a + b, 0) !== 0) { fail(`${where}: the People's columns do not sum to zero.`); continue; }
    const net = new Map<string, number>();
    columns.forEach((c, i) => net.set(mapping.people[c]!, (net.get(mapping.people[c]!) ?? 0) + nets[i]!));
    const paying = [...net].filter(([, n]) => n > 0);
    const owing = [...net].filter(([, n]) => n < 0);
    const description = cells[1]!;
    if (!paying.length) { plan.skipped.push({ line, description: description.trim() || "(no description)" }); continue; }
    if (paying.length > 1) { fail(`${where}: more than one Party paid; a row has one paying Party.`); continue; }
    const [payer, payerNet] = paying[0]!;
    const category = cells[2]!.trim();
    const base = { date, sourceImport: JSON.stringify(raw) };
    if (category.toLowerCase() === "payment") {
      if (owing.length !== 1) { fail(`${where}: a Payment is between exactly two Parties.`); continue; }
      if (cost !== payerNet) { fail(`${where}: the Payment's Cost differs from what the paying Party's columns total.`); continue; }
      entries.push({ ...base, kind: "settlement", amountCents: payerNet, description: describe(plan, line, description, category), payerPartyId: payer, payeePartyId: owing[0]![0] });
      continue;
    }
    if (cost < payerNet) { fail(`${where}: the Cost is less than what the others owe.`); continue; }
    const payerCols = columns.filter((c) => mapping.people[c] === payer);
    const positive = payerCols.filter((c) => nets[columns.indexOf(c)]! > 0);
    const paidBy = positive.length === 1 ? mapping.persons?.[positive[0]!] : undefined;
    const categoryName = mapping.categories?.[category];
    entries.push({
      ...base, kind: "expense", amountCents: cost, description: describe(plan, line, description, category), payerPartyId: payer,
      ...(paidBy ? { paidByPersonId: paidBy } : {}), ...(categoryName ? { categoryName } : {}),
      shares: Object.fromEntries(owing.map(([p, n]) => [p, { rule: "amount" as const, amountCents: -n }])),
    });
  }

  // Reconciliation: the Balance the Entries derive, per Party, against the Total balance cells.
  const totalRow = totals[0];
  if (totalRow && totalRow.cells.length === header.length) {
    const derived = new Map(parties.map((p) => [p, 0]));
    const expected = new Map(parties.map((p) => [p, 0]));
    const add = (m: Map<string, number>, p: string, n: number) => m.set(p, m.get(p)! + n);
    for (const e of entries) {
      if (e.kind === "settlement") { add(derived, e.payerPartyId, e.amountCents); add(derived, e.payeePartyId, -e.amountCents); continue; }
      for (const [p, s] of Object.entries(e.shares)) { add(derived, e.payerPartyId, s.amountCents); add(derived, p, -s.amountCents); }
    }
    columns.forEach((c, i) => {
      const n = cents(totalRow.cells[FIXED.length + i]!);
      if (n === null) fail(`Line ${totalRow.line}: the Total balance for ${c} is not an amount.`);
      else add(expected, mapping.people[c]!, n);
    });
    plan.reconciliation = parties.map((partyId) => ({
      partyId, expectedCents: expected.get(partyId)!, derivedCents: derived.get(partyId)!, differenceCents: derived.get(partyId)! - expected.get(partyId)!,
    }));
    if (plan.reconciliation.some((r) => r.differenceCents !== 0)) fail("Reconciliation mismatch: the derived Balance differs from the Total balance row.");
  } else if (totalRow) fail(`Line ${totalRow.line}: the Total balance row has the wrong number of cells.`);

  plan.ok = plan.errors.length === 0;
  if (plan.ok) plan.entries = entries;
  else { plan.skipped = []; plan.cutDescriptions = []; }
  return plan;
}

/** The description to store: the row's, or its category, or a fallback; cut if too long (and recorded). */
function describe(plan: ImportPlan, line: number, description: string, category: string): string {
  const d = description.trim() || category || FALLBACK_DESCRIPTION;
  if (d.length > MAX_DESCRIPTION) plan.cutDescriptions.push({ line, from: d.length });
  return cut(d);
}

const money = (c: number) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;

/** The report the operator prints: counts, skipped rows, cut descriptions and the reconciliation. */
export function renderReport(plan: ImportPlan, opts: { committed?: boolean } = {}): string {
  const out: string[] = [];
  const settlements = plan.entries.filter((e) => e.kind === "settlement").length;
  if (plan.errors.length) out.push("Errors (NOT WRITTEN):", ...plan.errors.map((e) => `  ${e}`));
  out.push(`Entries: ${plan.entries.length} (${plan.entries.length - settlements} Expenses, ${settlements} Settlements); skipped: ${plan.skipped.length}; descriptions cut: ${plan.cutDescriptions.length}.`);
  if (plan.skipped.length) out.push("Skipped (no Party owes another):", ...plan.skipped.map((s) => `  line ${s.line}: ${s.description}`));
  if (plan.cutDescriptions.length) out.push("Cut descriptions (full text kept in the Source):", ...plan.cutDescriptions.map((c) => `  line ${c.line}: ${c.from} characters`));
  if (plan.reconciliation.length) {
    out.push("Reconciliation (Balance per Party: derived vs Total balance):",
      ...plan.reconciliation.map((r) => `  ${r.partyId}: derived ${money(r.derivedCents)}, expected ${money(r.expectedCents)}, difference ${money(r.differenceCents)}`));
  }
  if (plan.ok) out.push(opts.committed ? "Committed." : "Dry run: nothing written. Add --commit to write.");
  return out.join("\n");
}
