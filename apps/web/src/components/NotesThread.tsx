import type { NoteView } from "@hl/shared";
import { MAX_NOTE } from "@hl/shared";
import { useState } from "react";
import { when } from "../lib/format";
import type { Labels } from "../lib/labels";

interface Props {
  notes: NoteView[];
  labels: Labels;
  mePersonId: string;
  /** Notes can't be changed on a deleted Entry. */
  readOnly: boolean;
  /** Text to start the new Note with: a first Note that was refused, to send again. */
  initialDraft?: string;
  /** Each resolves whether it worked; a refusal is shown by the page. */
  onAdd: (body: string) => Promise<boolean>;
  onEdit: (id: string, body: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

const snippet = (body: string | null) => ((body ?? "").length > 24 ? `${(body ?? "").slice(0, 24)}…` : body ?? "");

export function NotesThread({ notes, labels, mePersonId, readOnly, initialDraft = "", onAdd, onEdit, onDelete }: Props) {
  const [draft, setDraft] = useState(initialDraft);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  return (
    <section aria-labelledby="notes-h">
      <h2 id="notes-h" className="section-h">Notes</h2>
      {notes.length === 0 && <p className="pad tight mute">No Notes yet.</p>}
      <ul className="thread">
        {notes.map((n) => (
          <li key={n.id} className="note">
            {n.deletedAt !== null ? (
              <p className="mute">Note deleted</p>
            ) : (
              <>
                <p className="note-head"><b>{labels.person(n.authorPersonId)}</b> <span className="mute">· {when(n.createdAt)}{n.editedAt ? " · edited" : ""}{n.channel === "mcp" ? " · via agent" : ""}</span></p>
                {editing?.id === n.id ? (
                  <form onSubmit={(ev) => (ev.preventDefault(), onEdit(n.id, editing.body.trim()).then((ok) => ok && setEditing(null)))}>
                    <textarea aria-label="Edit Note" rows={3} maxLength={MAX_NOTE} value={editing.body} onChange={(ev) => setEditing({ id: n.id, body: ev.target.value })} />
                    <div className="row">
                      <button className="btn" type="submit" disabled={!editing.body.trim()}>Save</button>
                      <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <p className="note-body">{n.body}</p>
                )}
                {n.authorPersonId === mePersonId && !readOnly && editing?.id !== n.id && (
                  <div className="row small">
                    <button className="link touch" type="button" aria-label={`Edit Note “${snippet(n.body)}”`} onClick={() => setEditing({ id: n.id, body: n.body ?? "" })}>Edit</button>
                    <button className="link danger touch" type="button" aria-label={`Delete Note “${snippet(n.body)}”`} onClick={() => void onDelete(n.id)}>Delete</button>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <form className="pad tight" onSubmit={(ev) => (ev.preventDefault(), onAdd(draft.trim()).then((ok) => ok && setDraft("")))}>
          <label className="field">Add a Note<textarea rows={2} maxLength={MAX_NOTE} value={draft} onChange={(ev) => setDraft(ev.target.value)} /></label>
          <button className="btn" type="submit" disabled={!draft.trim()}>Add Note</button>
        </form>
      )}
    </section>
  );
}
