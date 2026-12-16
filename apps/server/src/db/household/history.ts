import { and, asc, eq, inArray, or } from "drizzle-orm";
import * as t from "../schema";
import type { Ctx, Tx } from "./context";
import type { HistoryView } from "./types";

type Action = (typeof t.history.$inferInsert)["action"];

/**
 * The one place a History row is written. It always runs in the same
 * transaction as the change it records, and History is never updated or deleted.
 */
export function recordHistory(
  tx: Tx,
  ctx: Ctx,
  h: { subjectKind: HistoryView["subjectKind"]; subjectId: string; action: Action; before: unknown; after: unknown; reason?: string | null; at?: string },
) {
  tx.insert(t.history).values({
    id: ctx.newId(),
    householdId: ctx.householdId,
    subjectKind: h.subjectKind,
    subjectId: h.subjectId,
    action: h.action,
    actorPersonId: ctx.actor.personId,
    channel: ctx.actor.channel,
    at: h.at ?? ctx.now(),
    beforeJson: h.before === null ? null : JSON.stringify(h.before),
    afterJson: h.after === null ? null : JSON.stringify(h.after),
    reason: h.reason ?? null,
  }).run();
}

export function toHistoryView(r: typeof t.history.$inferSelect): HistoryView {
  return {
    id: r.id,
    subjectKind: r.subjectKind,
    subjectId: r.subjectId,
    action: r.action,
    actorPersonId: r.actorPersonId,
    channel: r.channel,
    at: r.at,
    before: r.beforeJson === null ? null : JSON.parse(r.beforeJson),
    after: r.afterJson === null ? null : JSON.parse(r.afterJson),
    reason: r.reason,
  };
}

/** History rows of one subject; an Entry's include those of its Notes. */
export function historyOf(tx: Tx, ctx: Ctx, kind: "entry" | "category" | "schedule", id: string): HistoryView[] {
  const noteIds = kind === "entry" ? tx.select({ id: t.note.id }).from(t.note).where(eq(t.note.entryId, id)).all().map((n) => n.id) : [];
  return tx.select().from(t.history)
    .where(and(
      eq(t.history.householdId, ctx.householdId),
      or(
        and(eq(t.history.subjectKind, kind), eq(t.history.subjectId, id)),
        noteIds.length ? and(eq(t.history.subjectKind, "note"), inArray(t.history.subjectId, noteIds)) : undefined,
      ),
    ))
    .orderBy(asc(t.history.at), asc(t.history.id)).all().map(toHistoryView);
}
