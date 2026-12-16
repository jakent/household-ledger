import { LedgerError } from "../src/errors";

/** The LedgerError a call throws; fails the test if it throws anything else or nothing. */
export function refusal(fn: () => unknown): LedgerError {
  try {
    fn();
  } catch (e) {
    if (e instanceof LedgerError) return e;
    throw e;
  }
  throw new Error("expected a LedgerError");
}
