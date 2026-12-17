import { emptyField, type ShareField } from "../lib/share-fields";

interface Props {
  /** The Parties that are not paying: each has a Share. */
  parties: { id: string; name: string }[];
  fields: Record<string, ShareField>;
  onChange: (partyId: string, field: ShareField) => void;
}

/** One Share per non-paying Party, as a fraction or an exact amount. */
export function ShareEditor({ parties, fields, onChange }: Props) {
  return (
    <>
      {parties.map((p) => {
        const f = fields[p.id] ?? emptyField;
        return (
          <fieldset key={p.id} className="share">
            <legend>{p.name}’s Share</legend>
            <div className="seg">
              <button type="button" className={f.mode === "fraction" ? "on" : ""} aria-pressed={f.mode === "fraction"} onClick={() => onChange(p.id, { ...f, mode: "fraction" })}>Fraction</button>
              <button type="button" className={f.mode === "amount" ? "on" : ""} aria-pressed={f.mode === "amount"} onClick={() => onChange(p.id, { ...f, mode: "amount" })}>Exact amount</button>
            </div>
            {f.mode === "fraction" ? (
              <div className="row fraction">
                <input aria-label={`${p.name} numerator`} inputMode="numeric" value={f.num} onChange={(e) => onChange(p.id, { ...f, num: e.target.value })} />
                <span aria-hidden="true">/</span>
                <input aria-label={`${p.name} denominator`} inputMode="numeric" value={f.den} onChange={(e) => onChange(p.id, { ...f, den: e.target.value })} />
              </div>
            ) : (
              <input aria-label={`${p.name} amount`} inputMode="decimal" placeholder="0.00" value={f.amount} onChange={(e) => onChange(p.id, { ...f, amount: e.target.value })} />
            )}
          </fieldset>
        );
      })}
    </>
  );
}
