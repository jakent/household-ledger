/**
 * Due-date arithmetic for a Schedule. Pure: dates are local `YYYY-MM-DD` strings
 * (which sort as dates), a Schedule's rule is its `firstDueDate` and `dayOfMonth`.
 */

export interface DueRule {
  /** The earliest Due date: nothing is due before it. */
  firstDueDate: string;
  /** 1 to 28, so every month has the day. */
  dayOfMonth: number;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether the text is a real calendar date written YYYY-MM-DD. */
export function isDate(text: string): boolean {
  const m = DATE.exec(text);
  if (!m) return false;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toISOString().slice(0, 10) === text;
}

/** A real Due date of the rule: on its day of the month and not before its first Due date. */
export function isDueDate(rule: DueRule, date: string): boolean {
  return isDate(date) && Number(date.slice(8)) === rule.dayOfMonth && date >= rule.firstDueDate;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The first Due date on or after `date`. */
export function firstDueOnOrAfter(rule: DueRule, date: string): string {
  const from = date < rule.firstDueDate ? rule.firstDueDate : date;
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  if (Number(from.slice(8)) > rule.dayOfMonth) {
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return `${year}-${pad(month)}-${pad(rule.dayOfMonth)}`;
}

/** The day after a date. */
export function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** The first Due date strictly after `date`. */
export function firstDueAfter(rule: DueRule, date: string): string {
  return firstDueOnOrAfter(rule, nextDay(date));
}

/** Every Due date on or after `from`, oldest first, without end. */
export function* dueDatesFrom(rule: DueRule, from: string): Generator<string, never> {
  let next = firstDueOnOrAfter(rule, from);
  for (;;) {
    yield next;
    next = firstDueAfter(rule, next);
  }
}

/** The local calendar date (YYYY-MM-DD) in an IANA time zone at a UTC instant. */
export function localToday(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(instant));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
