import { Link } from "@tanstack/react-router";
import { MAX_PAGE } from "@hl/shared";
import { useBalance, useEntries, useHousehold, useMe, useNeedsALook, useSchedules } from "../api/hooks";
import { BalanceHeader, type BalanceState } from "../components/BalanceHeader";
import { EntryRow } from "../components/EntryRow";
import { ScheduleCard } from "../components/ScheduleCard";
import { PageHeading } from "../components/PageHeading";
import { balanceLines, partiesLine } from "../lib/balance-lines";
import { makeLabels } from "../lib/labels";
import { comingUp } from "../lib/schedules";

const LATEST = 5;
const COMING_UP = 3;

export function Home() {
  const me = useMe().data!;
  const household = useHousehold().data;
  const labels = makeLabels(household);
  const balance = useBalance();
  const schedules = useSchedules();
  const needs = useNeedsALook();
  const pinned = needs.data ? [...needs.data.drafts, ...needs.data.flagged] : [];
  // Entries pinned under Needs a look are not repeated in Latest, so ask for enough to still fill it.
  const latest = useEntries({ status: "confirmed", limit: Math.min(LATEST + (needs.data?.flagged.length ?? 0), MAX_PAGE) }, !!needs.data);
  const pinnedIds = new Set(pinned.map((e) => e.id));
  const recent = (latest.data?.entries ?? []).filter((e) => !pinnedIds.has(e.id)).slice(0, LATEST);

  const state: BalanceState =
    balance.isError ? { kind: "error", message: balance.error.message, retry: () => void balance.refetch() }
    : balance.data && household ? { kind: "ready", lines: balanceLines(balance.data.pairs, me.person.partyId, labels) }
    : { kind: "loading" };

  return (
    <>
      <PageHeading className="sr-only">Home</PageHeading>
      <BalanceHeader state={state} between={household ? partiesLine(household.parties, me.person.partyId) : ""} />
      <section aria-labelledby="needs-h">
        <h2 id="needs-h" className="section-h">Needs a look ({pinned.length})</h2>
        {needs.isError && <p role="alert" className="error">{needs.error.message}</p>}
        {needs.data && pinned.length === 0 && <p className="pad tight mute">Nothing needs a look.</p>}
        <div className="list">{pinned.map((e) => <EntryRow key={e.id} entry={e} labels={labels} myPartyId={me.person.partyId} />)}</div>
      </section>
      <section aria-labelledby="coming-h">
        <h2 id="coming-h" className="section-h">Coming up</h2>
        {schedules.isError && <p role="alert" className="error">{schedules.error.message}</p>}
        {schedules.data && household && (
          <>
            {comingUp(schedules.data, 1).length === 0 && <p className="pad tight mute">Nothing coming up.</p>}
            <div className="list">{comingUp(schedules.data, COMING_UP).map((s) => <ScheduleCard key={s.id} schedule={s} partyIds={household.parties.map((p) => p.id)} nameOf={labels.party} />)}</div>
          </>
        )}
        <p className="more"><Link to="/schedules">All Schedules →</Link></p>
      </section>
      <section aria-labelledby="latest-h">
        <h2 id="latest-h" className="section-h">Latest</h2>
        <div className="list">{recent.map((e) => <EntryRow key={e.id} entry={e} labels={labels} myPartyId={me.person.partyId} />)}</div>
        <p className="more"><Link to="/activity">See all activity →</Link></p>
      </section>
    </>
  );
}
