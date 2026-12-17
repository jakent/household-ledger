import type { CategoryView, SharesInput } from "@hl/shared";
import { isValidShareRule } from "@hl/shared";
import { useState } from "react";
import { ShareEditor } from "../components/ShareEditor";
import { fieldFromRule, ruleFromField, type ShareField } from "../lib/share-fields";

interface Props {
  parties: { id: string; name: string }[];
  category?: CategoryView;
  onSave: (body: { name: string; shares: SharesInput }) => Promise<unknown>;
  onCancel: () => void;
}

/** A Category's name and its default Share for each Party (used when another Party pays). */
export function CategoryEditor({ parties, category, onSave, onCancel }: Props) {
  const [name, setName] = useState(category?.name ?? "");
  const [fields, setFields] = useState<Record<string, ShareField>>(() => Object.fromEntries(parties.map((p) => [p.id, fieldFromRule(category?.shares[p.id])])));
  const rules = parties.map((p) => [p.id, ruleFromField(fields[p.id]!)] as const);
  const valid = name.trim() !== "" && rules.every(([, r]) => r !== null && isValidShareRule(r));
  return (
    <form className="card form" onSubmit={(e) => (e.preventDefault(), valid && onSave({ name: name.trim(), shares: Object.fromEntries(rules.map(([id, r]) => [id, r!])) }))}>
      <label className="field">Category name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      <p className="mute small">Default Shares: what each Party owes when another Party pays.</p>
      <ShareEditor parties={parties} fields={fields} onChange={(id, f) => setFields({ ...fields, [id]: f })} />
      <div className="actions">
        <button className="btn" type="submit" disabled={!valid}>Save Category</button>
        <button className="btn ghost" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
