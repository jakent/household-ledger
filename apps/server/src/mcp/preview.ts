import { formatCents, type PairBalance, type ShareRule } from "@hl/shared";

/**
 * The preview of an Entry (docs/spec/mcp-tools.md § Preview): structured
 * warnings plus the `text` block an agent shows the Person as-is. Pure: it
 * knows nothing of HouseholdDb, MCP or SQL, only the values handed to it.
 */
export interface PreviewInput {
  entry: {
    id: string;
    kind: "expense" | "settlement";
    status: "draft" | "confirmed";
    date: string;
    amountCents: number;
    description: string;
    payerPartyId: string;
    payeePartyId: string | null;
    paidByPersonId: string | null;
    settlementMethod: string | null;
    sourceAgent: string | null;
    sourceChat: string | null;
    ynabTransactionId: string | null;
    categoryId: string | null;
    scheduleId: string | null;
    dueDate: string | null;
    /** One row per Party; the payer's is the `remainder`. */
    shares: { partyId: string; rule: ShareRule | "remainder"; owedCents: number }[];
  };
  parties: Record<string, string>;
  people: Record<string, string>;
  categories: Record<string, { name: string; shares: Record<string, ShareRule> }>;
  schedule: { description: string } | null;
  /** The Balance now and as if this Entry were confirmed; null for an Entry that already counts. */
  balance: { now: PairBalance[]; after: PairBalance[] } | null;
  nearDuplicates: { id: string; description: string; amountCents: number; date: string }[];
}

export type PreviewWarning =
  | { code: "category_default_used"; categoryId: string; category: string }
  | { code: "linked_schedule"; scheduleId: string; description: string; dueDate: string | null }
  | { code: "possible_duplicate"; entryId: string; description: string; amountCents: number; date: string };

const sameRule = (a: ShareRule, b: ShareRule) =>
  a.rule === "fraction" ? b.rule === "fraction" && a.numerator === b.numerator && a.denominator === b.denominator : b.rule === "amount" && a.amountCents === b.amountCents;

/** How much `a` and `b` owe each other, as a sentence and as the signed amount from `a`'s side. */
function pairState(a: string, b: string, pairs: readonly PairBalance[]) {
  const p = pairs.find((x) => (x.debtorPartyId === a && x.creditorPartyId === b) || (x.debtorPartyId === b && x.creditorPartyId === a));
  return p && p.cents > 0 ? { debtor: p.debtorPartyId, creditor: p.creditorPartyId, cents: p.cents } : null;
}

export function renderPreview({ entry, parties, people, categories, schedule, balance, nearDuplicates }: PreviewInput): { text: string; warnings: PreviewWarning[] } {
  const party = (id: string) => parties[id] ?? id;
  const money = formatCents(entry.amountCents);
  const lines: string[] = [];
  const warnings: PreviewWarning[] = [];
  const label = entry.status === "draft" ? "Draft" : "Entry";
  const lineWarnings: string[] = [];

  if (entry.kind === "settlement") {
    const method = entry.settlementMethod ? ` (${entry.settlementMethod})` : "";
    const what = entry.description ? ` "${entry.description}"` : "";
    lines.push(`${label} ${entry.id}: Settlement ${money}${what}, ${party(entry.payerPartyId)} paid ${party(entry.payeePartyId ?? "")}${method}, ${entry.date}`);
  } else {
    const person = entry.paidByPersonId && people[entry.paidByPersonId] ? ` (${people[entry.paidByPersonId]})` : "";
    const category = entry.categoryId ? categories[entry.categoryId] : undefined;
    lines.push([`${label} ${entry.id}: ${entry.description} ${money}`, `paid by ${party(entry.payerPartyId)}${person}`, category?.name, entry.date].filter(Boolean).join(", "));

    const owing = entry.shares.filter((s) => s.partyId !== entry.payerPartyId);
    const defaults = category?.shares ?? {};
    const fromDefault =
      !!category && owing.length > 0 && owing.every((s) => s.rule !== "remainder" && defaults[s.partyId] !== undefined && sameRule(s.rule, defaults[s.partyId]!));
    for (const s of owing) {
      const rule = s.rule === "remainder" ? "" : s.rule.rule === "fraction" ? `${s.rule.numerator}/${s.rule.denominator}` : "exact";
      const detail = [rule, fromDefault ? `${category!.name} default` : ""].filter(Boolean).join(", ");
      lines.push(`  ${party(s.partyId)} owes ${formatCents(s.owedCents)}${detail ? ` (${detail})` : ""}`);
    }
    if (fromDefault) {
      warnings.push({ code: "category_default_used", categoryId: entry.categoryId!, category: category!.name });
      lineWarnings.push(`  ⚠ Shares come from the ${category!.name} default`);
    }
  }

  const source = [entry.sourceAgent, entry.sourceChat ? `"${entry.sourceChat}"` : "", entry.ynabTransactionId ? `YNAB ${entry.ynabTransactionId}` : ""].filter(Boolean);
  if (source.length) lines.push(`  Source: ${source.join(" · ")}`);

  if (balance) {
    const others = entry.kind === "settlement" ? [entry.payeePartyId ?? ""] : entry.shares.filter((s) => s.partyId !== entry.payerPartyId).map((s) => s.partyId);
    const sentence = (s: ReturnType<typeof pairState>, a: string, b: string) => (s ? `${party(s.debtor)} owes ${party(s.creditor)} ${formatCents(s.cents)}` : `${party(a)} and ${party(b)} are square`);
    for (const other of others) {
      const before = pairState(entry.payerPartyId, other, balance.now);
      const after = pairState(entry.payerPartyId, other, balance.after);
      const afterText = after && before && after.debtor === before.debtor ? formatCents(after.cents) : sentence(after, other, entry.payerPartyId);
      lines.push(`  Balance: ${sentence(before, other, entry.payerPartyId)} → ${afterText} after confirm`);
    }
  }

  if (entry.scheduleId && schedule) {
    warnings.push({ code: "linked_schedule", scheduleId: entry.scheduleId, description: schedule.description, dueDate: entry.dueDate });
    lineWarnings.push(`  ⚠ Linked to Schedule "${schedule.description}"${entry.dueDate ? `, Due date ${entry.dueDate}` : ""}`);
  }
  for (const d of nearDuplicates) {
    warnings.push({ code: "possible_duplicate", entryId: d.id, description: d.description, amountCents: d.amountCents, date: d.date });
    lineWarnings.push(`  ⚠ Possible duplicate: ${d.id} ${d.description} ${formatCents(d.amountCents)} on ${d.date}`);
  }
  return { text: [...lines, ...lineWarnings].join("\n"), warnings };
}
