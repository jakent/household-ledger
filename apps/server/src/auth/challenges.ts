import { randomUUID } from "node:crypto";

const TTL_MS = 5 * 60 * 1000;
/** Unauthenticated callers can open challenges, so the store is bounded: past this many, the oldest go. */
const MAX_PENDING = 1000;

/**
 * WebAuthn challenges waiting for a response, keyed by an opaque id the browser
 * holds in a short-lived cookie, each carrying what the ceremony is for. In
 * memory: one process, and a restart only costs a retry.
 */
export class ChallengeStore<T> {
  private pending = new Map<string, { value: T; expiresAt: number }>();
  constructor(private now: () => number) {}

  put(value: T): string {
    const t = this.now();
    for (const [id, p] of this.pending) if (p.expiresAt < t) this.pending.delete(id);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
    const id = randomUUID();
    this.pending.set(id, { value, expiresAt: t + TTL_MS });
    return id;
  }

  /** Returns the value once; a second take or an expired one gives undefined. */
  take(id: string | undefined): T | undefined {
    if (!id) return undefined;
    const p = this.pending.get(id);
    this.pending.delete(id);
    return p && p.expiresAt >= this.now() ? p.value : undefined;
  }
}
