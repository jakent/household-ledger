/** Limits every adapter shares: the zod schemas state them, the services enforce them. */

/** The largest amount of one Entry or Share, in cents ($1 billion). */
export const MAX_AMOUNT_CENTS = 100_000_000_000;
/** The largest numerator or denominator of a fractional Share. */
export const MAX_FRACTION_TERM = 1_000_000;
/** Most Entries a search returns, and most ids a request may name. */
export const MAX_PAGE = 200;
/** The longest description of an Entry or a Schedule, in characters. */
export const MAX_DESCRIPTION = 200;
/** The longest Note body, Flag note or resolution note, in characters. */
export const MAX_NOTE = 2000;
/** The most Expenses a count end condition may name (a century of months). */
export const MAX_END_COUNT = 1200;
