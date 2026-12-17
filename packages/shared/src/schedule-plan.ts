/**
 * What a Schedule posts and what it shows, decided from plain facts: the
 * Schedule's rule, its linked live Expenses and today's local date. Pure, so
 * the clock and the preview agree and either is easy to change.
 */
import { dueDatesFrom, firstDueAfter, firstDueOnOrAfter, type DueRule } from "./due-dates";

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
  /** Skipped Due dates (set by a Person only). */
  skips: string[];
  /** Months (YYYY-MM) the clock has posted, even if the Expense was since deleted or moved. */
  postedMonths: string[];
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
  /** The first postings to come (at most `UPCOMING_SHOWN`), the same source as `next`; empty while paused, Ended or deleted. */
  upcoming: Posting[];
  remaining: Remaining;
  /** For a total: the Due date of the last posting, if it falls within 100 years. */
  projectedLastDate: string | null;
}

const MAX_LOOKAHEAD = 1200;
export const UPCOMING_SHOWN = 6;

function confirmedTotals(entries: LinkedEntry[]) {
  const confirmed = entries.filter((e) => e.status === "confirmed");
  return { count: confirmed.length, paid: confirmed.reduce((sum, e) => sum + e.amountCents, 0) };
}

/** Confirmed Expenses plus Drafts holding a Due date: what the clock must assume will be there. */
function pendingTotals(entries: LinkedEntry[]) {
  const counted = entries.filter((e) => e.status === "confirmed" || e.dueDate !== null);
  return { count: counted.length, paid: counted.reduce((sum, e) => sum + e.amountCents, 0) };
}

/** Postings still to come, oldest first, as if each were posted in turn; ends where the end condition does. */
function* upcoming(s: ScheduleFacts, entries: LinkedEntry[]): Generator<Posting> {
  // A month is taken once the clock has posted it or a live linked Entry (a Draft too) holds a Due date in it.
  const taken = new Set([...s.postedMonths, ...entries.flatMap((e) => (e.dueDate ? [e.dueDate.slice(0, 7)] : []))]);
  const skipped = new Set(s.skips);
  let { count, paid } = pendingTotals(entries);
  for (const dueDate of dueDatesFrom(s, s.postFrom)) {
    if (s.end.kind === "count" && count >= s.end.count) return;
    if (s.end.kind === "total" && paid >= s.end.totalCents) return;
    if (s.end.kind === "date" && dueDate > s.end.date) return;
    if (taken.has(dueDate.slice(0, 7)) || skipped.has(dueDate)) continue;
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
  const pending = pendingTotals(entries);
  const upcomingList = (limit: number) => {
    const out: Posting[] = [];
    for (const p of upcoming(s, entries)) {
      out.push(p);
      if (out.length >= limit) break;
    }
    return out;
  };
  const shown = upcomingList(UPCOMING_SHOWN);
  const first = shown[0] ?? null;
  const reached =
    (s.end.kind === "count" && count >= s.end.count) ||
    (s.end.kind === "total" && paid >= s.end.totalCents) ||
    // a date end is over once it has passed and nothing missed is left to post
    (s.end.kind === "date" && today > s.end.date && first === null);

  let remaining: Remaining = { kind: "none" };
  let projectedLastDate: string | null = null;
  if (s.end.kind === "count") remaining = { kind: "count", postings: Math.max(0, s.end.count - pending.count) };
  else if (s.end.kind === "date") remaining = { kind: "date", endDate: s.end.date };
  else if (s.end.kind === "total") {
    const left = Math.max(0, s.end.totalCents - paid);
    const toGo = upcomingList(MAX_LOOKAHEAD + 1);
    const within = toGo.length <= MAX_LOOKAHEAD;
    remaining = { kind: "total", amountCents: left, postings: within ? toGo.length : Math.ceil(Math.max(0, s.end.totalCents - pending.paid) / s.amountCents) };
    if (within && toGo.length > 0) projectedLastDate = toGo[toGo.length - 1]!.dueDate;
  }

  return { paidSoFarCents: paid, ended: reached, next: s.paused ? null : first, upcoming: s.paused ? [] : shown, remaining, projectedLastDate };
}

/** What changed in a write that may move `post_from`. */
export type PostFromChange =
  | { kind: "resume" }
  /** A write to an Entry took the Schedule from Ended to not Ended. */
  | { kind: "unended" }
  | {
      kind: "edit";
      /** Amount, Shares, payer, Category or day changed. */
      futureOnly: boolean;
      endChanged: boolean;
      endedBefore: boolean;
      /** The clock has posted a month, or a live linked Entry holds a Due date. */
      hasPosted: boolean;
    };

/**
 * The `post_from` after a change: the earliest Due date the clock may post.
 * It never moves backwards, on any branch, so a change never back-dates
 * postings. A change to future postings starts at the first Due date after
 * today, once the Schedule has posted something (fixing a typo before the
 * first posting keeps the catch-up). It cannot post a month twice: the clock
 * records each month it posts, and `postable` leaves a recorded month alone.
 */
export function nextPostFrom(change: PostFromChange, s: DueRule & { postFrom: string }, today: string): string {
  const later = (a: string, b: string) => (a > b ? a : b);
  switch (change.kind) {
    case "resume":
      return later(s.postFrom, firstDueOnOrAfter(s, today));
    case "unended":
      return later(s.postFrom, firstDueAfter(s, today));
    case "edit": {
      const unending = change.endChanged && change.endedBefore;
      if (unending || (change.futureOnly && change.hasPosted)) return later(s.postFrom, firstDueAfter(s, today));
      return s.postFrom;
    }
  }
}
