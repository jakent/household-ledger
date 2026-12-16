import { Link } from "@tanstack/react-router";
import { useBalance, useEntries, useHousehold, useMe, useNeedsALook } from "../api/hooks";
import { BalanceHeader } from "../components/BalanceHeader";
import { EntryRow } from "../components/EntryRow";
import { balanceLines } from "../lib/balance-lines";
import { makeLabels } from "../lib/labels";

export function Home() {
  const me = useMe().data;
  const labels = makeLabels(useHousehold().data);
  const balance = useBalance().data;
  const needs = useNeedsALook().data;
  const latest = useEntries({ status: "confirmed", limit: 5 }).data;
  const look = [...(needs?.drafts ?? []), ...(needs?.flagged ?? [])];
  return (
    <>
      <BalanceHeader lines={me && balance ? balanceLines(balance.pairs, me.person.partyId, labels) : []} />
      {look.length > 0 && (
        <section aria-labelledby="needs-h">
          <h2 id="needs-h" className="section-h">Needs a look</h2>
          <div className="list">{look.map((e) => <EntryRow key={e.id} entry={e} labels={labels} />)}</div>
        </section>
      )}
      <section aria-labelledby="latest-h">
        <h2 id="latest-h" className="section-h">Latest</h2>
        <div className="list">{(latest?.entries ?? []).map((e) => <EntryRow key={e.id} entry={e} labels={labels} />)}</div>
        <p className="more"><Link to="/activity">See all activity →</Link></p>
      </section>
    </>
  );
}
