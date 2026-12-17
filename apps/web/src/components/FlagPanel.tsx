import type { FlagView, NoteView } from "@hl/shared";
import { MAX_NOTE } from "@hl/shared";
import { useState } from "react";
import type { Labels } from "../lib/labels";

interface Props { flag: FlagView; note: NoteView | undefined; labels: Labels; mePersonId: string; onResolve: (note: string) => Promise<boolean> }

/** An open Flag: who raised it, its Note, and Resolve for anyone but the flagger. */
export function FlagPanel({ flag, note, labels, mePersonId, onResolve }: Props) {
  const [text, setText] = useState("");
  const mine = flag.raisedByPersonId === mePersonId;
  return (
    <section className="card flag-card" aria-label="Open Flag">
      <p><b>Flagged by {labels.person(flag.raisedByPersonId)}</b></p>
      {note?.body && <p className="quote">{note.body}</p>}
      {mine ? (
        <p className="mute small">Another Person has to resolve it.</p>
      ) : (
        <form onSubmit={(ev) => (ev.preventDefault(), void onResolve(text.trim()))}>
          <label className="field">Resolution Note<input value={text} maxLength={MAX_NOTE} placeholder="How it was resolved (optional)" onChange={(ev) => setText(ev.target.value)} /></label>
          <button className="btn block" type="submit">Resolve Flag</button>
        </form>
      )}
    </section>
  );
}
