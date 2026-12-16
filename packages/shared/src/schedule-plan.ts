/**
 * What a Schedule posts and what it shows, decided from plain facts: the
 * Schedule's rule, its linked live Expenses and today's local date. Pure, so
 * the clock and the preview agree and either is easy to change.
 */
import { dueDatesFrom, type DueRule } from "./due-dates";

export type EndCondition =
  | { kind: "none" }
  | { kind: "count"; count: number }
  | { kind: "date"; date: string }
  | { kind: "total"; totalCents: number };

export interface ScheduleFacts extends DueRule {
  amountCents: number;
  /** The earliest Due date the clock may post. */
  postFrom: string;
  end: EndCondition;
  paused: boolean;
  /** Skipped Due dates. */
  skips: string[];
}

/** A live (not deleted) Expense linked to the Schedule, with or without a Due date. */
export interface LinkedEntry {
  dueDate: string | null;
  status: "draft" | "confirmed";
  amountCents: number;
}

export interface Posting {
  dueDate: string;
  amountCents: number;
}

export type Remaining =
  | { kind: "none" }
  | { kind: "count"; postings: number }
  | { kind: "date"; endDate: string }
  | { kind: "total"; amountCents: number; postings: number };

export interface ScheduleDescription {
  paidSoFarCents: number;
  ended: boolean;
  next: Posting | null;
  remaining: Remaining;
  /** For a total: the Due date of the last posting, if it falls within 100 years. */
  projectedLastDate: string | null;
}

const MAX_LOOKAHEAD = 1200;

function confirmedTotals(entries: LinkedEntry[]) {
  const confirmed = entries.filter((e) => e.status === "confirmed");
  return { count: confirmed.length, paid: confirmed.reduce((sum, e) => sum + e.amountCents, 0) };
}

/** Postings still to come, oldest first, as if each were posted in turn; ends where the end condition does. */
function* upcoming(s: ScheduleFacts, entries: LinkedEntry[]): Generator<Posting> {
  const held = new Set(entries.flatMap((e) => (e.dueDate ? [e.dueDate] : [])));
  const skipped = new Set(s.skips);
  let { count, paid } = confirmedTotals(entries);
  for (const dueDate of dueDatesFrom(s, s.postFrom)) {
    if (s.end.kind === "count" && count >= s.end.count) return;
    if (s.end.kind === "total" && paid >= s.end.totalCents) return;
    if (s.end.kind === "date" && dueDate > s.end.date) return;
    if (held.has(dueDate) || skipped.has(dueDate)) continue;
    const amountCents = s.end.kind === "total" ? Math.min(s.amountCents, s.end.totalCents - paid) : s.amountCents;
    yield { dueDate, amountCents };
    count += 1;
    paid += amountCents;
  }
}

/** The Due dates the clock should post now: every postable one up to `today`, oldest first. */
export function postable(s: ScheduleFacts, entries: LinkedEntry[], today: string): Posting[] {
  if (s.paused) return [];
  const out: Posting[] = [];
  for (const p of upcoming(s, entries)) {
    if (p.dueDate > today) break;
    out.push(p);
  }
  return out;
}

export function describeSchedule(s: ScheduleFacts, entries: LinkedEntry[], today: string): ScheduleDescription {
  const { count, paid } = confirmedTotals(entries);
  const ended =
    (s.end.kind === "count" && count >= s.end.count) ||
    (s.end.kind === "date" && today > s.end.date) ||
    (s.end.kind === "total" && paid >= s.end.totalCents);

  let remaining: Remaining = { kind: "none" };
  let projectedLastDate: string | null = null;
  if (s.end.kind === "count") remaining = { kind: "count", postings: Math.max(0, s.end.count - count) };
  else if (s.end.kind === "date") remaining = { kind: "date", endDate: s.end.date };
  else if (s.end.kind === "total") {
    const left = Math.max(0, s.end.totalCents - paid);
    remaining = { kind: "total", amountCents: left, postings: Math.ceil(left / s.amountCents) };
    if (left > 0 && remaining.postings <= MAX_LOOKAHEAD) {
      let n = 0;
      for (const p of upcoming(s, entries)) {
        projectedLastDate = p.dueDate;
        if (++n >= remaining.postings) break;
      }
      if (n < remaining.postings) projectedLastDate = null;
    }
  }

  const next = ended || s.paused ? null : (upcoming(s, entries).next().value ?? null);
  return { paidSoFarCents: paid, ended, next, remaining, projectedLastDate };
}
