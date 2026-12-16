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
