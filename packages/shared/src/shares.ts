/** Share rules and rounding (docs/spec/ledger.md, "Shares and rounding"). */
import { MAX_AMOUNT_CENTS, MAX_FRACTION_TERM } from "./limits";

export type ShareRule =
  | { rule: "fraction"; numerator: number; denominator: number }
  | { rule: "amount"; amountCents: number };

export type ShareError =
  | { code: "invalid_amount" }
  | { code: "payer_not_in_parties" }
  | { code: "duplicate_party"; partyId: string }
  | { code: "unknown_party"; partyId: string }
  | { code: "missing_rule"; partyId: string }
  | { code: "invalid_rule"; partyId: string }
  | { code: "non_payers_exceed_amount" };

export type ResolveSharesResult =
  | { ok: true; owedCents: Record<string, number> }
  | { ok: false; error: ShareError };

export interface ResolveSharesInput {
  amountCents: number;
  payerPartyId: string;
  /** Every Party of the Household, the payer included. */
  partyIds: readonly string[];
  /** Rules by Party. The payer's rule, if present, is ignored. */
  rules: Readonly<Record<string, ShareRule | undefined>>;
}

/** A rule that can be stored and resolved: whole numbers within the limits, a fraction of at most the whole. */
export function isValidShareRule(rule: ShareRule): boolean {
  if (rule.rule === "amount") return Number.isSafeInteger(rule.amountCents) && rule.amountCents >= 0 && rule.amountCents <= MAX_AMOUNT_CENTS;
  const { numerator: n, denominator: d } = rule;
  return Number.isSafeInteger(n) && Number.isSafeInteger(d) && d > 0 && n >= 0 && n <= d && d <= MAX_FRACTION_TERM;
}

/**
 * Each non-paying Party owes floor(amount x n / d) or its exact amount; the
 * payer takes the remainder, so the result always sums to the amount.
 */
export function resolveShares(input: ResolveSharesInput): ResolveSharesResult {
  const { amountCents, payerPartyId, partyIds, rules } = input;
  const fail = (error: ShareError): ResolveSharesResult => ({ ok: false, error });
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) return fail({ code: "invalid_amount" });
  const seen = new Set<string>();
  for (const partyId of partyIds) {
    if (seen.has(partyId)) return fail({ code: "duplicate_party", partyId });
    seen.add(partyId);
  }
  if (!seen.has(payerPartyId)) return fail({ code: "payer_not_in_parties" });
  for (const partyId of Object.keys(rules)) {
    if (rules[partyId] && !seen.has(partyId)) return fail({ code: "unknown_party", partyId });
  }

  const owedCents: Record<string, number> = {};
  let nonPayerTotal = 0;
  for (const partyId of partyIds) {
    if (partyId === payerPartyId) continue;
    const rule = rules[partyId];
    if (!rule) return fail({ code: "missing_rule", partyId });
    if (!isValidShareRule(rule)) return fail({ code: "invalid_rule", partyId });
    const owed =
      rule.rule === "amount" ? rule.amountCents : Math.floor((amountCents * rule.numerator) / rule.denominator);
    owedCents[partyId] = owed;
    nonPayerTotal += owed;
  }
  if (nonPayerTotal > amountCents) return fail({ code: "non_payers_exceed_amount" });
  owedCents[payerPartyId] = amountCents - nonPayerTotal;
  return { ok: true, owedCents };
}
