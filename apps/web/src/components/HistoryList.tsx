import type { HistoryView } from "@hl/shared";
import { when } from "../lib/format";
import { historyActor } from "../lib/history";
import type { Labels } from "../lib/labels";

const VERBS: Record<string, string> = {
  create: "created", update: "edited", confirm: "confirmed", discard: "discarded", delete: "deleted", restore: "restored",
  flag: "flagged", resolve: "resolved the Flag on", link: "linked", unlink: "unlinked", archive: "archived", unarchive: "unarchived",
  edit: "edited", pause: "paused", resume: "resumed", skip: "skipped a Due date of",
};
const WORDS: Record<string, string> = {
  amountCents: "amount", date: "date", description: "description", payerPartyId: "payer", paidByPersonId: "paying Person", categoryId: "Category",
  payeePartyId: "payee", settlementMethod: "method", body: "text", shares: "Shares",
  dayOfMonth: "day", end: "end condition", skips: "skipped Due dates",
};

/** Names the fields an edit changed, from its before and after snapshots. */
function changed(h: HistoryView): string {
  const b = (h.before ?? {}) as Record<string, unknown>;
  const a = (h.after ?? {}) as Record<string, unknown>;
  if (h.action !== "update" && h.action !== "edit" || typeof a !== "object") return "";
  const keys = Object.keys(WORDS).filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  return keys.length ? `: ${keys.map((k) => WORDS[k]).join(", ")}` : "";
}

/** `entryAgent` names the agent when a row's own snapshot does not. */
export function HistoryList({ history, labels, entryAgent }: { history: HistoryView[]; labels: Labels; entryAgent?: string | null }) {
  return (
    <section aria-labelledby="history-h">
      <h2 id="history-h" className="section-h">History</h2>
      <ul className="thread">
        {history.map((h) => (
          <li key={h.id} className="note small">
            <b>{historyActor(h, labels, entryAgent ?? null)}</b>{" "}
            {VERBS[h.action] ?? h.action}{h.subjectKind === "note" ? " a Note" : ""}{changed(h)}{h.reason ? ` (${h.reason})` : ""}{" "}
            <span className="mute">· {when(h.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
