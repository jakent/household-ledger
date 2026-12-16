import { resolveShares, type ShareRule } from "@hl/shared";
import { eq } from "drizzle-orm";
import { LedgerError } from "../../errors";
import { columnsToRule } from "../rules";
import * as t from "../schema";
import { householdPartyIds, requireParty, type Ctx, type Tx } from "./context";
import type { SharesInput } from "./types";

/** Resolves Shares at write time; any problem with the rules or the total is `invalid_shares`. */
export function resolveOrThrow(tx: Tx, ctx: Ctx, amountCents: number, payerPartyId: string, rules: SharesInput) {
  for (const partyId of Object.keys(rules)) requireParty(tx, ctx, partyId);
  const result = resolveShares({ amountCents, payerPartyId, partyIds: householdPartyIds(tx, ctx), rules });
  if (!result.ok) {
    throw new LedgerError("invalid_shares", `These Shares cannot be used: ${result.error.code}.`, { reason: result.error });
  }
  return result.owedCents;
}

/** A Category's default rules, by Party. */
export function categoryRules(tx: Tx, categoryId: string): SharesInput {
  const rules: SharesInput = {};
  for (const r of tx.select().from(t.categoryShare).where(eq(t.categoryShare.categoryId, categoryId)).all()) {
    rules[r.partyId] = columnsToRule(r) as ShareRule;
  }
  return rules;
}
