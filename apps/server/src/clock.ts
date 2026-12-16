import type { Db } from "./db/client";
import { postDue, type PostDueResult } from "./db/household";

export interface ClockOptions {
  db: Db;
  /** How often to run after the first run. Default 15 minutes. */
  intervalMs?: number;
  /** UTC ISO timestamp of now: a seam for tests. */
  now?: () => string;
  /** Called with each run's result (posted and failed Due dates). */
  onRun?: (result: PostDueResult) => void;
  /** Called when a run throws; the clock goes on. Defaults to logging. */
  onError?: (error: unknown) => void;
}

/**
 * The Schedule clock: posts every postable Due date now and then every
 * interval. It holds no state, so a restart or a second instance is harmless
 * (`postDue` decides each Expense inside its own transaction). Returns a stop function.
 */
export function startClock({ db, intervalMs = 15 * 60_000, now, onRun, onError = (e) => console.error("Schedule clock run failed:", e) }: ClockOptions): () => void {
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
