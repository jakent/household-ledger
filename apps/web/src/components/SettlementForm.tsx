import { formatCents, parseDollars, SETTLEMENT_METHODS, type HouseholdWithCategories } from "@hl/shared";
import { useState } from "react";

export interface SettlementValues { date: string; amountCents: number; payerPartyId: string; payeePartyId: string; method: (typeof SETTLEMENT_METHODS)[number] }

interface Props {
  household: HouseholdWithCategories;
  /** Starting point: the full Balance and its direction (none when square). */
  initial: { fromPartyId: string; toPartyId: string; cents: number | null };
  today: string;
  submitLabel: string;
  error?: string | undefined;
  onSubmit: (values: SettlementValues) => Promise<unknown>;
}

const METHOD_LABELS = { venmo: "Venmo", zelle: "Zelle", cash: "Cash", other: "Other" } as const;

export function SettlementForm({ household, initial, today, submitLabel, error, onSubmit }: Props) {
  const [from, setFrom] = useState(initial.fromPartyId);
  const [amount, setAmount] = useState(initial.cents ? formatCents(initial.cents).slice(1).replace(/,/g, "") : "");
  const [method, setMethod] = useState<SettlementValues["method"]>("venmo");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  // With two Parties the other one is the payee; with more, the Balance's own counterpart until the sender changes.
  const to = from === initial.fromPartyId ? initial.toPartyId : household.parties.find((p) => p.id !== from)!.id;
  const cents = parseDollars(amount);
  const name = (id: string) => household.parties.find((p) => p.id === id)?.name ?? "Someone";
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), cents && (setBusy(true), onSubmit({ date, amountCents: cents, payerPartyId: from, payeePartyId: to, method }).finally(() => setBusy(false))))}>
      <p className="mute small">Enter what was actually sent. Partial is fine.</p>
      <label className="field">From
        <select value={from} onChange={(e) => setFrom(e.target.value)}>
          {household.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <p className="mute">to {name(to)}</p>
      <label className="field">Amount sent<input inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field">Via
        <select value={method} onChange={(e) => setMethod(e.target.value as SettlementValues["method"])}>
          {SETTLEMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
        </select>
      </label>
      <label className="field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn ok block" type="submit" disabled={!cents || cents <= 0 || busy}>{submitLabel}</button>
    </form>
  );
}
