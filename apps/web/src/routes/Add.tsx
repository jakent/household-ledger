import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../api/client";
import { useBalance, useCategories, useHousehold, useLedgerWrite, useMe } from "../api/hooks";
import { ExpenseForm, type ExpenseValues } from "../components/ExpenseForm";
import { SettlementForm, type SettlementValues } from "../components/SettlementForm";
import { todayIn } from "../lib/today";

const route = getRouteApi("/add");

export function Add() {
  const { kind = "expense" } = route.useSearch();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const household = useHousehold().data;
  const categories = useCategories().data;
  const balance = useBalance().data;
  const [error, setError] = useState<string>();
  const createExpense = useLedgerWrite(async (v: ExpenseValues) => {
    const created = await api.entries.create({
      kind: "expense", date: v.date, amountCents: v.amountCents, payerPartyId: v.payerPartyId,
      ...(v.description ? { description: v.description } : {}), ...(v.paidByPersonId ? { paidByPersonId: v.paidByPersonId } : {}),
      ...(v.categoryId ? { categoryId: v.categoryId } : {}), ...(v.shares ? { shares: v.shares } : {}),
    });
    if (v.note) await api.notes.add(created.id, v.note);
    return created;
  });
  const createSettlement = useLedgerWrite((v: SettlementValues) =>
    api.entries.create({ kind: "settlement", date: v.date, amountCents: v.amountCents, payerPartyId: v.payerPartyId, payeePartyId: v.payeePartyId, method: v.method }),
  );

  if (!me || !household || !categories || !balance) return <p className="pad mute" role="status">Loading…</p>;
  const today = todayIn(me.household.timeZone);
  const mine = balance.pairs.find((p) => p.debtorPartyId === me.person.partyId || p.creditorPartyId === me.person.partyId);
  const other = household.parties.find((p) => p.id !== me.person.partyId)!;
  const initial = mine
    ? { fromPartyId: mine.debtorPartyId, toPartyId: mine.creditorPartyId, cents: mine.cents }
    : { fromPartyId: me.person.partyId, toPartyId: other.id, cents: null };

  return (
    <div className="pad">
      <h1>Add</h1>
      <div className="seg" role="group" aria-label="Kind">
        {(["expense", "settlement"] as const).map((k) => (
          <button key={k} type="button" className={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => navigate({ search: { kind: k }, replace: true })}>
            {k === "expense" ? "Expense" : "Settlement"}
          </button>
        ))}
      </div>
      {kind === "expense" ? (
        <ExpenseForm
          household={household} categories={categories} me={{ personId: me.person.id, partyId: me.person.partyId }} today={today} submitLabel="Add Expense" error={error}
          onSubmit={(v) => createExpense.mutateAsync(v).then((e) => navigate({ to: "/entries/$entryId", params: { entryId: e.id } }), (e: Error) => setError(e.message))}
        />
      ) : (
        <SettlementForm
          key={`${initial.fromPartyId}-${initial.cents}`} household={household} initial={initial} today={today} submitLabel="Record Settlement" error={error}
          onSubmit={(v) => createSettlement.mutateAsync(v).then(() => navigate({ to: "/" }), (e: Error) => setError(e.message))}
        />
      )}
    </div>
  );
}
