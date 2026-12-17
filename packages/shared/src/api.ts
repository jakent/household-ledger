/**
 * The JSON API's requests, as zod schemas the server validates with and the web
 * app imports (docs/spec/api.md). Every object is strict: an unknown field is
 * refused, never ignored. Amounts are integer cents, dates are `YYYY-MM-DD`,
 * ids are strings. Vocabulary is GLOSSARY.md's.
 */
import { z } from "zod";
import { isDate } from "./due-dates";
import { MAX_AMOUNT_CENTS, MAX_DESCRIPTION, MAX_END_COUNT, MAX_FRACTION_TERM, MAX_NOTE, MAX_PAGE } from "./limits";

const id = z.string().min(1);
/** An Entry's amount: positive, within the limit. */
const cents = z.number().int().min(1).max(MAX_AMOUNT_CENTS);
const date = z.string().refine(isDate, "Use a real date written YYYY-MM-DD.");

export const SETTLEMENT_METHODS = ["venmo", "zelle", "cash", "other"] as const;

// Household
export const ShareRuleInput = z.discriminatedUnion("rule", [
  z.strictObject({ rule: z.literal("fraction"), numerator: z.number().int().min(0).max(MAX_FRACTION_TERM), denominator: z.number().int().min(1).max(MAX_FRACTION_TERM) }),
  z.strictObject({ rule: z.literal("amount"), amountCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS) }),
]);
/** A rule for each non-paying Party, by Party id. */
export const SharesBody = z.record(id, ShareRuleInput);

export const DisplayPreferencesPatch = z.strictObject({
  textSize: z.number().int().min(0).max(3).optional(),
  bold: z.boolean().optional(),
  highContrast: z.boolean().optional(),
});

// Categories
const categoryName = z.string().trim().min(1).max(60);
export const NewCategory = z.strictObject({ name: categoryName, shares: SharesBody });
export const CategoryPatch = z.strictObject({ name: categoryName.optional(), shares: SharesBody.optional() });
export const CategoryListQuery = z.strictObject({ includeArchived: z.enum(["true", "false"]).transform((v) => v === "true").optional() });

// Entries
const text = z.string();
const description = text.max(MAX_DESCRIPTION);
const noteText = text.max(MAX_NOTE);
export const NewExpense = z.strictObject({
  kind: z.literal("expense"),
  date,
  amountCents: cents,
  description: description.optional(),
  payerPartyId: id,
  paidByPersonId: id.optional(),
  categoryId: id.optional(),
  /** Omit to use the Category's default Shares. */
  shares: SharesBody.optional(),
  scheduleId: id.optional(),
  dueDate: date.optional(),
});
export const NewSettlement = z.strictObject({
  kind: z.literal("settlement"),
  date,
  amountCents: cents,
  payerPartyId: id,
  payeePartyId: id,
  method: z.enum(SETTLEMENT_METHODS).optional(),
  description: description.optional(),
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
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).optional(),
});

/** `null` clears an optional field; an absent one is left alone. */
export const EntryPatch = z.strictObject({
  date: date.optional(),
  amountCents: cents.optional(),
  description: description.optional(),
  payerPartyId: id.optional(),
  paidByPersonId: id.nullable().optional(),
  categoryId: id.nullable().optional(),
  /** Expense: replaces every Share. */
  shares: SharesBody.optional(),
  /** Expense: after a payer change, take the Shares from the Category's defaults. */
  reapplyCategoryDefaults: z.boolean().optional(),
  payeePartyId: id.optional(),
  settlementMethod: z.enum(SETTLEMENT_METHODS).nullable().optional(),
});
export const ConfirmEntries = z.strictObject({ ids: z.array(id).min(1).max(MAX_PAGE) });
export const RestoreEntry = z.strictObject({ duplicateReason: text.optional() });
export const LinkSchedule = z.strictObject({ scheduleId: id, dueDate: date.optional() });

// Schedules
export const EndConditionInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("count"), count: z.number().int().min(1).max(MAX_END_COUNT) }),
  z.strictObject({ kind: z.literal("date"), date }),
  z.strictObject({ kind: z.literal("total"), totalCents: cents }),
]);
const scheduleDescription = z.string().trim().min(1).max(MAX_DESCRIPTION);
const dayOfMonth = z.number().int().min(1).max(28);
export const NewSchedule = z.strictObject({
  description: scheduleDescription,
  amountCents: cents,
  payerPartyId: id,
  categoryId: id,
  dayOfMonth,
  /** On `dayOfMonth`; a date in the past is caught up by the clock. */
  firstDueDate: date,
  /** Omit to use the Category's defaults. */
  shares: SharesBody.optional(),
  end: EndConditionInput.optional(),
});
/** An absent field is left alone. */
export const SchedulePatch = z.strictObject({
  description: scheduleDescription.optional(),
  amountCents: cents.optional(),
  payerPartyId: id.optional(),
  categoryId: id.optional(),
  dayOfMonth: dayOfMonth.optional(),
  /** Replaces every rule. A payer change needs it. */
  shares: SharesBody.optional(),
  /** `{kind: "none"}` removes the end condition. */
  end: EndConditionInput.optional(),
});
export const DueDateBody = z.strictObject({ dueDate: date });

// Notes and Flags
export const NoteBody = z.strictObject({ body: noteText });
export const RaiseFlag = z.strictObject({ note: noteText });
export const ResolveFlag = z.strictObject({ note: noteText.optional() });

// Balance
export const BalanceQuery = z.strictObject({
  /** Ids of Drafts to count as confirmed, comma separated: a preview, nothing is written. */
  assumeConfirmed: text.transform((v) => v.split(",").filter(Boolean)).pipe(z.array(id).max(MAX_PAGE)).optional(),
});

// Account and sign-in (docs/spec/auth.md)
const personName = z.string().trim().min(1).max(60);
/** A passkey's or an agent token's name. */
export const NameBody = z.strictObject({ name: personName });
export const NewInvite = z.strictObject({ partyId: id, displayName: personName });
export const NewRecoveryLink = z.strictObject({ personId: id });
/** The authenticator's reply is the WebAuthn library's to check: only its id is required here, the rest passes through. */
const authenticatorResponse = z.looseObject({ id: z.string() });
export const RegisterOptions = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("setup"), setupToken: z.string().default(""), partyId: id, displayName: personName }),
  z.strictObject({ intent: z.literal("invite"), token: z.string() }),
  z.strictObject({ intent: z.literal("recovery"), token: z.string() }),
  z.strictObject({ intent: z.literal("addPasskey") }),
]);
export const RegisterVerify = z.strictObject({ name: personName, response: authenticatorResponse });
export const LoginVerify = z.strictObject({ response: authenticatorResponse });
