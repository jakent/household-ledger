import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../api/client";
import { useCategories, useEntry, useHousehold, useLedgerWrite, useMe } from "../api/hooks";
import { ExpenseForm, type ExpenseValues } from "../components/ExpenseForm";
import { SettlementForm, type SettlementValues } from "../components/SettlementForm";
import { todayIn } from "../lib/today";

const route = getRouteApi("/entries/$entryId/edit");

export function EditEntry() {
  const { entryId } = route.useParams();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const household = useHousehold().data;
  const categories = useCategories(true).data;
  const entry = useEntry(entryId).data;
  const [error, setError] = useState<string>();
  const save = useLedgerWrite((patch: Parameters<typeof api.entries.update>[1]) => api.entries.update(entryId, patch));

  if (!me || !household || !categories || !entry) return <p className="pad mute" role="status">Loading…</p>;
  const done = () => navigate({ to: "/entries/$entryId", params: { entryId } });
  const fail = (e: Error) => setError(e.message);

  const patchExpense = (v: ExpenseValues, changed: { shares: boolean }) => {
    const payerChanged = v.payerPartyId !== entry.payerPartyId;
    const patch: Parameters<typeof api.entries.update>[1] = {};
    if (v.date !== entry.date) patch.date = v.date;
    if (v.amountCents !== entry.amountCents) patch.amountCents = v.amountCents;
    if (v.description !== entry.description) patch.description = v.description;
    if (payerChanged) patch.payerPartyId = v.payerPartyId;
    if (payerChanged || v.paidByPersonId !== entry.paidByPersonId) patch.paidByPersonId = v.paidByPersonId;
    if (v.categoryId !== entry.categoryId) patch.categoryId = v.categoryId;
    if ((payerChanged || changed.shares) && v.shares) patch.shares = v.shares;
    return save.mutateAsync(patch).then(done, fail);
  };
  const patchSettlement = (v: SettlementValues) =>
    save.mutateAsync({ date: v.date, amountCents: v.amountCents, payerPartyId: v.payerPartyId, payeePartyId: v.payeePartyId, settlementMethod: v.method }).then(done, fail);

  return (
    <div className="pad">
      <h1>Edit</h1>
      {entry.kind === "expense" ? (
        <ExpenseForm
          household={household} categories={categories} me={{ personId: me.person.id, partyId: me.person.partyId }} today={todayIn(me.household.timeZone)}
          entry={entry} submitLabel="Save" error={error} onSubmit={patchExpense}
        />
      ) : (
        <SettlementForm
          household={household} initial={{ fromPartyId: entry.payerPartyId, toPartyId: entry.payeePartyId!, cents: entry.amountCents }} today={entry.date}
          submitLabel="Save" error={error} onSubmit={patchSettlement}
        />
      )}
    </div>
  );
}
