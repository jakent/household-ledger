/** Query and mutation hooks, one per resource. Writes invalidate everything the ledger derives from Entries. */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DisplayPreferences } from "@hl/shared";
import { api, ApiError, type EntrySearch } from "./client";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: api.me.get, retry: false, staleTime: 60_000 });
export const useHousehold = () => useQuery({ queryKey: ["household"], queryFn: api.household.get, staleTime: 30_000 });
export const useBalance = () => useQuery({ queryKey: ["balance"], queryFn: api.balance.get });
export const useNeedsALook = () => useQuery({ queryKey: ["needs-a-look"], queryFn: api.balance.needsALook });
export const useEntry = (id: string) => useQuery({ queryKey: ["entry", id], queryFn: () => api.entries.get(id) });
export const useEntries = (q: EntrySearch) => useQuery({ queryKey: ["entries", "list", q], queryFn: () => api.entries.list(q) });
export const useCategories = (includeArchived = false) => useQuery({ queryKey: ["categories", includeArchived], queryFn: () => api.categories.list(includeArchived) });

/** Entries newest first, a page at a time (the cursor is the server's). */
export const useEntryFeed = (q: EntrySearch) =>
  useInfiniteQuery({
    queryKey: ["entries", "feed", q],
    queryFn: ({ pageParam }) => api.entries.list({ ...q, limit: 30, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const usePreferences = () => useQuery({ queryKey: ["preferences"], queryFn: api.me.preferences });
export function useSetPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<DisplayPreferences>) => api.me.setPreferences(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ["preferences"] });
      const before = qc.getQueryData<DisplayPreferences>(["preferences"]);
      if (before) qc.setQueryData(["preferences"], { ...before, ...patch });
      return { before };
    },
    onError: (_e, _p, ctx) => ctx?.before && qc.setQueryData(["preferences"], ctx.before),
    onSettled: () => qc.invalidateQueries({ queryKey: ["preferences"] }),
  });
}

/** A write to the ledger: afterwards every Entry-derived read is stale. */
export function useLedgerWrite<A, R>(fn: (arg: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(["entries", "entry", "balance", "needs-a-look", "categories", "household"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

export const isUnauthenticated = (e: unknown) => e instanceof ApiError && e.status === 401;

/** Settings → Account reads and writes; every write refreshes the account lists. */
export function useAccountWrite<A, R>(fn: (arg: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["account"] }) });
}
export const useAccountList = <T,>(name: string, fn: () => Promise<T>) => useQuery({ queryKey: ["account", name], queryFn: fn });

/** Category writes refresh every list that shows Categories. */
export function useCategoryWrite<A, R>(fn: (arg: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => Promise.all(["categories", "household"].map((k) => qc.invalidateQueries({ queryKey: [k] }))) });
}
