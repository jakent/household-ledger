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
export const SharesBody = z.record(id, ShareRuleInput);

export const DisplayPreferencesPatch = z.strictObject({
  textSize: z.number().int().min(0).max(3).optional(),
  bold: z.boolean().optional(),
  highContrast: z.boolean().optional(),
});
export type DisplayPreferences = { textSize: number; bold: boolean; highContrast: boolean };

// Categories
const categoryName = z.string().trim().min(1).max(60);
export const NewCategory = z.strictObject({ name: categoryName, shares: SharesBody });
export const CategoryPatch = z.strictObject({ name: categoryName.optional(), shares: SharesBody.optional() });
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
  shares: SharesBody.optional(),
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

/** `null` clears an optional field; an absent one is left alone. */
export const EntryPatch = z.strictObject({
  date: date.optional(),
  amountCents: cents.optional(),
  description: text.optional(),
  payerPartyId: id.optional(),
  paidByPersonId: id.nullable().optional(),
  categoryId: id.nullable().optional(),
  /** Expense: replaces every Share. */
  shares: SharesBody.optional(),
  /** Expense: after a payer change, take the Shares from the Category's defaults. */
  reapplyCategoryDefaults: z.boolean().optional(),
  payeePartyId: id.optional(),
  settlementMethod: z.enum(SETTLEMENT_METHODS).nullable().optional(),
  sourceChat: text.nullable().optional(),
  ynabTransactionId: text.nullable().optional(),
  duplicateReason: text.optional(),
});
export const ConfirmEntries = z.strictObject({ ids: z.array(id).min(1).max(200) });
export const RestoreEntry = z.strictObject({ duplicateReason: text.optional() });
export const LinkSchedule = z.strictObject({ scheduleId: id, dueDate: date.optional() });

// Notes and Flags
export const NoteBody = z.strictObject({ body: text });
export const RaiseFlag = z.strictObject({ note: text });
export const ResolveFlag = z.strictObject({ note: text.optional() });

// Balance
export const BalanceQuery = z.strictObject({
  /** Ids of Drafts to count as confirmed, comma separated: a preview, nothing is written. */
  assumeConfirmed: text.transform((v) => v.split(",").filter(Boolean)).optional(),
});
