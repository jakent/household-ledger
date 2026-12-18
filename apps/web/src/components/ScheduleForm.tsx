import { MAX_DESCRIPTION, MAX_END_COUNT, firstDueOnOrAfter, formatCents, isDate, isDueDate, parseDollars, type CategoryView, type EndCondition, type HouseholdWithCategories, type ScheduleView } from "@hl/shared";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { endFields, endFromFields, type EndFields, type ScheduleValues } from "../lib/schedule-values";
import { emptyField, fieldFromRule, previewShares, ruleFromField, type ShareField } from "../lib/share-fields";
import { money } from "../lib/format";
import { ShareEditor } from "./ShareEditor";

interface Props {
  household: HouseholdWithCategories;
  categories: CategoryView[];
  today: string;
  /** The caller's Party: who pays by default. */
  myPartyId: string;
  /** Editing: the Schedule to start from (its first Due date is not editable). */
  schedule?: ScheduleView;
  submitLabel: string;
  error?: string | undefined;
  onSubmit: (values: ScheduleValues) => Promise<unknown>;
}

const MESSAGES = { too_much: "Shares add up to more than the amount.", invalid: "A Share can’t be more than the whole." } as const;
const END_LABELS: Record<EndCondition["kind"], string> = { none: "Never", count: "After a number of Expenses", date: "On a date", total: "At a total" };

/** The Schedule form: all state is the Person's typing; Shares are previewed with the shared resolver. */
export function ScheduleForm({ household, categories, today, myPartyId, schedule, submitLabel, error, onSubmit }: Props) {
  const partyIds = household.parties.map((p) => p.id);
  const defaultsFor = (categoryId: string, payer: string) => {
    const cat = categories.find((c) => c.id === categoryId);
    return Object.fromEntries(partyIds.filter((id) => id !== payer).map((id) => [id, fieldFromRule(cat?.shares[id])]));
  };

  const [description, setDescription] = useState(schedule?.description ?? "");
  const [amount, setAmount] = useState(schedule ? formatCents(schedule.amountCents).slice(1).replace(/,/g, "") : "");
  const [payer, setPayer] = useState(schedule?.payerPartyId ?? myPartyId);
  const [categoryId, setCategoryId] = useState(schedule?.categoryId ?? "");
  const [day, setDay] = useState(String(schedule?.dayOfMonth ?? Math.min(28, Number(today.slice(8)))));
  const [firstDue, setFirstDue] = useState<string | null>(null);
  const [overridden, setOverridden] = useState(false);
  const [end, setEnd] = useState<EndFields>(endFields(schedule?.end ?? { kind: "none" }));
  const [fields, setFields] = useState<Record<string, ShareField>>(() => ({
    ...defaultsFor(schedule?.categoryId ?? "", schedule?.payerPartyId ?? myPartyId),
    ...Object.fromEntries(Object.entries(schedule?.shares ?? {}).map(([id, rule]) => [id, fieldFromRule(rule)])),
  }));
  const [busy, setBusy] = useState(false);

  const others = household.parties.filter((p) => p.id !== payer);
  const cents = parseDollars(amount);
  const amountCents = cents !== null && cents > 0 ? cents : null;
  const dayOfMonth = /^\d{1,2}$/.test(day) && Number(day) >= 1 && Number(day) <= 28 ? Number(day) : null;
  const firstDueDate = firstDue ?? (dayOfMonth ? firstDueOnOrAfter({ firstDueDate: today, dayOfMonth }, today) : "");
  const firstDueOk = !!schedule || (dayOfMonth !== null && isDate(firstDueDate) && isDueDate({ firstDueDate, dayOfMonth }, firstDueDate));
  const endCondition = endFromFields(end);
  const preview = useMemo(() => previewShares({ amountCents, payerPartyId: payer, partyIds, fields }), [amountCents, payer, partyIds.join(), fields]);
  const usable = categories.filter((c) => !c.archivedAt || c.id === schedule?.categoryId);

  const changeCategory = (id: string) => { setCategoryId(id); setFields(defaultsFor(id, payer)); setOverridden(false); };
  const changePayer = (id: string) => { setPayer(id); setFields(defaultsFor(categoryId, id)); setOverridden(false); };

  const ready = !!description.trim() && amountCents !== null && !!categoryId && dayOfMonth !== null && firstDueOk && endCondition !== null && preview.ok;
  const message = preview.ok || preview.reason === "incomplete" ? null : MESSAGES[preview.reason];

  const submit = async () => {
    if (!ready || amountCents === null || dayOfMonth === null || !endCondition) return;
    const shares = Object.fromEntries(others.map((p) => [p.id, ruleFromField(fields[p.id] ?? emptyField)!]));
    setBusy(true);
    await onSubmit({ description: description.trim(), amountCents, payerPartyId: payer, categoryId, dayOfMonth, firstDueDate, shares, sharesOverridden: overridden, end: endCondition }).finally(() => setBusy(false));
  };

  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), submit())}>
      <label className="field">Description<input value={description} maxLength={MAX_DESCRIPTION} onChange={(e) => setDescription(e.target.value)} placeholder="Internet" /></label>
      <label className="field">Amount<input inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field">Paid by
        <select value={payer} onChange={(e) => changePayer(e.target.value)}>{household.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </label>
      <label className="field">Category
        <select value={categoryId} onChange={(e) => changeCategory(e.target.value)}>
          <option value="">Choose a Category</option>
          {usable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {!categoryId && (usable.length === 0
        ? <p className="mute">Add a Category in <Link to="/settings">Settings</Link> first.</p>
        : <p className="mute">Choose a Category.</p>)}
      <label className="field">Day of the month<input inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} /></label>
      {!schedule && (
        <>
          <label className="field">First Due date<input type="date" value={firstDueDate} onChange={(e) => setFirstDue(e.target.value)} /></label>
          {!firstDueOk && dayOfMonth !== null && <p className="error">The first Due date must fall on day {dayOfMonth}.</p>}
        </>
      )}
      <ShareEditor parties={others} fields={fields} onChange={(id, f) => { setFields({ ...fields, [id]: f }); setOverridden(true); }} />
      <p className="preview" aria-live="polite">
        {preview.ok
          ? others.map((p) => <span key={p.id} className="block"><b>{p.name} will owe {money(preview.owed[p.id] ?? 0)} each time</b></span>)
          : message ?? <span className="mute">Enter an amount and a Share to see the split.</span>}
      </p>
      <label className="field">Ends
        <select value={end.kind} onChange={(e) => setEnd({ ...end, kind: e.target.value as EndCondition["kind"] })}>
          {(Object.keys(END_LABELS) as EndCondition["kind"][]).map((k) => <option key={k} value={k}>{END_LABELS[k]}</option>)}
        </select>
      </label>
      {end.kind === "count" && <label className="field">Number of Expenses<input inputMode="numeric" maxLength={String(MAX_END_COUNT).length} value={end.count} onChange={(e) => setEnd({ ...end, count: e.target.value })} /></label>}
      {end.kind === "date" && <label className="field">Last date<input type="date" value={end.date} onChange={(e) => setEnd({ ...end, date: e.target.value })} /></label>}
      {end.kind === "total" && <label className="field">Total<input inputMode="decimal" placeholder="0.00" value={end.total} onChange={(e) => setEnd({ ...end, total: e.target.value })} /></label>}
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn block" type="submit" disabled={!ready || busy}>{submitLabel}</button>
    </form>
  );
}
