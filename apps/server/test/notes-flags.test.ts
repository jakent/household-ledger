import { describe, expect, it } from "vitest";
import { half, makeWorld } from "./fixtures";
import { refusal } from "./helpers";

function setup() {
  const w = makeWorld();
  const cat = w.avery.createCategory({ name: "Groceries", shares: { [w.riverside]: half, [w.hilltop]: half } });
  const entry = w.avery.createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: cat.id });
  return { w, cat, entry };
}

describe("Notes", () => {
  it("adds a Note with its author and channel, an agent's as mcp", () => {
    const { w, entry } = setup();
    const n = w.avery.addNote(entry.id, "Receipt in the drawer");
    expect(n).toMatchObject({ authorPersonId: w.person("Avery"), channel: "ui", body: "Receipt in the drawer", editedAt: null, deletedAt: null });
    expect(w.as("Casey", "mcp", "Claude").addNote(entry.id, "From YNAB").channel).toBe("mcp");
  });

  it("lets only the author edit or delete", () => {
    const { w, entry } = setup();
    const n = w.avery.addNote(entry.id, "mine");
    expect(refusal(() => w.as("Blake").editNote(n.id, "hijack")).code).toBe("not_note_author");
    expect(refusal(() => w.as("Blake").deleteNote(n.id)).code).toBe("not_note_author");
  });

  it("keeps a deleted Note's row as a marker and its text in History before and after edits", () => {
    const { w, entry } = setup();
    const n = w.avery.addNote(entry.id, "first");
    const edited = w.avery.editNote(n.id, "second");
    expect(edited.editedAt).not.toBeNull();
    const deleted = w.avery.deleteNote(n.id);
    expect(deleted).toMatchObject({ body: null });
    expect(deleted.deletedAt).not.toBeNull();
    const detail = w.avery.getEntry(entry.id);
    expect(detail.notes).toHaveLength(1);
    const noteHistory = detail.history.filter((h) => h.subjectKind === "note");
    expect(noteHistory.map((h) => h.action)).toEqual(["create", "edit", "delete"]);
    expect(noteHistory[1]).toMatchObject({ before: { body: "first" }, after: { body: "second" } });
    expect(noteHistory[2]).toMatchObject({ before: { body: "second" } });
    expect(refusal(() => w.avery.editNote(n.id, "again")).code).toBe("not_found");
  });

  it("needs a Person: a schedule or import actor cannot write one", () => {
    const { w, entry } = setup();
    expect(refusal(() => w.as(null, "import").addNote(entry.id, "x")).code).toBe("actor_required");
  });
});

describe("Flags", () => {
  it("raises a Flag with its Note on a confirmed Entry, and records flag in History", () => {
    const { w, entry } = setup();
    const flag = w.as("Casey").raiseFlag(entry.id, "This looks doubled");
    const detail = w.avery.getEntry(entry.id);
    expect(detail.openFlag).toMatchObject({ id: flag.id, raisedByPersonId: w.person("Casey") });
    expect(detail.notes.map((n) => n.body)).toEqual(["This looks doubled"]);
    expect(detail.flags[0]!.noteId).toBe(detail.notes[0]!.id);
    expect(detail.history.map((h) => `${h.subjectKind}:${h.action}`)).toEqual(["entry:create", "note:create", "entry:flag"]);
  });

  it("refuses a Flag on a Draft, a second open Flag, and an empty Note", () => {
    const { w, entry } = setup();
    const draft = w.as("Casey", "mcp", "Claude").createExpense({ date: "2026-01-04", amountCents: 1000, payerPartyId: w.riverside, categoryId: entry.categoryId! });
    expect(refusal(() => w.avery.raiseFlag(draft.id, "hm")).code).toBe("flag_on_draft");
    expect(refusal(() => w.avery.raiseFlag(entry.id, "  ")).code).toBe("invalid_input");
    w.avery.raiseFlag(entry.id, "first");
    expect(refusal(() => w.as("Blake").raiseFlag(entry.id, "second")).code).toBe("flag_already_open");
    // the refused Flag left no stray Note behind
    expect(w.avery.getEntry(entry.id).notes).toHaveLength(1);
  });

  it("lets another Person resolve it, with an optional Note, but not the raiser", () => {
    const { w, entry } = setup();
    w.avery.raiseFlag(entry.id, "wrong amount");
    expect(refusal(() => w.avery.resolveFlag(entry.id, { note: "mine" })).code).toBe("cannot_resolve_own_flag");
    const resolved = w.as("Casey").resolveFlag(entry.id, { note: "Fixed it" });
    expect(resolved).toMatchObject({ resolvedByPersonId: w.person("Casey") });
    const detail = w.avery.getEntry(entry.id);
    expect(detail.openFlag).toBeNull();
    expect(detail.notes.map((n) => n.body)).toEqual(["wrong amount", "Fixed it"]);
    expect(detail.flags[0]!.resolutionNoteId).toBe(detail.notes[1]!.id);
    expect(detail.history.filter((h) => h.subjectKind === "entry").map((h) => h.action)).toEqual(["create", "flag", "resolve"]);
    expect(refusal(() => w.as("Casey").resolveFlag(entry.id, {})).code).toBe("not_found");
  });

  it("allows a new Flag after the old one is resolved", () => {
    const { w, entry } = setup();
    w.avery.raiseFlag(entry.id, "one");
    w.as("Casey").resolveFlag(entry.id, {});
    expect(w.avery.raiseFlag(entry.id, "two").resolvedAt).toBeNull();
  });
});

describe("Notes on a deleted Entry", () => {
  it("cannot be edited or deleted", () => {
    const { w, entry } = setup();
    const n = w.avery.addNote(entry.id, "keep");
    w.avery.deleteEntry(entry.id);
    expect(refusal(() => w.avery.editNote(n.id, "new")).code).toBe("entry_deleted");
    expect(refusal(() => w.avery.deleteNote(n.id)).code).toBe("entry_deleted");
  });
});
