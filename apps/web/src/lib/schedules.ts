/**
 * What a Schedule shows, decided from its view and nothing else: its state,
 * progress, who owes whom, the next Due dates and the Due dates an Expense may
 * be linked to. Money and dates come from `@hl/shared`; components only print.
 */
import { dueDatesFrom, formatCents, resolveShares, type ScheduleView } from "@hl/shared";

export type ScheduleState = "active" | "paused" | "ended";

export const scheduleState = (s: Pick<ScheduleView, "ended" | "pausedAt">): ScheduleState => (s.ended ? "ended" : s.pausedAt ? "paused" : "active");

/** Every kind carries what is paid so far (confirmed Expenses linked, imported history included). */
export type Progress =
  | { kind: "none"; paidCents: number }
  | { kind: "total"; paidCents: number; leftCents: number; totalCents: number; fraction: number }
  | { kind: "count"; paidCents: number; postingsLeft: number }
  | { kind: "date"; paidCents: number; endDate: string };

export function scheduleProgress(s: ScheduleView): Progress {
  const r = s.remaining;
  if (r.kind === "total" && s.end.kind === "total") {
    const fraction = Math.min(1, s.paidSoFarCents / s.end.totalCents);
    return { kind: "total", paidCents: s.paidSoFarCents, leftCents: r.amountCents, totalCents: s.end.totalCents, fraction };
  }
  if (r.kind === "count") return { kind: "count", paidCents: s.paidSoFarCents, postingsLeft: r.postings };
  if (r.kind === "date") return { kind: "date", paidCents: s.paidSoFarCents, endDate: r.endDate };
  return { kind: "none", paidCents: s.paidSoFarCents };
}

/** The server lists a Schedule's linked Expenses oldest first; the page shows the newest first. */
export const linkedNewestFirst = <T,>(expenses: readonly T[]): T[] => [...expenses].reverse();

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

export interface DueRow { dueDate: string; skipped: boolean; amountCents: number | null }

/** The server's upcoming postings, plus the Due dates skipped from today on (marked), in date order. Nothing while paused. */
export function dueRows(s: Pick<ScheduleView, "upcoming" | "skips" | "pausedAt">, today: string): DueRow[] {
  if (s.pausedAt) return [];
  const rows: DueRow[] = [
    ...s.upcoming.map((p) => ({ dueDate: p.dueDate, skipped: false, amountCents: p.amountCents })),
    ...s.skips.filter((d) => d >= today).map((dueDate) => ({ dueDate, skipped: true, amountCents: null })),
  ];
  return rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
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
