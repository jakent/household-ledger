/**
 * What a Schedule shows, decided from its view and nothing else: its state,
 * progress, who owes whom, the next Due dates and the Due dates an Expense may
 * be linked to. Money and dates come from `@hl/shared`; components only print.
 */
import { dueDatesFrom, firstDueOnOrAfter, formatCents, resolveShares, type ScheduleView } from "@hl/shared";

export type ScheduleState = "active" | "paused" | "ended";

export const scheduleState = (s: Pick<ScheduleView, "ended" | "pausedAt">): ScheduleState => (s.ended ? "ended" : s.pausedAt ? "paused" : "active");

export type Progress =
  | { kind: "none" }
  | { kind: "total"; paidCents: number; leftCents: number; totalCents: number; fraction: number }
  | { kind: "count"; postingsLeft: number }
  | { kind: "date"; endDate: string };

export function scheduleProgress(s: ScheduleView): Progress {
  const r = s.remaining;
  if (r.kind === "total" && s.end.kind === "total") {
    const fraction = Math.min(1, s.paidSoFarCents / s.end.totalCents);
    return { kind: "total", paidCents: s.paidSoFarCents, leftCents: r.amountCents, totalCents: s.end.totalCents, fraction };
  }
  if (r.kind === "count") return { kind: "count", postingsLeft: r.postings };
  if (r.kind === "date") return { kind: "date", endDate: r.endDate };
  return { kind: "none" };
}

/** "Hilltop owes Riverside $15.00" for the next posting's amount (the full amount when none is next). */
export function whoOwes(s: ScheduleView, partyIds: readonly string[], nameOf: (partyId: string) => string): string {
  const result = resolveShares({ amountCents: s.next?.amountCents ?? s.amountCents, payerPartyId: s.payerPartyId, partyIds, rules: s.shares });
  if (!result.ok) return "Shares need fixing";
  const lines = partyIds.filter((id) => id !== s.payerPartyId && (result.owedCents[id] ?? 0) > 0).map((id) => `${nameOf(id)} owes ${nameOf(s.payerPartyId)} ${formatCents(result.owedCents[id]!)}`);
  return lines.join(", ") || `Nobody owes ${nameOf(s.payerPartyId)}`;
}

/** The Schedules with a next posting, soonest first. */
export const comingUp = (all: ScheduleView[], limit: number) =>
  all.filter((s) => s.next).sort((a, b) => a.next!.dueDate.localeCompare(b.next!.dueDate) || a.description.localeCompare(b.description)).slice(0, limit);

export interface DueRow { dueDate: string; skipped: boolean }

/** The next Due dates (from a missed one still to post, else from today), skipped ones marked, as far as the end condition allows. */
export function upcomingDueDates(s: ScheduleView, today: string, count: number): DueRow[] {
  if (s.ended) return [];
  const from = s.next && s.next.dueDate < today ? s.next.dueDate : firstDueOnOrAfter(s, today < s.postFrom ? s.postFrom : today);
  const postings = s.remaining.kind === "count" || s.remaining.kind === "total" ? s.remaining.postings : Infinity;
  const skips = new Set(s.skips);
  const rows: DueRow[] = [];
  let used = 0;
  for (const dueDate of dueDatesFrom(s, from)) {
    if (rows.length >= count || used >= postings || (s.end.kind === "date" && dueDate > s.end.date)) break;
    const skipped = skips.has(dueDate);
    if (!skipped) used += 1;
    rows.push({ dueDate, skipped });
  }
  return rows;
}

const MONTHS_AROUND = 3;

/** The Due dates an Expense may be linked to: real ones within a few months of today, plus the one it already holds. */
export function dueDateOptions(s: Pick<ScheduleView, "firstDueDate" | "dayOfMonth">, today: string, keep?: string | null): string[] {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  const monthStart = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
  const last = monthStart(index + MONTHS_AROUND + 1);
  const out: string[] = [];
  for (const d of dueDatesFrom(s, monthStart(index - MONTHS_AROUND))) {
    if (d >= last) break;
    out.push(d);
  }
  if (keep && !out.includes(keep)) out.push(keep);
  return out.sort();
}
