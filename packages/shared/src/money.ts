/** Money is integer cents (USD only). */

export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`Not an integer number of cents: ${cents}`);
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = (abs % 100).toString().padStart(2, "0");
  return `${cents < 0 ? "-" : ""}$${dollars}.${rest}`;
}

const DOLLARS = /^(-)?\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** "$1,234.56" or "142.37" to cents; null when it is not an exact dollar amount. */
export function parseDollars(text: string): number | null {
  const m = DOLLARS.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[2]!.replace(/,/g, "")) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return m[1] && cents !== 0 ? -cents : cents;
}
