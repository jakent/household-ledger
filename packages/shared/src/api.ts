/**
 * The JSON API's requests, as zod schemas the server validates with and the web
 * app imports (docs/spec/api.md). Every object is strict: an unknown field is
 * refused, never ignored. Amounts are integer cents, dates are `YYYY-MM-DD`,
 * ids are strings. Vocabulary is GLOSSARY.md's.
 */
import { z } from "zod";

const id = z.string().min(1);
const cents = z.number().int();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

export const SETTLEMENT_METHODS = ["venmo", "zelle", "cash", "other"] as const;

// Household
export const ShareRuleInput = z.discriminatedUnion("rule", [
  z.strictObject({ rule: z.literal("fraction"), numerator: z.number().int(), denominator: z.number().int() }),
  z.strictObject({ rule: z.literal("amount"), amountCents: cents }),
]);
/** A rule for each non-paying Party, by Party id. */
export const SharesInput = z.record(id, ShareRuleInput);

export const DisplayPreferencesPatch = z.strictObject({
  textSize: z.number().int().min(0).max(3).optional(),
  bold: z.boolean().optional(),
  highContrast: z.boolean().optional(),
});
export type DisplayPreferences = { textSize: number; bold: boolean; highContrast: boolean };

// Categories
const categoryName = z.string().trim().min(1).max(60);
export const NewCategory = z.strictObject({ name: categoryName, shares: SharesInput });
export const CategoryPatch = z.strictObject({ name: categoryName.optional(), shares: SharesInput.optional() });
export const CategoryListQuery = z.strictObject({ includeArchived: z.enum(["true", "false"]).transform((v) => v === "true").optional() });

// Entries
const text = z.string();
export const NewExpense = z.strictObject({
  kind: z.literal("expense"),
  date,
  amountCents: cents,
  description: text.optional(),
  payerPartyId: id,
  paidByPersonId: id.optional(),
  categoryId: id.optional(),
  /** Omit to use the Category's default Shares. */
  shares: SharesInput.optional(),
  scheduleId: id.optional(),
  dueDate: date.optional(),
  sourceChat: text.optional(),
  ynabTransactionId: text.optional(),
  duplicateReason: text.optional(),
});
export const NewSettlement = z.strictObject({
  kind: z.literal("settlement"),
  date,
  amountCents: cents,
  payerPartyId: id,
  payeePartyId: id,
  method: z.enum(SETTLEMENT_METHODS).optional(),
  description: text.optional(),
  sourceChat: text.optional(),
  ynabTransactionId: text.optional(),
  duplicateReason: text.optional(),
});
export const NewEntry = z.discriminatedUnion("kind", [NewExpense, NewSettlement]);

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
export const EntrySearchQuery = z.strictObject({
  text: text.optional(),
  kind: z.enum(["expense", "settlement"]).optional(),
  status: z.enum(["draft", "confirmed"]).optional(),
  hasOpenFlag: flag.optional(),
  hasSourceAgent: flag.optional(),
  hasNotes: flag.optional(),
  categoryId: id.optional(),
  scheduleId: id.optional(),
  /** Inclusive. */
  dateFrom: date.optional(),
  dateTo: date.optional(),
  includeDeleted: flag.optional(),
  cursor: text.optional(),
  limit: z.coerce.number().int().optional(),
});
