import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { ZodRawShape } from "zod";
import type { HouseholdDb } from "../db/household";
import { z } from "zod";
import { MAX_AMOUNT_CENTS, MAX_DESCRIPTION, MAX_FRACTION_TERM, MAX_NOTE, MAX_PAGE } from "@hl/shared";
import type { DraftPatch, NewExpense, SearchQuery } from "../db/household";
import { sharesFromTool, sharesToTool, toSnake, type ShareIn } from "./convert";
import { pairsOut, previewOf } from "./previews";
import { toToolError } from "./errors";

export interface Household {
  id: string;
  name: string;
  timeZone: string;
  parties: { id: string; name: string; people: { id: string; displayName: string }[] }[];
}

export interface ToolDeps {
  hdb: HouseholdDb;
  household: Household;
  you: { person: { id: string; partyId: string; displayName: string }; agentName: string };
}

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

/** The one place a handler's result or thrown refusal becomes a tool result. */
export function defineTool<S extends ZodRawShape>(
  server: McpServer,
  name: string,
  config: { title: string; description: string; input: S; readOnly: boolean; destructive?: boolean },
  handler: (args: import("zod").infer<import("zod").ZodObject<S>>) => unknown,
) {
  const annotations: ToolAnnotations = config.readOnly ? { readOnlyHint: true, openWorldHint: false } : { readOnlyHint: false, destructiveHint: config.destructive ?? false, openWorldHint: false };
  server.registerTool(name, { title: config.title, description: config.description, inputSchema: config.input, annotations }, (async (args: never) => {
    try {
      return text(toSnake(await handler(args)));
    } catch (err) {
      return { ...text(toSnake(toToolError(err))), isError: true };
    }
  }) as never);
}

const Id = z.string().min(1);
/** A "n/d" string whose numbers are within the limit; a string that is not a fraction is left to `sharesFromTool` to refuse. */
const withinTerms = (v: string) => (v.match(/\d+/g) ?? []).every((n) => Number(n) <= MAX_FRACTION_TERM);
const Day = z.string().describe("YYYY-MM-DD");
const Cents = z.number().int().min(1).max(MAX_AMOUNT_CENTS).describe("Integer cents, at least 1.");
const ShareSchema = z.union([
  z.object({ party_id: Id, fraction: z.string().refine(withinTerms, `Each side of the fraction is at most ${MAX_FRACTION_TERM}.`).describe('"1/3"') }),
  z.object({ party_id: Id, amount_cents: Cents }),
]);
const SharesField = z.array(ShareSchema).describe("The Shares of the Parties that do not pay: the Category defaults are used when omitted.");
const MAX_BATCH = 50;
/** Free-text caps, so one call cannot fill a Household's ledger with prose. */
const Description = z.string().max(MAX_DESCRIPTION);
const SourceChat = z.string().max(500);
const DuplicateReason = z.string().max(500);
const NoteBody = z.string().min(1).max(MAX_NOTE);
const Method = z.enum(["venmo", "zelle", "cash", "other"]);

const ExpenseItem = z.object({
  date: Day,
  amount_cents: Cents,
  description: Description.optional(),
  payer_party_id: Id,
  paid_by_person_id: Id.optional().describe("Who paid, if a Person of the payer Party."),
  category_id: Id.optional(),
  shares: SharesField.optional(),
  schedule_id: Id.optional().describe("The Schedule this Expense pays; give due_date with it."),
  due_date: Day.optional(),
  source_chat: SourceChat.optional().describe("A short name for the chat, shown to the Person."),
  ynab_transaction_id: z.string().optional(),
  duplicate_reason: DuplicateReason.optional().describe("Only after the Person says a held YNAB transaction is meant to be on a second Entry; their words."),
});

const without = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** The ids in a batch (`entry_ids`) each get a result: one refusal never stops the rest. */
function each<T>(ids: readonly string[], run: (id: string) => T) {
  return ids.map((id) => {
    try {
      return { entryId: id, ok: true as const, ...run(id) };
    } catch (err) {
      return { entryId: id, ok: false as const, error: toToolError(err) };
    }
  });
}

const summary = (e: { id: string; kind: string; status: string; date: string; amountCents: number; description: string }) => ({
  id: e.id, kind: e.kind, status: e.status, date: e.date, amountCents: e.amountCents, description: e.description,
});

export function registerTools(server: McpServer, { hdb, household, you }: ToolDeps) {
  const yourPartyId = you.person.partyId;
  const pairs = (list: Parameters<typeof pairsOut>[2]) => pairsOut(household, yourPartyId, list);
  /** The preview of an Entry that now exists, or why it could not be built: the write it follows has happened either way. */
  const previewOrError = (entryId: string) => {
    try {
      return { preview: previewOf(hdb, household, yourPartyId, entryId) };
    } catch (err) {
      return { previewError: toToolError(err) };
    }
  };

  // ── Read ─────────────────────────────────────────────────────────────
  defineTool(server, "get_household", {
    title: "The Household",
    description: "Parties with their People, Categories with their default Shares, the Household time zone, and who you are (the Person whose token this is, and their Party). Call this first.",
    input: {},
    readOnly: true,
  }, () => ({
    id: household.id,
    name: household.name,
    timeZone: household.timeZone,
    parties: household.parties,
    categories: hdb.listCategories().map((c) => ({ id: c.id, name: c.name, shares: sharesToTool(c.shares) })),
    you: { personId: you.person.id, displayName: you.person.displayName, partyId: you.person.partyId, agentName: you.agentName },
  }));

  defineTool(server, "get_balance", {
    title: "The Balance",
    description: "What each pair of Parties owes (confirmed Entries only), with the number of Drafts waiting and open Flags. your_party_id is your Party.",
    input: {},
    readOnly: true,
  }, () => {
    const b = hdb.getBalance();
    return { yourPartyId, pairs: pairs(b.pairs), draftCount: b.draftCount, openFlagCount: b.openFlagCount };
  });

  defineTool(server, "search_entries", {
    title: "Search Entries",
    description: "Find Entries by words (description, Category, Notes, payer, amount like 142.37, date like 2026-12) and filters; newest first. Pass next_cursor back as cursor for more.",
    input: {
      query: z.string().optional(),
      kind: z.enum(["expense", "settlement"]).optional(),
      status: z.enum(["draft", "confirmed"]).optional(),
      has_open_flag: z.boolean().optional(),
      has_source_agent: z.boolean().optional(),
      has_notes: z.boolean().optional(),
      category_id: Id.optional(),
      schedule_id: Id.optional(),
      date_from: Day.optional(),
      date_to: Day.optional(),
      include_deleted: z.boolean().optional(),
      cursor: z.string().optional(),
      limit: z.number().int().min(1).max(MAX_PAGE).optional(),
    },
    readOnly: true,
  }, (a) => {
    const r = hdb.search(without<SearchQuery>({
      text: a.query, kind: a.kind, status: a.status, hasOpenFlag: a.has_open_flag, hasSourceAgent: a.has_source_agent, hasNotes: a.has_notes,
      categoryId: a.category_id, scheduleId: a.schedule_id, dateFrom: a.date_from, dateTo: a.date_to, includeDeleted: a.include_deleted, cursor: a.cursor, limit: a.limit,
    }));
    return r;
  });

  defineTool(server, "get_entry", {
    title: "One Entry",
    description: "An Entry with its Shares, Source (source_agent, source_chat, ynab_transaction_id), Notes, Flags and History.",
    input: { entry_id: Id },
    readOnly: true,
  }, (a) => hdb.getEntry(a.entry_id));

  defineTool(server, "list_schedules", {
    title: "Schedules",
    description: "Each Schedule with its preview: next Due date and amount, paid so far, what remains, and the projected last posting. Schedules are changed in the app, not here.",
    input: {},
    readOnly: true,
  }, () => ({ schedules: hdb.listSchedules() }));

  defineTool(server, "check_ynab_transactions", {
    title: "Check YNAB transactions",
    description: "For each YNAB transaction id, the live Entry (any status) that holds it, or null. Check before drafting from YNAB.",
    input: { ids: z.array(z.string().min(1)).min(1).max(500) },
    readOnly: true,
  }, (a) => ({ results: hdb.checkYnabTransactions(a.ids) }));

  // ── Write ────────────────────────────────────────────────────────────
  defineTool(server, "draft_expenses", {
    title: "Draft Expenses",
    description: `Create a Draft Expense for each item (up to ${MAX_BATCH}); each succeeds or fails on its own. Returns a preview per item, to show the Person exactly as given, and the Balance as it would be after confirming all the new Drafts. Nothing counts until a Person confirms.`,
    input: { items: z.array(ExpenseItem).min(1).max(MAX_BATCH) },
    readOnly: false,
  }, (a) => {
    const created: string[] = [];
    const items = a.items.map((item, index) => {
      try {
        const e = hdb.createExpense(without<NewExpense>({
          date: item.date, amountCents: item.amount_cents, description: item.description, payerPartyId: item.payer_party_id, paidByPersonId: item.paid_by_person_id,
          categoryId: item.category_id, shares: item.shares && sharesFromTool(item.shares as ShareIn[]), scheduleId: item.schedule_id, dueDate: item.due_date,
          sourceChat: item.source_chat, ynabTransactionId: item.ynab_transaction_id, duplicateReason: item.duplicate_reason,
        }) as NewExpense);
        created.push(e.id);
        return { index, ok: true, entryId: e.id, ...previewOrError(e.id) };
      } catch (err) {
        return { index, ok: false, error: toToolError(err) };
      }
    });
    try {
      return { items, balance: { now: pairs(hdb.getBalance().pairs), after: pairs(hdb.getBalance({ assumeConfirmed: created }).pairs) } };
    } catch (err) {
      return { items, balance: null, balanceError: toToolError(err) };
    }
  });

  defineTool(server, "draft_settlement", {
    title: "Draft a Settlement",
    description: "Create a Draft Settlement: a payment from one Party to another. Returns a preview to show the Person exactly as given.",
    input: {
      date: Day, amount_cents: Cents, payer_party_id: Id, payee_party_id: Id, method: Method.optional(), description: Description.optional(),
      source_chat: SourceChat.optional(), ynab_transaction_id: z.string().optional(), duplicate_reason: DuplicateReason.optional(),
    },
    readOnly: false,
  }, (a) => {
    const e = hdb.createSettlement(without({
      date: a.date, amountCents: a.amount_cents, payerPartyId: a.payer_party_id, payeePartyId: a.payee_party_id, method: a.method, description: a.description,
      sourceChat: a.source_chat, ynabTransactionId: a.ynab_transaction_id, duplicateReason: a.duplicate_reason,
    }) as Parameters<typeof hdb.createSettlement>[0]);
    return { entryId: e.id, ...previewOrError(e.id) };
  });

  defineTool(server, "edit_draft", {
    title: "Edit a Draft",
    description: "Change a Draft (never a confirmed Entry: not_a_draft). Send only the fields to change; null clears paid_by_person_id, category_id, source_chat, ynab_transaction_id and schedule_id. Returns a fresh preview.",
    input: {
      entry_id: Id,
      date: Day.optional(), amount_cents: Cents.optional(), description: Description.optional(), payer_party_id: Id.optional(),
      paid_by_person_id: Id.nullable().optional(), category_id: Id.nullable().optional(), shares: SharesField.optional(),
      reapply_category_defaults: z.boolean().optional().describe("After a payer change, take the Shares from the Category defaults."),
      payee_party_id: Id.optional(), settlement_method: Method.nullable().optional(),
      source_chat: SourceChat.nullable().optional(), ynab_transaction_id: z.string().nullable().optional(), duplicate_reason: DuplicateReason.optional(),
      schedule_id: Id.nullable().optional().describe("Link the Draft to a Schedule (with due_date), or null to unlink."),
      due_date: Day.optional(),
    },
    readOnly: false,
  }, (a) => {
    hdb.editDraft(a.entry_id, without<DraftPatch>({
      date: a.date, amountCents: a.amount_cents, description: a.description, payerPartyId: a.payer_party_id, paidByPersonId: a.paid_by_person_id,
      categoryId: a.category_id, shares: a.shares && sharesFromTool(a.shares as ShareIn[]), reapplyCategoryDefaults: a.reapply_category_defaults,
      payeePartyId: a.payee_party_id, settlementMethod: a.settlement_method, sourceChat: a.source_chat, ynabTransactionId: a.ynab_transaction_id, duplicateReason: a.duplicate_reason,
      scheduleId: a.schedule_id, dueDate: a.due_date,
    }));
    return { entryId: a.entry_id, ...previewOrError(a.entry_id) };
  });

  defineTool(server, "discard", {
    title: "Discard Drafts",
    description: "Discard Drafts (never a confirmed Entry). A result per id.",
    input: { entry_ids: z.array(Id).min(1).max(MAX_BATCH) },
    readOnly: false,
    destructive: true,
  }, (a) => ({ results: each(a.entry_ids, (id) => (hdb.discardEntry(id), {})) }));

  defineTool(server, "confirm", {
    title: "Confirm Drafts",
    description: "Confirm Drafts as the Person whose token this is: only after that Person has said yes in chat, and only the ids they agreed to. A result per id (confirmed, or why not) and the Balance after.",
    input: { entry_ids: z.array(Id).min(1).max(MAX_BATCH) },
    readOnly: false,
    destructive: true,
  }, (a) => {
    const results = each(a.entry_ids, (id) => ({ entry: summary(hdb.confirmEntry(id)) }));
    try {
      return { results, balance: { yourPartyId, pairs: pairs(hdb.getBalance().pairs) } };
    } catch (err) {
      return { results, balance: null, balanceError: toToolError(err) };
    }
  });

  defineTool(server, "add_note", {
    title: "Add a Note",
    description: "Add a Note to an Entry, written as the Person whose token this is.",
    input: { entry_id: Id, body: NoteBody },
    readOnly: false,
  }, (a) => hdb.addNote(a.entry_id, a.body));

  defineTool(server, "edit_note", {
    title: "Edit a Note",
    description: "Change the text of a Note you wrote (not_note_author otherwise).",
    input: { note_id: Id, body: NoteBody },
    readOnly: false,
  }, (a) => hdb.editNote(a.note_id, a.body));

  defineTool(server, "delete_note", {
    title: "Delete a Note",
    description: "Delete a Note you wrote (not_note_author otherwise). Its text stays in History.",
    input: { note_id: Id },
    readOnly: false,
  }, (a) => hdb.deleteNote(a.note_id));

  defineTool(server, "raise_flag", {
    title: "Raise a Flag",
    description: "Mark a confirmed Entry as looking wrong, with a Note saying why. Only when the Person says it looks wrong.",
    input: { entry_id: Id, note: NoteBody },
    readOnly: false,
  }, (a) => hdb.raiseFlag(a.entry_id, a.note));

  defineTool(server, "resolve_flag", {
    title: "Resolve a Flag",
    description: "Resolve the open Flag on an Entry, optionally with a Note. Not by the Person who raised it.",
    input: { entry_id: Id, note: z.string().max(MAX_NOTE).optional() },
    readOnly: false,
  }, (a) => hdb.resolveFlag(a.entry_id, a.note === undefined ? {} : { note: a.note }));
}
