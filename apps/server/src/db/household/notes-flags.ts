import { MAX_NOTE } from "@hl/shared";
import { and, eq, isNull } from "drizzle-orm";
import { LedgerError } from "../../errors";
import * as t from "../schema";
import { inTransaction, assertText, requireActorPerson, requireLiveEntryRow, requireNoteRow, type Ctx, type Tx } from "./context";
import { recordHistory } from "./history";
import type { FlagView, NoteView } from "./types";
import { loadEntryView, toFlagView, toNoteView } from "./views";

const noteSnapshot = (r: typeof t.note.$inferSelect) => ({ ...r });

function nonEmpty(body: string): string {
  assertText(body, MAX_NOTE, "A Note");
  if (!body.trim()) throw new LedgerError("invalid_input", "A Note cannot be empty.");
  return body.trim();
}

/** Inserts a Note and its History row; callers have already checked the Entry. */
function insertNote(tx: Tx, ctx: Ctx, entryId: string, authorPersonId: string, body: string): NoteView {
  const id = ctx.newId();
  tx.insert(t.note).values({ id, entryId, authorPersonId, channel: ctx.actor.channel, body, createdAt: ctx.now() }).run();
  const row = tx.select().from(t.note).where(eq(t.note.id, id)).get()!;
  recordHistory(tx, ctx, { subjectKind: "note", subjectId: id, action: "create", before: null, after: noteSnapshot(row) });
  return toNoteView(row);
}

function ownNote(tx: Tx, ctx: Ctx, noteId: string) {
  const personId = requireActorPerson(ctx);
  const note = requireNoteRow(tx, ctx, noteId);
  requireLiveEntryRow(tx, ctx, note.entryId);
  if (note.deletedAt) throw new LedgerError("not_found", `Note ${noteId} not found.`);
  if (note.authorPersonId !== personId) throw new LedgerError("not_note_author", "Only a Note's author can change it.");
  return note;
}

export const notes = {
  add: (ctx: Ctx, entryId: string, body: string): NoteView =>
    inTransaction(ctx, (tx) => {
      const personId = requireActorPerson(ctx);
      requireLiveEntryRow(tx, ctx, entryId);
      return insertNote(tx, ctx, entryId, personId, nonEmpty(body));
    }),

  edit: (ctx: Ctx, noteId: string, body: string): NoteView =>
    inTransaction(ctx, (tx) => {
      const before = ownNote(tx, ctx, noteId);
      tx.update(t.note).set({ body: nonEmpty(body), editedAt: ctx.now() }).where(eq(t.note.id, noteId)).run();
      const after = tx.select().from(t.note).where(eq(t.note.id, noteId)).get()!;
      recordHistory(tx, ctx, { subjectKind: "note", subjectId: noteId, action: "edit", before: noteSnapshot(before), after: noteSnapshot(after) });
      return toNoteView(after);
    }),

  /** The row stays as a marker (body hidden in views); History keeps the text. */
  delete: (ctx: Ctx, noteId: string): NoteView =>
    inTransaction(ctx, (tx) => {
      const before = ownNote(tx, ctx, noteId);
      tx.update(t.note).set({ deletedAt: ctx.now() }).where(eq(t.note.id, noteId)).run();
      const after = tx.select().from(t.note).where(eq(t.note.id, noteId)).get()!;
      recordHistory(tx, ctx, { subjectKind: "note", subjectId: noteId, action: "delete", before: noteSnapshot(before), after: noteSnapshot(after) });
      return toNoteView(after);
    }),
};

export const flags = {
  raise: (ctx: Ctx, entryId: string, noteBody: string): FlagView =>
    inTransaction(ctx, (tx) => {
      const personId = requireActorPerson(ctx);
      const row = requireLiveEntryRow(tx, ctx, entryId);
      if (row.status !== "confirmed") throw new LedgerError("flag_on_draft", "Only a confirmed Entry can be flagged.");
      if (tx.select().from(t.flag).where(and(eq(t.flag.entryId, entryId), isNull(t.flag.resolvedAt))).get()) {
        throw new LedgerError("flag_already_open", `Entry ${entryId} already has an open Flag.`);
      }
      const body = nonEmpty(noteBody);
      const before = loadEntryView(tx, ctx, entryId);
      const note = insertNote(tx, ctx, entryId, personId, body);
      const id = ctx.newId();
      tx.insert(t.flag).values({ id, entryId, raisedByPersonId: personId, raisedAt: ctx.now(), noteId: note.id }).run();
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: entryId, action: "flag", before, after: loadEntryView(tx, ctx, entryId) });
      return toFlagView(tx.select().from(t.flag).where(eq(t.flag.id, id)).get()!);
    }),

  resolve: (ctx: Ctx, entryId: string, opts: { note?: string }): FlagView =>
    inTransaction(ctx, (tx) => {
      const personId = requireActorPerson(ctx);
      requireLiveEntryRow(tx, ctx, entryId);
      const flag = tx.select().from(t.flag).where(and(eq(t.flag.entryId, entryId), isNull(t.flag.resolvedAt))).get();
      if (!flag) throw new LedgerError("not_found", `Entry ${entryId} has no open Flag.`);
      if (flag.raisedByPersonId === personId) throw new LedgerError("cannot_resolve_own_flag", "Another Person has to resolve a Flag you raised.");
      assertText(opts.note, MAX_NOTE, "A Note");
      const before = loadEntryView(tx, ctx, entryId);
      const resolutionNoteId = opts.note?.trim() ? insertNote(tx, ctx, entryId, personId, opts.note.trim()).id : null;
      tx.update(t.flag).set({ resolvedByPersonId: personId, resolvedAt: ctx.now(), resolutionNoteId }).where(eq(t.flag.id, flag.id)).run();
      recordHistory(tx, ctx, { subjectKind: "entry", subjectId: entryId, action: "resolve", before, after: loadEntryView(tx, ctx, entryId) });
      return toFlagView(tx.select().from(t.flag).where(eq(t.flag.id, flag.id)).get()!);
    }),
};
