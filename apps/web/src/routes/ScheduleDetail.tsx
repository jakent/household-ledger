import { Link, getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError } from "../api/client";
import { useHousehold, useMe, useSchedule } from "../api/hooks";
import { useScheduleActions } from "../api/writes";
import { ActionBar } from "../components/ActionBar";
import { BackLink } from "../components/BackLink";
import { HistoryList } from "../components/HistoryList";
import { PageHeading } from "../components/PageHeading";
import { ScheduleProgress } from "../components/ScheduleCard";
import { fullDate, money, shortDate } from "../lib/format";
import { makeLabels } from "../lib/labels";
import { dueRows, linkedNewestFirst, scheduleState, whoOwes } from "../lib/schedules";
import { todayIn } from "../lib/today";

const route = getRouteApi("/schedules/$scheduleId");

export function ScheduleDetailPage() {
  const { scheduleId } = route.useParams();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const household = useHousehold().data;
  const labels = makeLabels(household);
  const q = useSchedule(scheduleId);
  const act = useScheduleActions(scheduleId);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (q.isError) return <p className="pad error" role="alert">{q.error instanceof ApiError && q.error.status === 404 ? "No such Schedule." : q.error.message}</p>;
  if (!q.data || !me || !household) return <p className="pad mute" role="status">Loading…</p>;
  const s = q.data;
  const state = scheduleState(s);
  const today = todayIn(me.household.timeZone);
  const rows = dueRows(s, today);

  return (
    <div className="pad detail">
      <BackLink fallback="/schedules" />
      <div className="title-row">
        <PageHeading grow>{s.description}</PageHeading>
        <p className="amount">{money(s.amountCents)}</p>
      </div>
      <p className="mute">{whoOwes(s, household.parties.map((p) => p.id), labels.party)}</p>
      {state !== "active" && <p><span className="pill">{state === "paused" ? "Paused" : "Ended"}</span></p>}
      {s.next && <p>Next: {shortDate(s.next.dueDate)} · {money(s.next.amountCents)}</p>}
      <ScheduleProgress schedule={s} />
      {s.blockedReason && <p role="alert" className="error">It can’t post: its Shares no longer fit the amount. Edit the Schedule to fix them.</p>}
      <dl className="facts">
        <div><dt>Paid by</dt><dd>{labels.party(s.payerPartyId)}</dd></div>
        {labels.category(s.categoryId) && <div><dt>Category</dt><dd>{labels.category(s.categoryId)}</dd></div>}
        <div><dt>Day of the month</dt><dd>{s.dayOfMonth}</dd></div>
      </dl>
      <section aria-labelledby="due-h">
        <h2 id="due-h" className="section-h">Due dates</h2>
        {state === "paused" ? <p className="pad tight mute">Paused: nothing will post until resumed</p> : rows.length === 0 ? <p className="pad tight mute">None to come.</p> : (
          <ul className="thread">
            {rows.map((r) => (
              <li key={r.dueDate} className="note row">
                <span>{shortDate(r.dueDate)}{r.amountCents !== null && <span className="mute"> · {money(r.amountCents)}</span>}{r.skipped && <> <span className="pill">Skipped</span></>}</span>
                {r.skipped && <button type="button" className="link touch" aria-label={`Unskip ${shortDate(r.dueDate)}`} onClick={() => void act.unskip(r.dueDate)}>Unskip</button>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="exp-h">
        <h2 id="exp-h" className="section-h">Expenses</h2>
        {s.expenses.length === 0 ? <p className="pad tight mute">None yet.</p> : (
          <ul className="thread">
            {linkedNewestFirst(s.expenses).map((e) => (
              <li key={e.id} className="note">
                <Link to="/entries/$entryId" params={{ entryId: e.id }}>{e.description || "Expense"}</Link>{" "}
                <span className="mute">· {fullDate(e.date)} · {money(e.amountCents)}</span>{e.status === "draft" && <> <span className="pill draft">Draft</span></>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <HistoryList history={s.history} labels={labels} />
      {act.error && <p role="alert" className="error">{act.error}</p>}
      <ActionBar>
        {state === "paused" && <button className="btn" type="button" onClick={() => void act.resume()}>Resume</button>}
        {state === "active" && <button className="btn ghost" type="button" onClick={() => void act.pause()}>Pause</button>}
        {s.next && <button className="btn ghost" type="button" onClick={() => void act.skip(s.next!.dueDate)}>Skip {shortDate(s.next.dueDate)}</button>}
        <Link to="/schedules/$scheduleId/edit" params={{ scheduleId: s.id }} className="btn ghost">Edit</Link>
        {confirmingDelete ? (
          <button className="btn danger" type="button" onClick={() => void act.remove().then((ok) => (ok ? navigate({ to: "/schedules" }) : undefined))}>Yes, delete</button>
        ) : (
          <button className="btn ghost" type="button" onClick={() => setConfirmingDelete(true)}>Delete</button>
        )}
      </ActionBar>
    </div>
  );
}
