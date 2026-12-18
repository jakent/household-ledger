import { Link } from "@tanstack/react-router";
import type { ScheduleView } from "@hl/shared";
import { fullDate, money, shortDate } from "../lib/format";
import { scheduleProgress, scheduleState, whoOwes } from "../lib/schedules";

/** The progress line and bar for a Schedule's end condition. */
export function ScheduleProgress({ schedule }: { schedule: ScheduleView }) {
  const p = scheduleProgress(schedule);
  const paid = <p className="entry-meta">{money(p.paidCents)} paid so far</p>;
  if (p.kind === "none") return paid;
  if (p.kind === "count") return <>{paid}<p className="entry-meta">{p.postingsLeft === 1 ? "1 posting left" : `${p.postingsLeft} postings left`}</p></>;
  if (p.kind === "date") return <>{paid}<p className="entry-meta">Ends {fullDate(p.endDate)}</p></>;
  return (
    <>
      <p className="entry-meta">{money(p.paidCents)} of {money(p.totalCents)} · {money(p.leftCents)} left</p>
      <div className="bar" role="progressbar" aria-label="Paid so far" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.fraction * 100)}>
        <div className="bar-fill" style={{ width: `${p.fraction * 100}%` }} />
      </div>
    </>
  );
}

/** One Schedule in a list: a link to its detail. Plain props, no fetching. */
export function ScheduleCard({ schedule: s, partyIds, nameOf }: { schedule: ScheduleView; partyIds: string[]; nameOf: (id: string) => string }) {
  const state = scheduleState(s);
  return (
    <Link to="/schedules/$scheduleId" params={{ scheduleId: s.id }} className="entry">
      <span className="entry-main">
        <span className="entry-title">{s.description}</span>
        <span className="entry-meta">{whoOwes(s, partyIds, nameOf)}</span>
        {s.next && <span className="entry-meta">Next: {shortDate(s.next.dueDate)} · {money(s.next.amountCents)}</span>}
        <ScheduleProgress schedule={s} />
        {s.blockedReason && <span className="error">It can’t post: its Shares no longer fit the amount. Edit the Schedule to fix them.</span>}
        {state !== "active" && <span className="pills"><span className="pill">{state === "paused" ? "Paused" : "Ended"}</span></span>}
      </span>
      <span className="entry-side"><span className="entry-amount">{money(s.amountCents)}</span><span className="entry-meta">a month</span></span>
    </Link>
  );
}
