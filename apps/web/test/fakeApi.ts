/**
 * A small in-memory stand-in for the server behind a stubbed `fetch`: made-up
 * Household, a handful of routes, and a log of every call so a test can assert
 * what the UI sent. Not a second implementation of the rules: balances and
 * search results are whatever the test sets.
 */
import type { AgentToken, Device, PendingInvite, Passkey, RecoveryLink } from "../src/api/client";
import type { CategoryView, DisplayPreferences, EntryDetail, EntryView, FlagView, HouseholdWithCategories, LedgerBalance, MeView, NoteView, ScheduleDetail } from "@hl/shared";
import { vi } from "vitest";

export const RIVERSIDE = "party-riverside";
export const HILLTOP = "party-hilltop";
export const AVERY = "person-avery";
export const BLAKE = "person-blake";
export const CASEY = "person-casey";
export const GROCERIES = "cat-groceries";
export const CLEANING = "cat-cleaning";

const half = { rule: "fraction", numerator: 1, denominator: 2 } as const;

export function entry(over: Partial<EntryView> & { id: string }): EntryView {
  return {
    kind: "expense", status: "confirmed", payerPartyId: RIVERSIDE, paidByPersonId: AVERY, payeePartyId: null, date: "2026-12-10", amountCents: 10000, description: "Groceries",
    categoryId: GROCERIES, scheduleId: null, dueDate: null, settlementMethod: null, sourceAgent: null, sourceChat: null, ynabTransactionId: null, duplicateReason: null,
    sourceImport: null, createdByPersonId: AVERY, createdChannel: "ui", confirmedByPersonId: AVERY, confirmedAt: "2026-12-10T12:00:00Z", createdAt: "2026-12-10T12:00:00Z",
    updatedAt: "2026-12-10T12:00:00Z", deletedAt: null,
    shares: [{ partyId: HILLTOP, rule: half, owedCents: over.amountCents ? Math.floor(over.amountCents / 2) : 5000 }, { partyId: RIVERSIDE, rule: "remainder", owedCents: over.amountCents ? over.amountCents - Math.floor(over.amountCents / 2) : 5000 }],
    openFlag: null, ...over,
  };
}

/** A monthly Schedule on the 10th paid by Riverside, Hilltop owing half, next due Jan 10. */
export function schedule(over: Partial<ScheduleDetail> & { id: string }): ScheduleDetail {
  return {
    description: "Internet", amountCents: 8000, payerPartyId: RIVERSIDE, categoryId: GROCERIES, dayOfMonth: 10, firstDueDate: "2026-01-10", postFrom: "2026-01-10",
    end: { kind: "none" }, pausedAt: null, skips: [], shares: { [HILLTOP]: half }, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", deletedAt: null,
    paidSoFarCents: 0, ended: false, next: { dueDate: "2027-01-10", amountCents: over.amountCents ?? 8000 }, remaining: { kind: "none" }, projectedLastDate: null, blockedReason: null,
    upcoming: over.next ? [over.next] : [{ dueDate: "2027-01-10", amountCents: over.amountCents ?? 8000 }],
    expenses: [], history: [], ...over,
  };
}

export function flag(over: Partial<FlagView> & { entryId: string }): FlagView {
  return { id: `flag-${over.entryId}`, raisedByPersonId: CASEY, raisedAt: "2026-12-11T09:00:00Z", noteId: `note-flag-${over.entryId}`, resolvedByPersonId: null, resolvedAt: null, resolutionNoteId: null, ...over };
}

export function note(over: Partial<NoteView> & { id: string; entryId: string }): NoteView {
  return { authorPersonId: AVERY, channel: "ui", body: "A note", createdAt: "2026-12-10T13:00:00Z", editedAt: null, deletedAt: null, ...over };
}

export interface Call { method: string; path: string; query: URLSearchParams; body: unknown; headers?: Record<string, string> }

export class FakeLedger {
  me: MeView = { person: { id: AVERY, householdId: "h1", partyId: RIVERSIDE, displayName: "Avery" }, household: { id: "h1", name: "Test Household", timeZone: "America/New_York" } };
  signedIn = true;
  categories: CategoryView[] = [
    { id: GROCERIES, name: "Groceries", archivedAt: null, shares: { [HILLTOP]: half, [RIVERSIDE]: half } },
    { id: CLEANING, name: "Cleaning", archivedAt: null, shares: { [HILLTOP]: { rule: "amount", amountCents: 4000 }, [RIVERSIDE]: half } },
  ];
  entries: EntryView[] = [];
  schedules: ScheduleDetail[] = [];
  details: Record<string, Partial<EntryDetail>> = {};
  balance: LedgerBalance = { pairs: [], draftCount: 0, openFlagCount: 0 };
  preferences: DisplayPreferences = { textSize: 0, bold: false, highContrast: false };
  pageSize = 50;
  devices: Device[] = [{ id: "dev-1", label: "iPhone · Safari on iOS", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: "2026-12-14T00:00:00Z", current: true }, { id: "dev-2", label: "Laptop · Chrome on macOS", createdAt: "2026-12-02T00:00:00Z", lastUsedAt: null, current: false }];
  passkeys: Passkey[] = [{ id: "pk-1", name: "Phone", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null, current: true, addedVia: null }, { id: "pk-2", name: "Spare key", createdAt: "2026-12-05T00:00:00Z", lastUsedAt: null, current: false, addedVia: { kind: "recovery", by: { id: BLAKE, displayName: "Blake" } } }];
  agentTokens: AgentToken[] = [];
  invites: PendingInvite[] = [];
  recoveryLinks: RecoveryLink[] = [];
  loggedOut = false;
  calls: Call[] = [];
  /** Per-route overrides: return a Response (or a promise of one) to take over, or undefined to fall through to the default. */
  overrides: ((c: Call) => Response | Promise<Response> | undefined)[] = [];

  get household(): HouseholdWithCategories {
    return {
      id: "h1", name: "Test Household", timeZone: "America/New_York",
      parties: [
        { id: RIVERSIDE, name: "Riverside", people: [{ id: AVERY, displayName: "Avery" }, { id: BLAKE, displayName: "Blake" }] },
        { id: HILLTOP, name: "Hilltop", people: [{ id: CASEY, displayName: "Casey" }] },
      ],
      categories: this.categories.filter((c) => !c.archivedAt),
    };
  }

  install() {
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => this.handle(String(input), init));
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  called(method: string, path: string) {
    return this.calls.filter((c) => c.method === method && c.path === path);
  }

  json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }
  error(status: number, code: string, message = code, details: Record<string, unknown> = {}) {
    return this.json({ code, message, details }, status);
  }

  /** Entries as the search route filters them: the few filters the screens use. */
  private search(q: URLSearchParams): EntryView[] {
    let rows = this.entries.filter((e) => !e.deletedAt || q.get("includeDeleted") === "true");
    const text = q.get("text")?.toLowerCase();
    if (text) rows = rows.filter((e) => text.split(/\s+/).every((w) => e.description.toLowerCase().includes(w)));
    if (q.get("kind")) rows = rows.filter((e) => e.kind === q.get("kind"));
    if (q.get("status")) rows = rows.filter((e) => e.status === q.get("status"));
    if (q.get("hasOpenFlag") === "true") rows = rows.filter((e) => e.openFlag);
    if (q.get("hasSourceAgent") === "true") rows = rows.filter((e) => e.sourceAgent);
    if (q.get("hasNotes") === "true") rows = rows.filter((e) => (this.details[e.id]?.notes ?? []).length > 0);
    return rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
  }

  private replace(id: string, patch: Partial<EntryView>): EntryView {
    const i = this.entries.findIndex((e) => e.id === id);
    this.entries[i] = { ...this.entries[i]!, ...patch };
    return this.entries[i]!;
  }

  private async handle(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url, "http://localhost");
    const call: Call = { method: init.method ?? "GET", path: u.pathname, query: u.searchParams, body: init.body ? JSON.parse(String(init.body)) : undefined, headers: (init.headers ?? {}) as Record<string, string> };
    this.calls.push(call);
    for (const o of this.overrides) { const r = o(call); if (r) return r; }
    const { method: m, path: p, query: q } = call;
    const route = (re: RegExp) => re.exec(p);

    if (p === "/api/auth/status") return this.json({ needsSetup: false });
    if (p === "/api/auth/logout") { this.signedIn = false; return this.json({ ok: true }); }
    if (!this.signedIn && p.startsWith("/api/") && !p.startsWith("/api/auth/")) return this.error(401, "unauthenticated", "Not signed in.");
    if (p === "/api/me") return this.json(this.me);
    if (p === "/api/household") return this.json(this.household);
    if (p === "/api/categories" && m === "GET") return this.json(q.get("includeArchived") === "true" ? this.categories : this.categories.filter((c) => !c.archivedAt));
    if (p === "/api/categories" && m === "POST") {
      const b = call.body as { name: string; shares: CategoryView["shares"] };
      const c = { id: `cat-${this.categories.length + 1}`, name: b.name, archivedAt: null, shares: b.shares };
      this.categories.push(c);
      return this.json(c, 201);
    }
    const cat = /^\/api\/categories\/([^/]+)(?:\/(archive|unarchive))?$/.exec(p);
    if (cat) {
      const c = this.categories.find((x) => x.id === cat[1]);
      if (!c) return this.error(404, "not_found");
      if (cat[2] === "archive") c.archivedAt = "2026-12-12T00:00:00Z";
      else if (cat[2] === "unarchive") c.archivedAt = null;
      else Object.assign(c, call.body);
      return this.json(c);
    }
    const acct = /^\/api\/account\/(devices|passkeys|agent-tokens|invites|recovery-links)(?:\/([^/]+))?$/.exec(p);
    if (acct) {
      const lists = { devices: this.devices, passkeys: this.passkeys, "agent-tokens": this.agentTokens, invites: this.invites, "recovery-links": this.recoveryLinks } as unknown as Record<string, { id: string }[]>;
      const list = lists[acct[1]!]!;
      if (m === "GET") return this.json(list);
      if (m === "DELETE" || m === "PATCH") {
        const i = list.findIndex((x) => x.id === acct[2]);
        if (i < 0) return this.error(404, "not_found");
        if (m === "PATCH") Object.assign(list[i]!, call.body);
        else if (acct[1] === "agent-tokens") (list[i] as AgentToken).revokedAt = "2026-12-12T00:00:00Z";
        else list.splice(i, 1);
        return this.json({ ok: true });
      }
      if (m === "POST") {
        const b = call.body as Record<string, string>;
        const id = `${acct[1]}-${list.length + 1}`;
        if (acct[1] === "agent-tokens") { this.agentTokens.push({ id, name: b.name!, createdAt: "2026-12-12T00:00:00Z", lastUsedAt: null, revokedAt: null }); return this.json({ id, name: b.name, token: "tok_secret_123" }, 201); }
        if (acct[1] === "invites") { this.invites.push({ id, displayName: b.displayName!, partyId: b.partyId!, expiresAt: "2026-12-19T00:00:00Z" }); return this.json({ id, link: "http://localhost/join#token=abc", expiresAt: "2026-12-19T00:00:00Z" }, 201); }
        if (acct[1] === "recovery-links") { this.recoveryLinks.push({ id, personId: b.personId!, displayName: "Blake", issuedBy: { id: this.me.person.id, displayName: this.me.person.displayName }, expiresAt: "2026-12-19T00:00:00Z" }); return this.json({ id, link: "http://localhost/recover#token=xyz", expiresAt: "2026-12-19T00:00:00Z" }, 201); }
      }
    }
    if (p === "/api/me/preferences") {
      if (m === "PATCH") this.preferences = { ...this.preferences, ...(call.body as object) };
      return this.json(this.preferences);
    }
    if (p === "/api/balance") return this.json(this.balance);
    if (p === "/api/needs-a-look") {
      const live = this.entries.filter((e) => !e.deletedAt);
      return this.json({ drafts: live.filter((e) => e.status === "draft"), flagged: live.filter((e) => e.openFlag) });
    }
    if (p === "/api/entries" && m === "GET") {
      const rows = this.search(q);
      const limit = Math.min(Number(q.get("limit") ?? this.pageSize), this.pageSize);
      const start = q.get("cursor") ? Number(q.get("cursor")) : 0;
      const page = rows.slice(start, start + limit);
      return this.json({ entries: page, nextCursor: start + limit < rows.length ? String(start + limit) : null });
    }
    if (p === "/api/entries" && m === "POST") {
      const b = call.body as Record<string, unknown>;
      const id = `new-${this.entries.length + 1}`;
      const created = entry({ id, kind: b.kind as "expense" | "settlement", date: b.date as string, amountCents: b.amountCents as number, description: (b.description as string) ?? "", payerPartyId: b.payerPartyId as string, payeePartyId: (b.payeePartyId as string) ?? null, categoryId: (b.categoryId as string) ?? null, scheduleId: (b.scheduleId as string) ?? null, dueDate: (b.dueDate as string) ?? null, settlementMethod: (b.method as never) ?? null, shares: [] });
      this.entries.push(created);
      return this.json(created, 201);
    }
    if (p === "/api/schedules" && m === "GET") return this.json(this.schedules.filter((x) => !x.deletedAt));
    if (p === "/api/schedules" && m === "POST") {
      const b = call.body as Partial<ScheduleDetail> & { firstDueDate: string };
      const created = schedule({ id: `sched-${this.schedules.length + 1}`, ...b, end: b.end ?? { kind: "none" }, shares: b.shares ?? { [HILLTOP]: half }, next: { dueDate: b.firstDueDate, amountCents: b.amountCents! } });
      this.schedules.push(created);
      return this.json(created, 201);
    }
    let r: RegExpExecArray | null;
    if ((r = route(/^\/api\/schedules\/([^/]+)(?:\/(pause|resume|skip|unskip))?$/))) {
      const sched = this.schedules.find((x) => x.id === r![1]);
      if (!sched) return this.error(404, "not_found");
      const action = r[2];
      if (m === "GET") return this.json(sched);
      if (m === "DELETE") sched.deletedAt = "2026-12-12T00:00:00Z";
      else if (m === "PATCH") Object.assign(sched, call.body);
      else if (action === "pause") sched.pausedAt = "2026-12-12T00:00:00Z";
      else if (action === "resume") sched.pausedAt = null;
      else if (action === "skip") sched.skips = [...sched.skips, (call.body as { dueDate: string }).dueDate];
      else if (action === "unskip") sched.skips = sched.skips.filter((d) => d !== (call.body as { dueDate: string }).dueDate);
      return this.json(sched);
    }
    if ((r = route(/^\/api\/entries\/([^/]+)\/schedule$/))) {
      if (m === "PUT") return this.json(this.replace(r[1]!, { scheduleId: (call.body as { scheduleId: string }).scheduleId, dueDate: (call.body as { dueDate?: string }).dueDate ?? null }));
      if (m === "DELETE") return this.json(this.replace(r[1]!, { scheduleId: null, dueDate: null }));
    }
    if ((r = route(/^\/api\/entries\/([^/]+)$/))) {
      const id = r[1]!;
      const e = this.entries.find((x) => x.id === id);
      if (!e) return this.error(404, "not_found");
      if (m === "GET") return this.json({ ...e, notes: [], flags: e.openFlag ? [e.openFlag] : [], history: [], ...this.details[id] });
      if (m === "PATCH") return this.json(this.replace(id, call.body as Partial<EntryView>));
      if (m === "DELETE") return this.json(this.replace(id, { deletedAt: "2026-12-12T00:00:00Z" }));
    }
    if ((r = route(/^\/api\/entries\/([^/]+)\/(confirm|discard|restore)$/)) && m === "POST") {
      const id = r[1]!;
      if (r[2] === "confirm") return this.json(this.replace(id, { status: "confirmed" }));
      if (r[2] === "discard") return this.json(this.replace(id, { deletedAt: "2026-12-12T00:00:00Z" }));
      return this.json(this.replace(id, { deletedAt: null }));
    }
    if ((r = route(/^\/api\/entries\/([^/]+)\/notes$/)) && m === "POST") {
      const n = note({ id: `n-${Math.random()}`, entryId: r[1]!, authorPersonId: this.me.person.id, body: (call.body as { body: string }).body });
      const d = (this.details[r[1]!] ??= {});
      d.notes = [...(d.notes ?? []), n];
      return this.json(n, 201);
    }
    if ((r = route(/^\/api\/notes\/([^/]+)$/))) {
      for (const d of Object.values(this.details)) {
        const n = d.notes?.find((x) => x.id === r![1]);
        if (!n) continue;
        if (m === "PATCH") Object.assign(n, { body: (call.body as { body: string }).body, editedAt: "2026-12-12T00:00:00Z" });
        if (m === "DELETE") Object.assign(n, { body: null, deletedAt: "2026-12-12T00:00:00Z" });
        return this.json(n);
      }
      return this.error(404, "not_found");
    }
    if ((r = route(/^\/api\/entries\/([^/]+)\/flag$/)) && m === "POST") {
      const f = flag({ entryId: r[1]!, raisedByPersonId: this.me.person.id, noteId: `note-flag-${r[1]}` });
      const d = (this.details[r[1]!] ??= {});
      d.notes = [...(d.notes ?? []), note({ id: f.noteId, entryId: r[1]!, authorPersonId: this.me.person.id, body: (call.body as { note: string }).note })];
      this.replace(r[1]!, { openFlag: f });
      return this.json(f, 201);
    }
    if ((r = route(/^\/api\/entries\/([^/]+)\/flag\/resolve$/)) && m === "POST") {
      const e = this.entries.find((x) => x.id === r![1])!;
      const f = { ...e.openFlag!, resolvedByPersonId: this.me.person.id, resolvedAt: "2026-12-12T00:00:00Z" };
      this.replace(e.id, { openFlag: null });
      return this.json(f);
    }
    return this.error(404, "not_found", `Unhandled ${m} ${p}`);
  }
}

/** A promise a test opens when it wants a held request to go on. */
export function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}
