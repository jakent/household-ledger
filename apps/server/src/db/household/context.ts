import { isDate, isDueDate, MAX_AMOUNT_CENTS } from "@hl/shared";
import { and, eq } from "drizzle-orm";
import { LedgerError } from "../../errors";
import type { Db } from "../client";
import * as t from "../schema";
import { CHANNELS, type Actor } from "./types";

/** A transaction handle: every public `HouseholdDb` method does all its reading and writing through one. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** What every operation needs: the Household it is scoped to, who is acting, and the clock and id seams. */
export interface Ctx {
  db: Db;
  householdId: string;
  actor: Actor;
  now: () => string;
  newId: () => string;
}

export const inTransaction = <T>(ctx: Ctx, fn: (tx: Tx) => T): T => ctx.db.transaction((tx) => fn(tx));

const notFound = (what: string, id: string) => new LedgerError("not_found", `${what} ${id} not found.`, { what, id });

/**
 * Scoped lookups. An id from another Household is indistinguishable from one
 * that does not exist: `not_found`. These are the only way a write reaches an
 * id a caller supplied.
 */
export function requireParty(tx: Tx, ctx: Ctx, id: string) {
  const row = tx.select().from(t.party).where(and(eq(t.party.id, id), eq(t.party.householdId, ctx.householdId))).get();
  if (!row) throw notFound("Party", id);
  return row;
}

export function requirePerson(tx: Tx, ctx: Ctx, id: string) {
  const row = tx.select().from(t.person).where(and(eq(t.person.id, id), eq(t.person.householdId, ctx.householdId))).get();
  if (!row) throw notFound("Person", id);
  return row;
}

export function requireCategory(tx: Tx, ctx: Ctx, id: string) {
  const row = tx.select().from(t.category).where(and(eq(t.category.id, id), eq(t.category.householdId, ctx.householdId))).get();
  if (!row) throw notFound("Category", id);
  return row;
}

export function requireSchedule(tx: Tx, ctx: Ctx, id: string) {
  const row = tx.select().from(t.schedule).where(and(eq(t.schedule.id, id), eq(t.schedule.householdId, ctx.householdId))).get();
  if (!row || row.deletedAt) throw notFound("Schedule", id);
  return row;
}

/** The Schedule row, deleted or not (its History outlives it). */
export function requireScheduleRowAnyState(tx: Tx, ctx: Ctx, id: string) {
  const row = tx.select().from(t.schedule).where(and(eq(t.schedule.id, id), eq(t.schedule.householdId, ctx.householdId))).get();
  if (!row) throw notFound("Schedule", id);
  return row;
}

/** The Entry row, deleted or not. */
export function requireEntryRow(tx: Tx, ctx: Ctx, id: string) {
  const row = tx.select().from(t.entry).where(and(eq(t.entry.id, id), eq(t.entry.householdId, ctx.householdId))).get();
  if (!row) throw notFound("Entry", id);
  return row;
}

/** The Entry row, refused with `entry_deleted` if it was discarded or deleted. */
export function requireLiveEntryRow(tx: Tx, ctx: Ctx, id: string) {
  const row = requireEntryRow(tx, ctx, id);
  if (row.deletedAt) throw new LedgerError("entry_deleted", `Entry ${id} is deleted.`);
  return row;
}

/** A Category new work may use: archived ones are refused for the UI and agents (an import may still use them). */
export function requireUsableCategory(tx: Tx, ctx: Ctx, id: string) {
  const row = requireCategory(tx, ctx, id);
  if (row.archivedAt && (ctx.actor.channel === "ui" || ctx.actor.channel === "mcp")) {
    throw new LedgerError("category_archived", `Category ${row.name} is archived.`, { categoryId: id });
  }
  return row;
}

/** The paying Person must be one of the payer Party's People. */
export function requirePayingPerson(tx: Tx, ctx: Ctx, personId: string, payerPartyId: string) {
  const person = requirePerson(tx, ctx, personId);
  if (person.partyId !== payerPartyId) throw new LedgerError("invalid_input", "The paying Person must belong to the paying Party.");
}

/** Refuses an actor of the wrong shape: see `Actor`. */
export function assertActorShape(actor: Actor) {
  const bad = (why: string) => new LedgerError("invalid_input", `Invalid actor: ${why}.`);
  const a = actor as { channel: string; personId: string | null; agentName?: string };
  if (!(CHANNELS as readonly string[]).includes(a.channel)) throw bad("unknown channel");
  if (a.channel === "ui" && !a.personId) throw bad("ui needs a Person");
  if (a.channel === "mcp" && (!a.personId || !a.agentName?.trim())) throw bad("mcp needs a Person and an agent name");
  if ((a.channel === "schedule" || a.channel === "import") && a.personId !== null) throw bad(`${a.channel} has no Person`);
}

/** A Note through its Entry, so a Note of another Household is never reachable. */
export function requireNoteRow(tx: Tx, ctx: Ctx, id: string) {
  const row = tx
    .select({ note: t.note })
    .from(t.note)
    .innerJoin(t.entry, eq(t.note.entryId, t.entry.id))
    .where(and(eq(t.note.id, id), eq(t.entry.householdId, ctx.householdId)))
    .get();
  if (!row) throw notFound("Note", id);
  return row.note;
}

export function householdPartyIds(tx: Tx, ctx: Ctx): string[] {
  return tx.select({ id: t.party.id }).from(t.party).where(eq(t.party.householdId, ctx.householdId)).all().map((r) => r.id).sort();
}

export function requireActorPerson(ctx: Ctx): string {
  if (!ctx.actor.personId) throw new LedgerError("actor_required", "This needs a Person; a Schedule posting or import cannot do it.");
  return ctx.actor.personId;
}

/** Agents may act on Drafts only: anything else is `not_a_draft`. */
export function requireDraftIfAgent(ctx: Ctx, status: "draft" | "confirmed") {
  if (ctx.actor.channel === "mcp" && status !== "draft") {
    throw new LedgerError("not_a_draft", "Agents can only change Drafts; a confirmed Entry is changed in the app.");
  }
}

export function assertAmount(amountCents: number) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) {
    throw new LedgerError("invalid_input", `The amount must be a whole number of cents from 1 to ${MAX_AMOUNT_CENTS}.`);
  }
}

export function assertText(value: string | undefined | null, max: number, what: string) {
  if (value != null && value.length > max) throw new LedgerError("invalid_input", `${what} is at most ${max} characters.`);
}

export function assertDate(date: string, field = "date") {
  if (!isDate(date)) {
    throw new LedgerError("invalid_input", `${field} must be a real date written YYYY-MM-DD.`);
  }
}

/** A Due date given for a Schedule must be a real one: on its day of the month, not before its first Due date. */
export function assertDueDateOfSchedule(schedule: typeof t.schedule.$inferSelect, dueDate: string) {
  if (!isDueDate(schedule, dueDate)) {
    throw new LedgerError("invalid_due_date", `${dueDate} is not a Due date of that Schedule (day ${schedule.dayOfMonth} of the month, from ${schedule.firstDueDate}).`, {
      scheduleId: schedule.id, dueDate,
    });
  }
}

/** `source_import` is the import's alone: no other channel may write it. */
export function refuseSourceImportUnlessImport(ctx: Ctx, input: { sourceImport?: unknown }) {
  if (ctx.actor.channel !== "import" && input.sourceImport !== undefined) {
    throw new LedgerError("invalid_input", "Only the import may set sourceImport.", { fields: ["sourceImport"] });
  }
}

/** A Person's own entries have no Source (GLOSSARY): the UI may not write these, whatever adapter it comes through. */
export function refuseSourceFromUi(ctx: Ctx, input: { sourceChat?: unknown; ynabTransactionId?: unknown; duplicateReason?: unknown; sourceImport?: unknown }) {
  refuseSourceImportUnlessImport(ctx, input);
  if (ctx.actor.channel !== "ui") return;
  const given = (["sourceChat", "ynabTransactionId", "duplicateReason"] as const).filter((k) => input[k] !== undefined);
  if (given.length) throw new LedgerError("invalid_input", `An Entry written by a Person has no Source: ${given.join(", ")} not allowed.`, { fields: given });
}
