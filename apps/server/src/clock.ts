import type { Db } from "./db/client";
import { postDue, type PostDueResult } from "./db/household";

export interface ClockOptions {
  db: Db;
  /** How often to run after the first run. Default 15 minutes. */
  intervalMs?: number;
  /** UTC ISO timestamp of now: a seam for tests. */
  now?: () => string;
  /** Called with each run's result (posted and failed Due dates). Defaults to logging failures. */
  onRun?: (result: PostDueResult) => void;
  /** Called when a run throws; the clock goes on. Defaults to logging. */
  onError?: (error: unknown) => void;
}

/** Failures only, and only what is safe to log: the Schedule's id and the error code (no amounts, names or messages). */
const logFailures = (result: PostDueResult) => {
  for (const f of result.failures) console.error(`Schedule clock: Schedule ${f.scheduleId} could not post (${f.code}).`);
};

/**
 * The Schedule clock: posts every postable Due date now and then every
 * interval. It holds no state, so a restart or a second instance is harmless
 * (`postDue` decides each Expense inside its own transaction). Returns a stop function.
 */
export function startClock({ db, intervalMs = 15 * 60_000, now, onRun = logFailures, onError = (e) => console.error("Schedule clock run failed:", e) }: ClockOptions): () => void {
  const run = () => {
    try {
      const result = postDue(db, { now });
      onRun?.(result);
    } catch (e) {
      onError(e);
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  return () => clearInterval(timer);
}
