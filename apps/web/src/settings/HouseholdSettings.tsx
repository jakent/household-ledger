import type { CategoryView, ShareRule } from "@hl/shared";
import { useState } from "react";
import { api } from "../api/client";
import { useCategories, useCategoryWrite, useHousehold } from "../api/hooks";
import { makeLabels } from "../lib/labels";
import { money } from "../lib/format";
import { CategoryEditor } from "./CategoryEditor";

const ruleText = (r: ShareRule) => (r.rule === "fraction" ? `${r.numerator}/${r.denominator}` : money(r.amountCents));

export function HouseholdSettings() {
  const household = useHousehold().data;
  const [showArchived, setShowArchived] = useState(false);
  const categories = useCategories(showArchived).data ?? [];
  const labels = makeLabels(household);
  const [editing, setEditing] = useState<CategoryView | "new" | null>(null);
  const [error, setError] = useState<string>();
  const create = useCategoryWrite(api.categories.create);
  const update = useCategoryWrite((a: { id: string; body: Parameters<typeof api.categories.update>[1] }) => api.categories.update(a.id, a.body));
  const archive = useCategoryWrite(api.categories.archive);
  const unarchive = useCategoryWrite(api.categories.unarchive);
  const act = (p: Promise<unknown>) => p.then(() => (setError(undefined), true), (e: Error) => (setError(e.message), false));
  const parties = household?.parties ?? [];

  return (
    <section aria-labelledby="household-h" className="settings-section">
      <h2 id="household-h" className="section-h">Household</h2>
      <h3 className="sub-h">Parties</h3>
      <ul className="list plain">
        {parties.map((p) => (
          <li key={p.id} className="set-row stack"><b>{p.name}</b><span className="mute">{p.people.map((x) => x.displayName).join(", ")}</span></li>
        ))}
      </ul>
      <h3 className="sub-h">Categories</h3>
      <label className="set-row"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> <span>Show archived</span></label>
      <ul className="list plain">
        {categories.map((c) =>
          editing !== "new" && editing?.id === c.id ? (
            <li key={c.id}><CategoryEditor parties={parties} category={c} onCancel={() => setEditing(null)} onSave={(body) => act(update.mutateAsync({ id: c.id, body })).then((ok) => ok && setEditing(null))} /></li>
          ) : (
            <li key={c.id} className="set-row stack">
              <b>{c.name}{c.archivedAt ? " (archived)" : ""}</b>
              <span className="mute small">{parties.map((p) => (c.shares[p.id] ? `${labels.party(p.id)} ${ruleText(c.shares[p.id]!)}` : null)).filter(Boolean).join(" · ")}</span>
              <span className="actions">
                <button type="button" className="btn ghost" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>Edit</button>
                {c.archivedAt ? (
                  <button type="button" className="btn ghost" aria-label={`Unarchive ${c.name}`} onClick={() => act(unarchive.mutateAsync(c.id))}>Unarchive</button>
                ) : (
                  <button type="button" className="btn ghost" aria-label={`Archive ${c.name}`} onClick={() => act(archive.mutateAsync(c.id))}>Archive</button>
                )}
              </span>
            </li>
          ),
        )}
      </ul>
      {error && <p role="alert" className="error pad tight">{error}</p>}
      {editing === "new" ? (
        <CategoryEditor parties={parties} onCancel={() => setEditing(null)} onSave={(body) => act(create.mutateAsync(body)).then((ok) => ok && setEditing(null))} />
      ) : (
        <div className="pad tight"><button type="button" className="btn ghost" onClick={() => setEditing("new")}>Add a Category</button></div>
      )}
    </section>
  );
}
