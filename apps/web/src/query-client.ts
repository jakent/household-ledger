import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api/client";

/** Reads that are the same for a signed-out visitor. */
const PUBLIC_KEYS = ["me", "auth-status"];

/** A 401 anywhere means the session ended: look at `me` again, which sends the Person to sign-in. */
function endSessionOn401(qc: QueryClient, error: unknown, key?: readonly unknown[]) {
  if (error instanceof ApiError && error.status === 401 && !PUBLIC_KEYS.includes(key?.[0] as string)) qc.resetQueries({ queryKey: ["me"] });
}

export function makeQueryClient() {
  const qc: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => endSessionOn401(qc, error, query.queryKey) }),
    mutationCache: new MutationCache({ onError: (error) => endSessionOn401(qc, error) }),
    // Reads stay fresh for a while, so a write has to say which of them it made stale.
    defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: true } },
  });
  return qc;
}

/** Sign-out: forget every read and every write, so the next Person starts with nothing of theirs. */
export function endSession(qc: QueryClient) {
  qc.getMutationCache().clear();
  return qc.resetQueries();
}

/** Forget everything read or written for the Person on this device: nothing of theirs may show to the next. */
export function forgetSession(qc: QueryClient) {
  qc.getMutationCache().clear();
  qc.removeQueries({ predicate: (q) => !PUBLIC_KEYS.includes(q.queryKey[0] as string) });
}
