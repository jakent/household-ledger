/**
 * What the Schedule form hands back, and how it becomes a request body: the
 * one place that decides which fields are sent (a new Schedule, or only what
 * an edit changed, the Shares going again when the payer or a Share changed).
 */
import { MAX_END_COUNT, formatCents, parseDollars, type EndCondition, type NewSchedule, type SchedulePatch, type ScheduleView, type ShareRule, type SharesInput } from "@hl/shared";
import type { z } from "zod";

type NewScheduleBody = z.input<typeof NewSchedule>;
export type SchedulePatchBody = z.input<typeof SchedulePatch>;

export interface ScheduleValues {
  description: string;
  amountCents: number;
  payerPartyId: string;
  categoryId: string;
  dayOfMonth: number;
  firstDueDate: string;
  /** The non-paying Parties' Shares as typed or defaulted. */
  shares: SharesInput;
  /** The Person changed the Shares themselves (a new Schedule otherwise takes its Category's). */
  sharesOverridden: boolean;
  end: EndCondition;
}

export interface EndFields { kind: EndCondition["kind"]; count: string; date: string; total: string }

/** The end condition typed in, or null while it is incomplete. */
export function endFromFields(f: EndFields): EndCondition | null {
  if (f.kind === "none") return { kind: "none" };
  if (f.kind === "count") return /^\d+$/.test(f.count.trim()) && Number(f.count) >= 1 && Number(f.count) <= MAX_END_COUNT ? { kind: "count", count: Number(f.count) } : null;
  if (f.kind === "date") return f.date ? { kind: "date", date: f.date } : null;
  const cents = parseDollars(f.total);
  return cents !== null && cents > 0 ? { kind: "total", totalCents: cents } : null;
}

export function endFields(end: EndCondition): EndFields {
  return {
    kind: end.kind,
    count: end.kind === "count" ? String(end.count) : "",
    date: end.kind === "date" ? end.date : "",
    total: end.kind === "total" ? formatCents(end.totalCents).slice(1).replace(/,/g, "") : "",
  };
}

const sameRule = (a: ShareRule | undefined, b: ShareRule | undefined) =>
  !!a && !!b && (a.rule === "fraction" ? b.rule === "fraction" && a.numerator === b.numerator && a.denominator === b.denominator : b.rule === "amount" && a.amountCents === b.amountCents);

export function newScheduleBody(v: ScheduleValues): NewScheduleBody {
  return {
    description: v.description, amountCents: v.amountCents, payerPartyId: v.payerPartyId, categoryId: v.categoryId, dayOfMonth: v.dayOfMonth, firstDueDate: v.firstDueDate,
    ...(v.sharesOverridden ? { shares: v.shares } : {}),
    ...(v.end.kind !== "none" ? { end: v.end } : {}),
  };
}

/** Only the fields of a Schedule the Person changed; the Shares go again when the payer changed or any differ. */
export function schedulePatch(s: ScheduleView, v: ScheduleValues): SchedulePatchBody {
  const payerChanged = v.payerPartyId !== s.payerPartyId;
  const sharesChanged = Object.keys(v.shares).some((id) => !sameRule(v.shares[id], s.shares[id]));
  const patch: SchedulePatchBody = {};
  if (v.description !== s.description) patch.description = v.description;
  if (v.amountCents !== s.amountCents) patch.amountCents = v.amountCents;
  if (payerChanged) patch.payerPartyId = v.payerPartyId;
  if (v.categoryId !== s.categoryId) patch.categoryId = v.categoryId;
  if (v.dayOfMonth !== s.dayOfMonth) patch.dayOfMonth = v.dayOfMonth;
  if (payerChanged || sharesChanged) patch.shares = v.shares;
  if (JSON.stringify(v.end) !== JSON.stringify(s.end)) patch.end = v.end;
  return patch;
}
