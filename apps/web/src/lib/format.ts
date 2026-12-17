import { formatCents } from "@hl/shared";

export const money = formatCents;

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const stamp = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** "Dec 10" from a calendar date (YYYY-MM-DD). */
export const shortDate = (date: string) => day.format(new Date(`${date}T12:00:00Z`));
const dayYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "Jun 10, 2027" from a calendar date. */
export const fullDate = (date: string) => dayYear.format(new Date(`${date}T12:00:00Z`));
/** "December 2026" from a calendar date. */
export const monthOf = (date: string) => month.format(new Date(`${date}T12:00:00Z`));
/** "Dec 10, 1:00 PM" from a timestamp, in the device's own zone. */
export const when = (iso: string) => stamp.format(new Date(iso));
