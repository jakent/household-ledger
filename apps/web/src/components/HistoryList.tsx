import type { HistoryView } from "@hl/shared";
import { when } from "../lib/format";
import type { Labels } from "../lib/labels";

const VERBS: Record<string, string> = {
  create: "created", update: "edited", confirm: "confirmed", discard: "discarded", delete: "deleted", restore: "restored",
  flag: "flagged", resolve: "resolved the Flag on", link: "linked", unlink: "unlinked", archive: "archived", unarchive: "unarchived",
};
const CHANNELS: Record<string, string> = { mcp: "An agent", schedule: "A Schedule", import: "The import", ui: "Someone" };
const WORDS: Record<string, string> = {
  amountCents: "amount", date: "date", description: "description", payerPartyId: "payer", paidByPersonId: "paying Person", categoryId: "Category",
  payeePartyId: "payee", settlementMethod: "method", body: "text", shares: "Shares",
};

/** Names the fields an edit changed, from its before and after snapshots. */
function changed(h: HistoryView): string {
  const b = (h.before ?? {}) as Record<string, unknown>;
  const a = (h.after ?? {}) as Record<string, unknown>;
  if (h.action !== "update" || typeof a !== "object") return "";
  const keys = Object.keys(WORDS).filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  return keys.length ? `: ${keys.map((k) => WORDS[k]).join(", ")}` : "";
}

export function HistoryList({ history, labels }: { history: HistoryView[]; labels: Labels }) {
  return (
    <section aria-labelledby="history-h">
      <h2 id="history-h" className="section-h">History</h2>
      <ul className="thread">
        {history.map((h) => (
          <li key={h.id} className="note small">
            <b>{h.actorPersonId ? labels.person(h.actorPersonId) : CHANNELS[h.channel]}</b>{" "}
            {VERBS[h.action] ?? h.action}{h.subjectKind === "note" ? " a note" : ""}{changed(h)}{h.reason ? ` (${h.reason})` : ""}{" "}
            <span className="mute">· {when(h.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
