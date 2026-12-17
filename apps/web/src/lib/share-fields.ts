import { formatCents, parseDollars, resolveShares, type ShareRule } from "@hl/shared";

/** What the Person typed for one Party's Share: a fraction or an exact amount, as text. */
export interface ShareField { mode: "fraction" | "amount"; num: string; den: string; amount: string }

export const emptyField: ShareField = { mode: "fraction", num: "", den: "", amount: "" };

export function fieldFromRule(rule: ShareRule | undefined): ShareField {
  if (!rule) return emptyField;
  return rule.rule === "fraction"
    ? { mode: "fraction", num: String(rule.numerator), den: String(rule.denominator), amount: "" }
    : { mode: "amount", num: "", den: "", amount: formatCents(rule.amountCents).slice(1).replace(/,/g, "") };
}

const whole = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : null);

/** The rule typed in, or null while it is incomplete or not a number. */
export function ruleFromField(f: ShareField): ShareRule | null {
  if (f.mode === "amount") {
    const cents = parseDollars(f.amount);
    return cents === null || cents < 0 ? null : { rule: "amount", amountCents: cents };
  }
  const n = whole(f.num);
  const d = whole(f.den);
  return n === null || d === null || d < 1 ? null : { rule: "fraction", numerator: n, denominator: d };
}

export type Preview =
  | { ok: true; owed: Record<string, number> }
  | { ok: false; reason: "incomplete" | "too_much" | "invalid" };

/** What each non-paying Party will owe, by the shared rounding rules; no business rules of its own. */
export function previewShares(input: { amountCents: number | null; payerPartyId: string; partyIds: string[]; fields: Record<string, ShareField> }): Preview {
  if (input.amountCents === null) return { ok: false, reason: "incomplete" };
  const rules: Record<string, ShareRule> = {};
  for (const id of input.partyIds) {
    if (id === input.payerPartyId) continue;
    const rule = ruleFromField(input.fields[id] ?? emptyField);
    if (!rule) return { ok: false, reason: "incomplete" };
    rules[id] = rule;
  }
  const r = resolveShares({ amountCents: input.amountCents, payerPartyId: input.payerPartyId, partyIds: input.partyIds, rules });
  if (r.ok) return { ok: true, owed: r.owedCents };
  return { ok: false, reason: r.error.code === "non_payers_exceed_amount" ? "too_much" : "invalid" };
}
