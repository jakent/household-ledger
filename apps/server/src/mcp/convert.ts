import type { ShareRule } from "@hl/shared";
import { LedgerError } from "../errors";
import type { SharesInput } from "../db/household";

/** Output keys are snake_case, like the tool inputs. Only lowercase-to-uppercase edges split, so ULID keys (all capitals) pass through. */
const snakeKey = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();

export function toSnake(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toSnake);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [/^[A-Z0-9]+$/.test(k) ? k : snakeKey(k), toSnake(v)]));
  }
  return value;
}

/** A Share as the tools speak it: `{party_id, fraction: "1/3"}` or `{party_id, amount_cents}`. */
export type ShareIn = { party_id: string; fraction: string } | { party_id: string; amount_cents: number };
export type ShareOut = { party_id: string; fraction: string } | { party_id: string; amount_cents: number };

const FRACTION = /^(\d+)\/(\d+)$/;

export function sharesFromTool(shares: readonly ShareIn[]): SharesInput {
  const out: SharesInput = {};
  for (const s of shares) {
    if (s.party_id in out) throw new LedgerError("invalid_shares", `Party ${s.party_id} has more than one Share.`);
    if ("fraction" in s) {
      const m = FRACTION.exec(s.fraction.trim());
      if (!m) throw new LedgerError("invalid_shares", `"${s.fraction}" is not a fraction like "1/3".`);
      out[s.party_id] = { rule: "fraction", numerator: Number(m[1]), denominator: Number(m[2]) };
    } else {
      out[s.party_id] = { rule: "amount", amountCents: s.amount_cents };
    }
  }
  return out;
}

export const ruleToTool = (partyId: string, rule: ShareRule): ShareOut =>
  rule.rule === "fraction" ? { party_id: partyId, fraction: `${rule.numerator}/${rule.denominator}` } : { party_id: partyId, amount_cents: rule.amountCents };

export const sharesToTool = (shares: SharesInput): ShareOut[] => Object.entries(shares).map(([id, rule]) => ruleToTool(id, rule));
