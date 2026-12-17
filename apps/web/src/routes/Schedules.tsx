import { Link } from "@tanstack/react-router";
import { useHousehold, useSchedules } from "../api/hooks";
import { PageHeading } from "../components/PageHeading";
import { ScheduleCard } from "../components/ScheduleCard";
import { makeLabels } from "../lib/labels";

export function Schedules() {
  const schedules = useSchedules();
  const household = useHousehold().data;
  const labels = makeLabels(household);
  return (
    <>
      <div className="pad title-row">
        <PageHeading grow>Schedules</PageHeading>
        <Link to="/schedules/new" className="btn">New Schedule</Link>
      </div>
      {schedules.isError && <p role="alert" className="error pad">{schedules.error.message}</p>}
      {(schedules.isPending || !household) && !schedules.isError && <p className="pad mute" role="status">Loading…</p>}
      {schedules.data && household && (schedules.data.length === 0
        ? <p className="pad mute">No Schedules yet.</p>
        : <div className="list">{schedules.data.map((s) => <ScheduleCard key={s.id} schedule={s} partyIds={household.parties.map((p) => p.id)} nameOf={labels.party} />)}</div>)}
    </>
  );
}
