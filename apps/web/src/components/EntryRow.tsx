import type { EntryView } from "@hl/shared";
import { Link } from "@tanstack/react-router";
import { entryTitle, type Labels } from "../lib/labels";
import { money, shortDate } from "../lib/format";

/** One Entry in a list: a link to its detail. Plain props, no fetching. */
export function EntryRow({ entry, labels }: { entry: EntryView; labels: Labels }) {
  const category = labels.category(entry.categoryId);
  const meta =
    entry.kind === "settlement"
      ? `${shortDate(entry.date)} · ${labels.party(entry.payerPartyId)} paid ${labels.party(entry.payeePartyId)}`
      : [shortDate(entry.date), category, `${labels.party(entry.payerPartyId)} paid`].filter(Boolean).join(" · ");
  return (
    <Link to="/entries/$entryId" params={{ entryId: entry.id }} className="entry">
      <span className="entry-main">
        <span className="entry-title">{entryTitle(entry)}</span>
        <span className="entry-meta">{meta}</span>
        <span className="pills">
          {entry.status === "draft" && <span className="pill draft">Draft</span>}
          {entry.openFlag && <span className="pill flag">Flagged</span>}
          {entry.kind === "settlement" && <span className="pill">Settlement</span>}
          {entry.sourceAgent && <span className="pill agent">From {entry.sourceAgent}</span>}
          {entry.scheduleId && <span className="pill sched">Schedule</span>}
          {entry.deletedAt && <span className="pill">Deleted</span>}
        </span>
      </span>
      <span className="entry-amount">{money(entry.amountCents)}</span>
    </Link>
  );
}
