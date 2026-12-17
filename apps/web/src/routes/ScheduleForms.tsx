import type { CategoryView, HouseholdWithCategories, MeView, ScheduleView } from "@hl/shared";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useCategories, useHousehold, useMe, useSchedule } from "../api/hooks";
import { useCreateSchedule, useUpdateSchedule } from "../api/writes";
import { BackLink } from "../components/BackLink";
import { PageHeading } from "../components/PageHeading";
import { ScheduleForm } from "../components/ScheduleForm";
import { todayIn } from "../lib/today";

const editRoute = getRouteApi("/schedules/$scheduleId/edit");
const loading = <p className="pad mute" role="status">Loading…</p>;

export function NewSchedule() {
  const navigate = useNavigate();
  const me = useMe().data;
  const household = useHousehold().data;
  const categories = useCategories().data;
  const { error, create } = useCreateSchedule();
  if (!me || !household || !categories) return loading;
  return (
    <div className="pad">
      <BackLink fallback="/schedules" />
      <PageHeading>New Schedule</PageHeading>
      <ScheduleForm
        household={household} categories={categories} today={todayIn(me.household.timeZone)} myPartyId={me.person.partyId} submitLabel="Create Schedule" error={error}
        onSubmit={async (v) => { const created = await create(v); if (created) await navigate({ to: "/schedules/$scheduleId", params: { scheduleId: created.id } }); }}
      />
    </div>
  );
}

export function EditSchedule() {
  const { scheduleId } = editRoute.useParams();
  const me = useMe().data;
  const household = useHousehold().data;
  const categories = useCategories(true).data;
  const schedule = useSchedule(scheduleId).data;
  if (!me || !household || !categories || !schedule) return loading;
  return <EditForm schedule={schedule} me={me} household={household} categories={categories} />;
}

function EditForm({ schedule, me, household, categories }: { schedule: ScheduleView; me: MeView; household: HouseholdWithCategories; categories: CategoryView[] }) {
  const navigate = editRoute.useNavigate();
  const { error, save } = useUpdateSchedule(schedule);
  return (
    <div className="pad">
      <BackLink fallback="/schedules" />
      <PageHeading>Edit Schedule</PageHeading>
      <ScheduleForm
        household={household} categories={categories} today={todayIn(me.household.timeZone)} myPartyId={me.person.partyId} schedule={schedule} submitLabel="Save" error={error}
        onSubmit={async (v) => (await save(v)) && navigate({ to: "/schedules/$scheduleId", params: { scheduleId: schedule.id } })}
      />
    </div>
  );
}
