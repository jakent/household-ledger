import { Link, getRouteApi, useLocation } from "@tanstack/react-router";
import { MAX_NOTE } from "@hl/shared";
import { useState } from "react";
import { ApiError } from "../api/client";
import { useEntry, useHousehold, useMe, useSchedules } from "../api/hooks";
import { useEntryActions } from "../api/writes";
import { ActionBar } from "../components/ActionBar";
import { BackLink } from "../components/BackLink";
import { EntryFacts } from "../components/EntryFacts";
import { FlagPanel } from "../components/FlagPanel";
import { HistoryList } from "../components/HistoryList";
import { SchedulePanel } from "../components/SchedulePanel";
import { NotesThread } from "../components/NotesThread";
import { makeLabels } from "../lib/labels";
import { money, shortDate } from "../lib/format";
import { todayIn } from "../lib/today";

const route = getRouteApi("/entries/$entryId");

export function EntryDetail() {
  const { entryId } = route.useParams();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const labels = makeLabels(useHousehold().data);
  const q = useEntry(entryId);
  const act = useEntryActions(entryId);
  const schedules = useSchedules().data ?? [];
  // A first Note the Add form could not save: shown here with its refusal, ready to send again.
  const failedNote = useLocation({ select: (l) => l.state.failedNote });

  const [flagging, setFlagging] = useState(false);
  const [flagText, setFlagText] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [reason, setReason] = useState("");

  if (q.isPending || !me) return <p className="pad mute" role="status">Loading…</p>;
  if (q.isError) return <p className="pad error" role="alert">{q.error instanceof ApiError && q.error.status === 404 ? "No such Entry." : q.error.message}</p>;
  const e = q.data;
  const deleted = e.deletedAt !== null;
  const draft = e.status === "draft";
  const discarded = deleted && draft;
  const error = act.error ?? failedNote?.message;
  const holder = act.holder;

  return (
    <div className="pad detail">
      <BackLink />
      {draft && !deleted && (
        <div className="card draft-card">
          <p><b>Draft{e.sourceAgent ? ` from ${e.sourceAgent}` : ""}.</b> <span className="small">Not in the Balance until a Person confirms it.</span></p>
          <ActionBar>
            <button className="btn ok" type="button" onClick={() => void act.confirm()}>Confirm</button>
            <button className="btn ghost" type="button" onClick={() => void act.discard().then((ok) => (ok ? navigate({ to: "/" }) : undefined))}>Discard</button>
          </ActionBar>
        </div>
      )}
      {e.openFlag && !deleted && (
        <FlagPanel flag={e.openFlag} note={e.notes.find((n) => n.id === e.openFlag!.noteId)} labels={labels} mePersonId={me.person.id} onResolve={act.resolveFlag} />
      )}
      {discarded && <p className="card"><b>Discarded.</b> It was never in the Balance.</p>}
      {deleted && !draft && <p className="card"><b>Deleted.</b> It is not in the Balance.</p>}
      <EntryFacts entry={e} labels={labels} scheduleName={schedules.find((x) => x.id === e.scheduleId)?.description} />
      {!deleted && <SchedulePanel entry={e} schedules={schedules.filter((x) => !x.ended)} today={todayIn(me.household.timeZone)} onLink={act.linkSchedule} onUnlink={act.unlinkSchedule} />}
      <NotesThread notes={e.notes} labels={labels} mePersonId={me.person.id} readOnly={deleted} initialDraft={failedNote?.body ?? ""} onAdd={act.addNote} onEdit={act.editNote} onDelete={act.deleteNote} />
      <HistoryList history={e.history} labels={labels} entryAgent={e.sourceAgent} />
      {flagging && (
        <form className="card" onSubmit={(ev) => (ev.preventDefault(), act.raiseFlag(flagText.trim()).then((ok) => ok && (setFlagging(false), setFlagText(""))))}>
          <label className="field">What looks wrong?<textarea rows={3} maxLength={MAX_NOTE} value={flagText} onChange={(ev) => setFlagText(ev.target.value)} /></label>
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
          <button className="btn" type="button" disabled={!reason.trim()} onClick={() => void act.restore(reason.trim())}>Restore anyway</button>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {!flagging && !discarded && (
        <ActionBar>
          {deleted ? (
            <button className="btn" type="button" onClick={() => void act.restore()}>Restore</button>
          ) : (
            !draft && (
              <>
                {!e.openFlag && <button className="btn flag" type="button" onClick={() => setFlagging(true)}>Flag</button>}
                <Link to="/entries/$entryId/edit" params={{ entryId: e.id }} className="btn ghost">Edit</Link>
                {confirmingDelete ? (
                  <button className="btn danger" type="button" onClick={() => void act.remove().then(() => setConfirmingDelete(false))}>Yes, delete</button>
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
