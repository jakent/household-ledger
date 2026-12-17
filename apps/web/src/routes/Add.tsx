import { getRouteApi } from "@tanstack/react-router";
import { useBalance, useCategories, useHousehold, useMe, useSchedules } from "../api/hooks";
import { useCreateExpense, useCreateSettlement } from "../api/writes";
import { ExpenseForm } from "../components/ExpenseForm";
import { PageHeading } from "../components/PageHeading";
import { SettlementForm } from "../components/SettlementForm";
import { settlementPrefill } from "../lib/settlement";
import { todayIn } from "../lib/today";

const route = getRouteApi("/add");

export function Add() {
  const { kind = "expense" } = route.useSearch();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const household = useHousehold().data;
  const categories = useCategories().data;
  const balance = useBalance().data;
  const schedules = useSchedules().data;
  const expense = useCreateExpense();
  const settlement = useCreateSettlement();

  if (!me || !household || !categories || !balance) return <p className="pad mute" role="status">Loading…</p>;
  const today = todayIn(me.household.timeZone);
  const start = settlementPrefill(balance.pairs, me.person.partyId, household.parties);

  return (
    <div className="pad">
      <PageHeading>Add</PageHeading>
      <div className="seg" role="group" aria-label="Kind">
        {(["expense", "settlement"] as const).map((k) => (
          <button key={k} type="button" className={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => navigate({ search: { kind: k }, replace: true })}>
            {k === "expense" ? "Expense" : "Settlement"}
          </button>
        ))}
      </div>
      {kind === "expense" ? (
        <ExpenseForm
          household={household} categories={categories} me={{ personId: me.person.id, partyId: me.person.partyId }} today={today} schedules={(schedules ?? []).filter((s) => !s.ended)} submitLabel="Add Expense" error={expense.error}
          onSubmit={async (v) => {
            const created = await expense.create(v);
            // The Expense exists even if its first Note was refused: open it there, with the Note ready to send again.
            if (created) await navigate({ to: "/entries/$entryId", params: { entryId: created.entry.id }, ...(created.noteError ? { state: { failedNote: { body: created.note, message: created.noteError } } } : {}) });
          }}
        />
      ) : (
        <SettlementForm
          key={`${start.fromPartyId}-${start.cents}`} household={household} initial={{ ...start, date: today, method: "venmo" }} submitLabel="Record Settlement" error={settlement.error}
          onSubmit={async (v) => (await settlement.create(v)) && navigate({ to: "/" })}
        />
      )}
    </div>
  );
}
