import { Link, getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError, api } from "../api/client";
import { useEntry, useHousehold, useLedgerWrite, useMe } from "../api/hooks";
import { ActionBar } from "../components/ActionBar";
import { EntryFacts } from "../components/EntryFacts";
import { FlagPanel } from "../components/FlagPanel";
import { HistoryList } from "../components/HistoryList";
import { NotesThread } from "../components/NotesThread";
import { makeLabels } from "../lib/labels";
import { money, shortDate } from "../lib/format";

const route = getRouteApi("/entries/$entryId");

interface Holder { id: string; description: string; amountCents: number; date: string }

export function EntryDetail() {
  const { entryId } = route.useParams();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const labels = makeLabels(useHousehold().data);
  const q = useEntry(entryId);

  const confirm = useLedgerWrite(() => api.entries.confirm(entryId));
  const discard = useLedgerWrite(() => api.entries.discard(entryId));
  const remove = useLedgerWrite(() => api.entries.remove(entryId));
  const restore = useLedgerWrite((reason?: string) => api.entries.restore(entryId, reason));
  const addNote = useLedgerWrite((body: string) => api.notes.add(entryId, body));
  const editNote = useLedgerWrite((a: { id: string; body: string }) => api.notes.edit(a.id, a.body));
  const deleteNote = useLedgerWrite((id: string) => api.notes.remove(id));
  const raise = useLedgerWrite((note: string) => api.flags.raise(entryId, note));
  const resolve = useLedgerWrite((note: string) => api.flags.resolve(entryId, note));

  const [flagging, setFlagging] = useState(false);
  const [flagText, setFlagText] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [holder, setHolder] = useState<Holder | null>(null);
  const [reason, setReason] = useState("");

  if (q.isPending || !me) return <p className="pad mute" role="status">Loading…</p>;
  if (q.isError) return <p className="pad error" role="alert">{q.error instanceof ApiError && q.error.status === 404 ? "No such Entry." : q.error.message}</p>;
  const e = q.data;
  const deleted = e.deletedAt !== null;
  const draft = e.status === "draft";
  const error = [confirm, discard, remove, addNote, editNote, deleteNote, raise, resolve].map((m) => m.error).find(Boolean) ?? (restore.error instanceof ApiError && restore.error.code === "duplicate_ynab_transaction" ? null : restore.error);

  const tryRestore = (duplicateReason?: string) =>
    restore.mutateAsync(duplicateReason).then(
      () => setHolder(null),
      (err: unknown) => {
        if (err instanceof ApiError && err.code === "duplicate_ynab_transaction") setHolder(err.details.entry as Holder);
      },
    );

  return (
    <div className="pad detail">
      <p><Link to="/activity" className="back">← Activity</Link></p>
      {draft && !deleted && (
        <div className="card draft-card">
          <p><b>Draft{e.sourceAgent ? ` from ${e.sourceAgent}` : ""}.</b> <span className="small">Not in the Balance until a Person confirms it.</span></p>
          <ActionBar>
            <button className="btn ok" type="button" onClick={() => confirm.mutate(undefined)}>Confirm</button>
            <button className="btn ghost" type="button" onClick={() => discard.mutateAsync(undefined).then(() => navigate({ to: "/" }))}>Discard</button>
          </ActionBar>
        </div>
      )}
      {e.openFlag && !deleted && (
        <FlagPanel flag={e.openFlag} note={q.data.notes.find((n) => n.id === e.openFlag!.noteId)} labels={labels} mePersonId={me.person.id} onResolve={(note) => resolve.mutateAsync(note)} />
      )}
      {deleted && <p className="card"><b>Deleted.</b> It is not in the Balance.</p>}
      <EntryFacts entry={e} labels={labels} />
      <NotesThread notes={q.data.notes} labels={labels} mePersonId={me.person.id} readOnly={deleted} onAdd={(b) => addNote.mutateAsync(b)} onEdit={(id, body) => editNote.mutateAsync({ id, body })} onDelete={(id) => deleteNote.mutateAsync(id)} />
      <HistoryList history={q.data.history} labels={labels} />
      {flagging && (
        <form className="card" onSubmit={(ev) => (ev.preventDefault(), raise.mutateAsync(flagText.trim()).then(() => (setFlagging(false), setFlagText(""))))}>
          <label className="field">What looks wrong?<textarea rows={3} value={flagText} onChange={(ev) => setFlagText(ev.target.value)} /></label>
          <ActionBar>
            <button className="btn flag" type="submit" disabled={!flagText.trim()}>Flag it</button>
            <button className="btn ghost" type="button" onClick={() => setFlagging(false)}>Cancel</button>
          </ActionBar>
        </form>
      )}
      {holder && (
        <div role="alert" className="card flag-card">
          <p>Another Entry already holds this YNAB transaction: <Link to="/entries/$entryId" params={{ entryId: holder.id }}>{holder.description || "Entry"}</Link>, {money(holder.amountCents)}, {shortDate(holder.date)}.</p>
          <label className="field">Reason for restoring anyway<input value={reason} onChange={(ev) => setReason(ev.target.value)} /></label>
          <button className="btn" type="button" disabled={!reason.trim()} onClick={() => tryRestore(reason.trim())}>Restore anyway</button>
        </div>
      )}
      {error && <p role="alert" className="error">{error.message}</p>}
      {!flagging && (
        <ActionBar>
          {deleted ? (
            <button className="btn" type="button" onClick={() => tryRestore()}>Restore</button>
          ) : (
            !draft && (
              <>
                {!e.openFlag && <button className="btn flag" type="button" onClick={() => setFlagging(true)}>Flag</button>}
                <Link to="/entries/$entryId/edit" params={{ entryId: e.id }} className="btn ghost">Edit</Link>
                {confirmingDelete ? (
                  <button className="btn danger" type="button" onClick={() => remove.mutate(undefined)}>Yes, delete</button>
                ) : (
                  <button className="btn ghost" type="button" onClick={() => setConfirmingDelete(true)}>Delete</button>
                )}
              </>
            )
          )}
        </ActionBar>
      )}
    </div>
  );
}
