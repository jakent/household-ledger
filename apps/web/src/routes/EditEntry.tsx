import type { CategoryView, EntryDetail, HouseholdWithCategories, MeView } from "@hl/shared";
import { getRouteApi } from "@tanstack/react-router";
import { useCategories, useEntry, useHousehold, useMe } from "../api/hooks";
import { useUpdateEntry } from "../api/writes";
import { ExpenseForm } from "../components/ExpenseForm";
import { PageHeading } from "../components/PageHeading";
import { SettlementForm } from "../components/SettlementForm";
import { todayIn } from "../lib/today";

const route = getRouteApi("/entries/$entryId/edit");

export function EditEntry() {
  const { entryId } = route.useParams();
  const me = useMe().data;
  const household = useHousehold().data;
  const categories = useCategories(true).data;
  const entry = useEntry(entryId).data;
  if (!me || !household || !categories || !entry) return <p className="pad mute" role="status">Loading…</p>;
  return <EditForm entry={entry} me={me} household={household} categories={categories} />;
}

interface FormProps { entry: EntryDetail; me: MeView; household: HouseholdWithCategories; categories: CategoryView[] }

function EditForm({ entry, me, household, categories }: FormProps) {
  const navigate = route.useNavigate();
  const { error, saveExpense, saveSettlement } = useUpdateEntry(entry);
  const done = (ok: boolean) => ok && navigate({ to: "/entries/$entryId", params: { entryId: entry.id } });
  return (
    <div className="pad">
      <PageHeading>Edit</PageHeading>
      {entry.kind === "expense" ? (
        <ExpenseForm
          household={household} categories={categories} me={{ personId: me.person.id, partyId: me.person.partyId }} today={todayIn(me.household.timeZone)}
          entry={entry} submitLabel="Save" error={error} onSubmit={async (v) => done(await saveExpense(v))}
        />
      ) : (
        <SettlementForm
          household={household} initial={{ fromPartyId: entry.payerPartyId, toPartyId: entry.payeePartyId!, cents: entry.amountCents, date: entry.date, method: entry.settlementMethod }}
          submitLabel="Save" error={error} onSubmit={async (v) => done(await saveSettlement(v))}
        />
      )}
    </div>
  );
}
