import type { ShareRule } from "@hl/shared";

/** A rule as stored: the payer's Share row (and only it) is the `remainder`. */
export type StoredRule = ShareRule | "remainder";

export interface RuleColumns {
  rule: "fraction" | "amount" | "remainder";
  numerator: number | null;
  denominator: number | null;
  amountCents: number | null;
}

/** The one place a rule becomes `rule`, `numerator`, `denominator` and `amount_cents` column values. */
export function ruleToColumns(rule: StoredRule): RuleColumns {
  if (rule === "remainder") return { rule: "remainder", numerator: null, denominator: null, amountCents: null };
  if (rule.rule === "fraction") return { rule: "fraction", numerator: rule.numerator, denominator: rule.denominator, amountCents: null };
  return { rule: "amount", numerator: null, denominator: null, amountCents: rule.amountCents };
}

/** The inverse of `ruleToColumns`; throws on columns the schema checks would have refused. */
export function columnsToRule(c: RuleColumns): StoredRule {
  if (c.rule === "remainder" && c.numerator === null && c.denominator === null && c.amountCents === null) return "remainder";
  if (c.rule === "fraction" && c.numerator !== null && c.denominator !== null && c.amountCents === null) {
    return { rule: "fraction", numerator: c.numerator, denominator: c.denominator };
  }
  if (c.rule === "amount" && c.amountCents !== null && c.numerator === null && c.denominator === null) {
    return { rule: "amount", amountCents: c.amountCents };
  }
  throw new Error(`Invalid rule columns: ${JSON.stringify(c)}`);
}
