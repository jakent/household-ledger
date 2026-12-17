/** Query hooks, one per resource, and the Person's own preferences. Writes are in `writes.ts` and `account.ts`. */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DisplayPreferences } from "@hl/shared";
import { api, ApiError, type EntrySearch } from "./client";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: api.me.get, retry: false, staleTime: 60_000 });
export const useHousehold = () => useQuery({ queryKey: ["household"], queryFn: api.household.get });
export const useBalance = () => useQuery({ queryKey: ["balance"], queryFn: api.balance.get });
export const useNeedsALook = () => useQuery({ queryKey: ["needs-a-look"], queryFn: api.balance.needsALook });
export const useEntry = (id: string) => useQuery({ queryKey: ["entry", id], queryFn: () => api.entries.get(id) });
export const useEntries = (q: EntrySearch, enabled = true) => useQuery({ queryKey: ["entries", "list", q], queryFn: () => api.entries.list(q), enabled });
export const useSchedules = () => useQuery({ queryKey: ["schedules", "list"], queryFn: api.schedules.list });
export const useSchedule = (id: string) => useQuery({ queryKey: ["schedules", id], queryFn: () => api.schedules.get(id) });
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

/** Saves at once on screen and puts the old value back if the save fails. */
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

export const isUnauthenticated = (e: unknown) => e instanceof ApiError && e.status === 401;
export const useAccountList = <T,>(name: string, fn: () => Promise<T>) => useQuery({ queryKey: ["account", name], queryFn: fn });
