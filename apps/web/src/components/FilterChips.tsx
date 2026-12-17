import { FILTERS, type FilterKey } from "../lib/activity-filters";

export function FilterChips({ value, onChange }: { value: FilterKey; onChange: (key: FilterKey) => void }) {
  return (
    <div className="chips" role="group" aria-label="Filter">
      {FILTERS.map((f) => (
        <button key={f.key} type="button" className={`chip${f.key === value ? " on" : ""}`} aria-pressed={f.key === value} onClick={() => onChange(f.key)}>
          {f.label}
        </button>
      ))}
    </div>
  );
}
