import type { EntryView } from "@hl/shared";
import { Link } from "@tanstack/react-router";
import { entryTitle, type Labels } from "../lib/labels";
import { PageHeading } from "./PageHeading";
import { money, shortDate } from "../lib/format";

const METHODS: Record<string, string> = { venmo: "Venmo", zelle: "Zelle", cash: "Cash", other: "Other" };

/** The facts of one Entry: who paid, the Category, the Shares, the Schedule and where it came from. */
export function EntryFacts({ entry: e, labels, scheduleName }: { entry: EntryView; labels: Labels; scheduleName?: string | undefined }) {
  const payer = labels.party(e.payerPartyId);
  const category = labels.category(e.categoryId);
  return (
    <>
      <div className="title-row">
        <PageHeading grow>{entryTitle(e)}</PageHeading>
        <p className="amount">{money(e.amountCents)}</p>
      </div>
      <p className="mute">{shortDate(e.date)} · {e.kind === "settlement" ? "Settlement" : "Expense"}</p>
      <dl className="facts">
        {e.kind === "settlement" ? (
          <>
            <div><dt>From</dt><dd>{payer}</dd></div>
            <div><dt>To</dt><dd>{labels.party(e.payeePartyId)}</dd></div>
            {e.settlementMethod && <div><dt>Via</dt><dd>{METHODS[e.settlementMethod]}</dd></div>}
          </>
        ) : (
          <>
            <div><dt>Paid by</dt><dd>{e.paidByPersonId ? `${payer} (${labels.person(e.paidByPersonId)})` : payer}</dd></div>
            {category && <div><dt>Category</dt><dd>{category}</dd></div>}
            {e.shares.filter((s) => s.rule !== "remainder").map((s) => (
              <div key={s.partyId}>
                <dt>{labels.party(s.partyId)} owes</dt>
                <dd><span>{money(s.owedCents)}</span> <span className="rule">{s.rule === "remainder" ? "" : s.rule.rule === "fraction" ? `${s.rule.numerator}/${s.rule.denominator}` : "exact"}</span></dd>
              </div>
            ))}
          </>
        )}
        {e.scheduleId && <div><dt>Schedule</dt><dd><Link to="/schedules/$scheduleId" params={{ scheduleId: e.scheduleId }}>{scheduleName ?? "Schedule"}</Link>{e.dueDate && <span className="rule"> due {shortDate(e.dueDate)}</span>}</dd></div>}
      </dl>
      <h2 className="section-h">Source</h2>
      {e.sourceAgent || e.sourceChat || e.ynabTransactionId ? (
        <dl className="facts">
          {e.sourceAgent && <div><dt>Agent</dt><dd>{e.sourceAgent}</dd></div>}
          {e.sourceChat && <div><dt>Chat</dt><dd>{e.sourceChat}</dd></div>}
          {e.ynabTransactionId && <div><dt>YNAB</dt><dd className="break">{e.ynabTransactionId}</dd></div>}
        </dl>
      ) : (
        <p className="pad tight mute">{e.createdChannel === "schedule" ? "Posted by its Schedule" : e.sourceImport ? "Imported" : "Entered by hand"}</p>
      )}
    </>
  );
}
