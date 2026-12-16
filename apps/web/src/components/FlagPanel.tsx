import type { FlagView, NoteView } from "@hl/shared";
import { useState } from "react";
import type { Labels } from "../lib/labels";

/** An open Flag: who raised it, its Note, and Resolve for anyone but the flagger. */
export function FlagPanel({ flag, note, labels, mePersonId, onResolve }: { flag: FlagView; note: NoteView | undefined; labels: Labels; mePersonId: string; onResolve: (note: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  const mine = flag.raisedByPersonId === mePersonId;
  return (
    <div className="card flag-card">
      <p><b>Flagged by {labels.person(flag.raisedByPersonId)}</b></p>
      {note?.body && <p className="quote">{note.body}</p>}
      {mine ? (
        <p className="mute small">Another Person has to resolve it.</p>
      ) : (
        <form onSubmit={(ev) => (ev.preventDefault(), onResolve(text.trim()))}>
          <label className="field">Resolution note<input value={text} placeholder="How it was resolved (optional)" onChange={(ev) => setText(ev.target.value)} /></label>
          <button className="btn block" type="submit">Resolve Flag</button>
        </form>
      )}
    </div>
  );
}
