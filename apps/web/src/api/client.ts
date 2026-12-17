/**
 * The one place that calls `fetch`. Every route of docs/spec/api.md and auth.md
 * the UI uses is a typed function here; request bodies are the zod schemas'
 * input types from `@hl/shared`, responses its view types.
 */
import type { z } from "zod";
import type {
  CategoryPatch, DisplayPreferences, EntryDetail, EntryPatch, EntryView, FlagView, HouseholdWithCategories, LedgerBalance,
  MeView, NeedsALook, NewCategory, NewEntry, NewSchedule, NoteView, SchedulePatch, ScheduleDetail, ScheduleView, SearchResult, CategoryView,
} from "@hl/shared";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
  }
}

type Query = { [k: string]: string | number | boolean | undefined } | object;

async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method };
  const all = body === undefined ? headers : { "content-type": "application/json", ...headers };
  if (Object.keys(all).length) init.headers = all;
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fetch(path, init);
  const text = await res.text();
  const json = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const e = (json ?? {}) as { code?: string; message?: string; details?: Record<string, unknown> };
    throw new ApiError(res.status, e.code ?? "error", e.message ?? `Request failed (${res.status})`, e.details ?? {});
  }
  return json as T;
}

const qs = (q: Query = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q as Record<string, unknown>)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

type Input<S extends z.ZodType> = z.input<S>;
export interface EntrySearch {
  text?: string; kind?: "expense" | "settlement"; status?: "draft" | "confirmed";
  hasOpenFlag?: boolean; hasSourceAgent?: boolean; hasNotes?: boolean; includeDeleted?: boolean;
  categoryId?: string; scheduleId?: string; dateFrom?: string; dateTo?: string; cursor?: string; limit?: number;
}

export interface Device { id: string; label: string; createdAt: string; lastUsedAt: string | null; current: boolean }
export interface Passkey { id: string; name: string; createdAt: string; lastUsedAt: string | null; current: boolean; addedVia: { kind: "recovery" | "operator_recovery" | "invite"; by: { id: string; displayName: string } | null } | null }
export interface AgentToken { id: string; name: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }
export interface PendingInvite { id: string; displayName: string; partyId: string; expiresAt: string }
export interface RecoveryLink { id: string; personId: string; displayName: string; issuedBy: { id: string; displayName: string } | null; expiresAt: string }
export type AuthStatus = { needsSetup: false } | { needsSetup: true; parties?: { id: string; name: string }[] };

export const api = {
  auth: {
    status: (setupToken?: string) => request<AuthStatus>("GET", "/api/auth/status", undefined, setupToken ? { "x-setup-token": setupToken } : {}),
    registerOptions: (body: unknown) => request<unknown>("POST", "/api/auth/register/options", body),
    registerVerify: (body: { name: string; response: unknown }) => request<{ ok: true }>("POST", "/api/auth/register/verify", body),
    loginOptions: () => request<unknown>("POST", "/api/auth/login/options", {}),
    loginVerify: (response: unknown) => request<{ ok: true }>("POST", "/api/auth/login/verify", { response }),
    logout: () => request<{ ok: true }>("POST", "/api/auth/logout", {}),
  },
  me: {
    get: () => request<MeView>("GET", "/api/me"),
    preferences: () => request<DisplayPreferences>("GET", "/api/me/preferences"),
    setPreferences: (patch: Partial<DisplayPreferences>) => request<DisplayPreferences>("PATCH", "/api/me/preferences", patch),
  },
  household: { get: () => request<HouseholdWithCategories>("GET", "/api/household") },
  categories: {
    list: (includeArchived = false) => request<CategoryView[]>("GET", `/api/categories${qs({ includeArchived: includeArchived || undefined })}`),
    create: (body: Input<typeof NewCategory>) => request<CategoryView>("POST", "/api/categories", body),
    update: (id: string, body: Input<typeof CategoryPatch>) => request<CategoryView>("PATCH", `/api/categories/${id}`, body),
    archive: (id: string) => request<CategoryView>("POST", `/api/categories/${id}/archive`),
    unarchive: (id: string) => request<CategoryView>("POST", `/api/categories/${id}/unarchive`),
  },
  balance: { get: () => request<LedgerBalance>("GET", "/api/balance"), needsALook: () => request<NeedsALook>("GET", "/api/needs-a-look") },
  entries: {
    list: (q: EntrySearch = {}) => request<SearchResult>("GET", `/api/entries${qs(q)}`),
    get: (id: string) => request<EntryDetail>("GET", `/api/entries/${id}`),
    create: (body: Input<typeof NewEntry>) => request<EntryView>("POST", "/api/entries", body),
    update: (id: string, body: Input<typeof EntryPatch>) => request<EntryView>("PATCH", `/api/entries/${id}`, body),
    confirm: (id: string) => request<EntryView>("POST", `/api/entries/${id}/confirm`),
    discard: (id: string) => request<EntryView>("POST", `/api/entries/${id}/discard`),
    remove: (id: string) => request<EntryView>("DELETE", `/api/entries/${id}`),
    restore: (id: string, duplicateReason?: string) => request<EntryView>("POST", `/api/entries/${id}/restore`, duplicateReason === undefined ? undefined : { duplicateReason }),
    linkSchedule: (id: string, scheduleId: string, dueDate?: string) => request<EntryView>("PUT", `/api/entries/${id}/schedule`, { scheduleId, ...(dueDate ? { dueDate } : {}) }),
    unlinkSchedule: (id: string) => request<EntryView>("DELETE", `/api/entries/${id}/schedule`),
  },
  schedules: {
    list: () => request<ScheduleView[]>("GET", "/api/schedules"),
    get: (id: string) => request<ScheduleDetail>("GET", `/api/schedules/${id}`),
    create: (body: Input<typeof NewSchedule>) => request<ScheduleView>("POST", "/api/schedules", body),
    update: (id: string, body: Input<typeof SchedulePatch>) => request<ScheduleView>("PATCH", `/api/schedules/${id}`, body),
    pause: (id: string) => request<ScheduleView>("POST", `/api/schedules/${id}/pause`),
    resume: (id: string) => request<ScheduleView>("POST", `/api/schedules/${id}/resume`),
    skip: (id: string, dueDate: string) => request<ScheduleView>("POST", `/api/schedules/${id}/skip`, { dueDate }),
    unskip: (id: string, dueDate: string) => request<ScheduleView>("POST", `/api/schedules/${id}/unskip`, { dueDate }),
    remove: (id: string) => request<ScheduleView>("DELETE", `/api/schedules/${id}`),
  },
  notes: {
    add: (entryId: string, body: string) => request<NoteView>("POST", `/api/entries/${entryId}/notes`, { body }),
    edit: (id: string, body: string) => request<NoteView>("PATCH", `/api/notes/${id}`, { body }),
    remove: (id: string) => request<NoteView>("DELETE", `/api/notes/${id}`),
  },
  flags: {
    raise: (entryId: string, note: string) => request<FlagView>("POST", `/api/entries/${entryId}/flag`, { note }),
    resolve: (entryId: string, note?: string) => request<FlagView>("POST", `/api/entries/${entryId}/flag/resolve`, note ? { note } : {}),
  },
  account: {
    devices: () => request<Device[]>("GET", "/api/account/devices"),
    signOutDevice: (id: string) => request<{ ok: true }>("DELETE", `/api/account/devices/${id}`),
    passkeys: () => request<Passkey[]>("GET", "/api/account/passkeys"),
    renamePasskey: (id: string, name: string) => request<{ ok: true }>("PATCH", `/api/account/passkeys/${id}`, { name }),
    removePasskey: (id: string) => request<{ ok: true; signedOut: boolean }>("DELETE", `/api/account/passkeys/${id}`),
    agentTokens: () => request<AgentToken[]>("GET", "/api/account/agent-tokens"),
    createAgentToken: (name: string) => request<{ id: string; name: string; token: string }>("POST", "/api/account/agent-tokens", { name }),
    revokeAgentToken: (id: string) => request<{ ok: true }>("DELETE", `/api/account/agent-tokens/${id}`),
    invites: () => request<PendingInvite[]>("GET", "/api/account/invites"),
    createInvite: (body: { partyId: string; displayName: string }) => request<{ id: string; link: string; expiresAt: string }>("POST", "/api/account/invites", body),
    cancelInvite: (id: string) => request<{ ok: true }>("DELETE", `/api/account/invites/${id}`),
    recoveryLinks: () => request<RecoveryLink[]>("GET", "/api/account/recovery-links"),
    createRecoveryLink: (personId: string) => request<{ id: string; link: string; expiresAt: string }>("POST", "/api/account/recovery-links", { personId }),
    cancelRecoveryLink: (id: string) => request<{ ok: true }>("DELETE", `/api/account/recovery-links/${id}`),
  },
};
