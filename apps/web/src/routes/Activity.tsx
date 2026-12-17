import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useEntryFeed, useHousehold, useMe } from "../api/hooks";
import { EndOfList } from "../components/EndOfList";
import { EntryRow } from "../components/EntryRow";
import { FilterChips } from "../components/FilterChips";
import { PageHeading } from "../components/PageHeading";
import { filterQuery } from "../lib/activity-filters";
import { monthOf } from "../lib/format";
import { makeLabels } from "../lib/labels";

const route = getRouteApi("/activity");

export function Activity() {
  const { q = "", filter = "all" } = route.useSearch();
  const navigate = route.useNavigate();
  const [text, setText] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => text !== q && navigate({ search: (s) => ({ ...s, q: text || undefined }), replace: true }), 250);
    return () => clearTimeout(t);
  }, [text, q, navigate]);

  const me = useMe().data!;
  const labels = makeLabels(useHousehold().data);
  const feed = useEntryFeed(filterQuery(filter, q));
  const entries = feed.data?.pages.flatMap((p) => p.entries) ?? [];
  const months = [...new Set(entries.map((e) => monthOf(e.date)))];

  return (
    <>
      <PageHeading className="page-h">Activity</PageHeading>
      <div className="pad tight">
        <input type="search" className="search" aria-label="Search" placeholder="Search Entries" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <FilterChips value={filter} onChange={(f) => navigate({ search: (s) => ({ ...s, filter: f === "all" ? undefined : f }), replace: true })} />
      {feed.isSuccess && entries.length === 0 && <p className="pad mute">Nothing matches.</p>}
      {months.map((m) => (
        <section key={m} aria-labelledby={`m-${m}`}>
          <h2 id={`m-${m}`} className="section-h">{m}</h2>
          <div className="list">{entries.filter((e) => monthOf(e.date) === m).map((e) => <EntryRow key={e.id} entry={e} labels={labels} myPartyId={me.person.partyId} />)}</div>
        </section>
      ))}
      <EndOfList active={!!feed.hasNextPage && !feed.isFetchingNextPage} onReach={() => feed.fetchNextPage()} />
      {feed.isFetchingNextPage && <p className="pad mute" role="status">Loading more…</p>}
    </>
  );
}
