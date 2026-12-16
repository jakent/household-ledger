import { parseDollars, formatCents, type CategoryView, type EntryView, type HouseholdWithCategories, type ShareRule, type SharesInput } from "@hl/shared";
import { useMemo, useState } from "react";
import { emptyField, fieldFromRule, previewShares, ruleFromField, type ShareField } from "../lib/share-fields";
import { money } from "../lib/format";
import { ShareEditor } from "./ShareEditor";

export interface ExpenseValues {
  date: string;
  amountCents: number;
  description: string;
  payerPartyId: string;
  paidByPersonId: string | null;
  categoryId: string | null;
  /** Present when the Person set the Shares (or there is no Category to take them from). */
  shares: SharesInput | undefined;
  note: string;
}

interface Props {
  household: HouseholdWithCategories;
  categories: CategoryView[];
  me: { personId: string; partyId: string };
  today: string;
  /** Editing: the Entry to start from. */
  entry?: EntryView;
  submitLabel: string;
  error?: string | undefined;
  onSubmit: (values: ExpenseValues, changed: { shares: boolean }) => Promise<unknown>;
}

const MESSAGES = { too_much: "Shares add up to more than the amount.", invalid: "A Share can’t be more than the whole." } as const;

/** The Expense form: all state is the Person's typing; Shares are previewed with the shared resolver. */
export function ExpenseForm({ household, categories, me, today, entry, submitLabel, error, onSubmit }: Props) {
  const partyIds = household.parties.map((p) => p.id);
  const categoryById = (id: string) => categories.find((c) => c.id === id);
  const defaultsFor = (categoryId: string, payer: string) => {
    const cat = categoryById(categoryId);
    return Object.fromEntries(partyIds.filter((id) => id !== payer).map((id) => [id, fieldFromRule(cat?.shares[id])]));
  };

  const [date, setDate] = useState(entry?.date ?? today);
  const [amount, setAmount] = useState(entry ? formatCents(entry.amountCents).slice(1).replace(/,/g, "") : "");
  const [description, setDescription] = useState(entry?.description ?? "");
  const [payer, setPayer] = useState(entry?.payerPartyId ?? me.partyId);
  const [person, setPerson] = useState(entry ? entry.paidByPersonId ?? "" : me.personId);
  const [categoryId, setCategoryId] = useState(entry?.categoryId ?? "");
  const [overridden, setOverridden] = useState(false);
  const [note, setNote] = useState("");
  const [fields, setFields] = useState<Record<string, ShareField>>(() => {
    const own = Object.fromEntries((entry?.shares ?? []).filter((s) => s.rule !== "remainder").map((s) => [s.partyId, fieldFromRule(s.rule as ShareRule)]));
    return { ...defaultsFor(entry?.categoryId ?? "", entry?.payerPartyId ?? me.partyId), ...own };
  });
  const [busy, setBusy] = useState(false);

  const payerParty = household.parties.find((p) => p.id === payer)!;
  const others = household.parties.filter((p) => p.id !== payer);
  const cents = parseDollars(amount);
  const amountCents = cents !== null && cents > 0 ? cents : null;
  const preview = useMemo(() => previewShares({ amountCents, payerPartyId: payer, partyIds, fields }), [amountCents, payer, partyIds.join(), fields]);
  const usable = categories.filter((c) => !c.archivedAt || c.id === entry?.categoryId);

  const changeCategory = (id: string) => {
    setCategoryId(id);
    setFields(defaultsFor(id, payer));
    setOverridden(!!entry);
  };
  const changePayer = (id: string) => {
    setPayer(id);
    setPerson(household.parties.find((p) => p.id === id)!.people.some((x) => x.id === me.personId) ? me.personId : "");
    setFields(defaultsFor(categoryId, id));
    setOverridden(!!entry);
  };
  const edit = (partyId: string, f: ShareField) => {
    setFields({ ...fields, [partyId]: f });
    setOverridden(true);
  };

  const needsShares = overridden || !categoryId;
  const ready = amountCents !== null && preview.ok && (categoryId !== "" || needsShares);
  const message = preview.ok || preview.reason === "incomplete" ? null : MESSAGES[preview.reason];

  const submit = async () => {
    if (!ready || amountCents === null) return;
    const shares = needsShares ? Object.fromEntries(others.map((p) => [p.id, ruleFromField(fields[p.id] ?? emptyField)!])) : undefined;
    setBusy(true);
    await onSubmit({ date, amountCents, description: description.trim(), payerPartyId: payer, paidByPersonId: person || null, categoryId: categoryId || null, shares, note: note.trim() }, { shares: needsShares }).finally(() => setBusy(false));
  };

  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), submit())}>
      <label className="field">Description<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Electric (Dec)" /></label>
      <label className="field">Amount<input inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="field">Paid by
        <select value={payer} onChange={(e) => changePayer(e.target.value)}>
          {household.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="field">Paying Person
        <select value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Not specified</option>
          {payerParty.people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
        </select>
      </label>
      <label className="field">Category
        <select value={categoryId} onChange={(e) => changeCategory(e.target.value)}>
          <option value="">Choose a Category</option>
          {usable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <ShareEditor parties={others} fields={fields} onChange={edit} />
      <p className="preview" aria-live="polite">
        {preview.ok
          ? others.map((p) => <span key={p.id} className="block"><b>{p.name} will owe {money(preview.owed[p.id] ?? 0)}</b></span>)
          : message ?? <span className="mute">Enter an amount and a Share to see the split.</span>}
      </p>
      {!entry && <label className="field">Note (optional)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything worth remembering" /></label>}
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn block" type="submit" disabled={!ready || busy}>{submitLabel}</button>
    </form>
  );
}
