import { formatCents, parseDollars, SETTLEMENT_METHODS, type HouseholdWithCategories, type SettlementMethod } from "@hl/shared";
import { useState } from "react";
import type { SettlementValues } from "../lib/entry-values";
import { settlementPayee, type SettlementStart } from "../lib/settlement";

/** Where the form starts: a new Settlement from the Balance, or an existing one with its own date and method (none included). */
export interface SettlementInitial extends SettlementStart { date: string; method: SettlementMethod | null }

interface Props {
  household: HouseholdWithCategories;
  initial: SettlementInitial;
  submitLabel: string;
  error?: string | undefined;
  onSubmit: (values: SettlementValues) => Promise<unknown>;
}

const METHOD_LABELS = { venmo: "Venmo", zelle: "Zelle", cash: "Cash", other: "Other" } as const;

export function SettlementForm({ household, initial, submitLabel, error, onSubmit }: Props) {
  const [from, setFrom] = useState(initial.fromPartyId);
  const [amount, setAmount] = useState(initial.cents ? formatCents(initial.cents).slice(1).replace(/,/g, "") : "");
  const [method, setMethod] = useState<SettlementMethod | "">(initial.method ?? "");
  const [date, setDate] = useState(initial.date);
  const [busy, setBusy] = useState(false);
  const to = settlementPayee(household.parties.map((p) => p.id), from, initial);
  const cents = parseDollars(amount);
  const name = (id: string) => household.parties.find((p) => p.id === id)?.name ?? "Someone";
  const submit = () => {
    if (!cents) return;
    setBusy(true);
    void onSubmit({ date, amountCents: cents, payerPartyId: from, payeePartyId: to, method: method || null }).finally(() => setBusy(false));
  };
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), submit())}>
      <p className="mute small">Enter what was actually sent. Partial is fine.</p>
      <label className="field">From
        <select value={from} onChange={(e) => setFrom(e.target.value)}>
          {household.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <p className="mute">to {name(to)}</p>
      <label className="field">Amount sent<input inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field">Via
        <select value={method} onChange={(e) => setMethod(e.target.value as SettlementMethod | "")}>
          <option value="">Not specified</option>
          {SETTLEMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
        </select>
      </label>
      <label className="field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn ok block" type="submit" disabled={!cents || cents <= 0 || busy}>{submitLabel}</button>
    </form>
  );
}
