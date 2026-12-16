import { and, asc, eq, isNull } from "drizzle-orm";
import { columnsToRule } from "../rules";
import * as t from "../schema";
import { requireEntryRow, type Ctx, type Tx } from "./context";
import type { EntryView, EntrySummary, FlagView, NoteView, ShareView } from "./types";

export function toFlagView(r: typeof t.flag.$inferSelect): FlagView {
  return { ...r };
}

export function toNoteView(r: typeof t.note.$inferSelect): NoteView {
  return { ...r, body: r.deletedAt ? null : r.body };
}

export function toSummary(r: typeof t.entry.$inferSelect): EntrySummary {
  return { id: r.id, kind: r.kind, status: r.status, date: r.date, amountCents: r.amountCents, description: r.description };
}

export function entryView(tx: Tx, row: typeof t.entry.$inferSelect): EntryView {
  const shares: ShareView[] = tx
    .select()
    .from(t.share)
    .where(eq(t.share.entryId, row.id))
    .orderBy(asc(t.share.partyId))
    .all()
    .map((s) => ({ partyId: s.partyId, rule: columnsToRule(s), owedCents: s.owedCents }));
  const flag = tx.select().from(t.flag).where(and(eq(t.flag.entryId, row.id), isNull(t.flag.resolvedAt))).get();
  return {
    id: row.id, kind: row.kind, status: row.status, payerPartyId: row.payerPartyId, paidByPersonId: row.paidByPersonId,
    payeePartyId: row.payeePartyId, date: row.date, amountCents: row.amountCents, description: row.description,
    categoryId: row.categoryId, scheduleId: row.scheduleId, dueDate: row.dueDate, settlementMethod: row.settlementMethod,
    sourceAgent: row.sourceAgent, sourceChat: row.sourceChat, ynabTransactionId: row.ynabTransactionId,
    duplicateReason: row.duplicateReason, sourceImport: row.sourceImport, createdByPersonId: row.createdByPersonId,
    createdChannel: row.createdChannel, confirmedByPersonId: row.confirmedByPersonId, confirmedAt: row.confirmedAt,
    createdAt: row.createdAt, updatedAt: row.updatedAt, deletedAt: row.deletedAt, shares,
    openFlag: flag ? toFlagView(flag) : null,
  };
}

/** The Entry as it stands now, Shares and open Flag included: also the History snapshot. */
export function loadEntryView(tx: Tx, ctx: Ctx, id: string): EntryView {
  return entryView(tx, requireEntryRow(tx, ctx, id));
}
