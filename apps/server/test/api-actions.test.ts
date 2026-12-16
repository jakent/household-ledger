import { describe, expect, it } from "vitest";
import { half, ledgerWorld } from "./api-world";

const code = async (res: Response) => (await res.json()).code;

describe("PATCH /api/entries/:id", () => {
  it("edits fields and re-resolves Shares", async () => {
    const { t, avery, expense } = await ledgerWorld();
    const e = await expense(avery, { amountCents: 1000 });
    const res = await avery.patch(`/api/entries/${e.id}`, { amountCents: 2000, description: "Bigger", date: "2026-12-09" });
    expect(res.status).toBe(200);
    const edited = await res.json();
    expect(edited).toMatchObject({ amountCents: 2000, description: "Bigger", date: "2026-12-09" });
    expect(edited.shares.find((s: { partyId: string }) => s.partyId === t.hilltop).owedCents).toBe(1000);
  });

  it("replaces Shares, and clears an optional field with null", async () => {
    const { t, avery, averyId, expense } = await ledgerWorld();
    const e = await expense(avery, { amountCents: 1000, paidByPersonId: averyId });
    expect(e.paidByPersonId).toBe(averyId);
    const edited = await (await avery.patch(`/api/entries/${e.id}`, { shares: { [t.hilltop]: { rule: "amount", amountCents: 100 } }, paidByPersonId: null, categoryId: null })).json();
    expect(edited).toMatchObject({ paidByPersonId: null, categoryId: null });
    expect(edited.shares.find((s: { partyId: string }) => s.partyId === t.hilltop).owedCents).toBe(100);
  });

  it("answers the service's refusal: a payer change without Shares is 400 payer_change_needs_shares", async () => {
    const { t, avery, expense } = await ledgerWorld();
    const e = await expense();
    const res = await avery.patch(`/api/entries/${e.id}`, { payerPartyId: t.hilltop });
    expect(res.status).toBe(400);
    expect(await code(res)).toBe("payer_change_needs_shares");
    expect((await (await avery.patch(`/api/entries/${e.id}`, { payerPartyId: t.hilltop, reapplyCategoryDefaults: true })).json()).payerPartyId).toBe(t.hilltop);
  });

  it.each([{ amountCents: 1.5 }, { date: "soon" }, { kind: "settlement" }, { id: "x" }, { settlementMethod: "cheque" }])("refuses %j as 400", async (body) => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    const res = await avery.patch(`/api/entries/${e.id}`, body);
    expect(res.status).toBe(400);
    expect(await code(res)).toBe("invalid_input");
  });

  it("is 404 for an unknown Entry", async () => {
    const { avery } = await ledgerWorld();
    expect((await avery.patch("/api/entries/nope", { description: "x" })).status).toBe(404);
  });
});

describe("Draft, confirm and discard", () => {
  it("confirms a Draft, recording who", async () => {
    const { casey, caseyId, draft } = await ledgerWorld();
    const d = draft();
    const res = await casey.post(`/api/entries/${d.id}/confirm`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "confirmed", confirmedByPersonId: caseyId });
  });

  it("confirming twice is 409 not_a_draft", async () => {
    const { avery, draft } = await ledgerWorld();
    const d = draft();
    await avery.post(`/api/entries/${d.id}/confirm`);
    const res = await avery.post(`/api/entries/${d.id}/confirm`);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("not_a_draft");
  });

  it("confirms a list, reporting each result; the failures do not stop the rest", async () => {
    const { avery, draft, expense } = await ledgerWorld();
    const d1 = draft();
    const d2 = draft();
    const done = await expense();
    const res = await avery.post("/api/entries/confirm", { ids: [d1.id, done.id, "nope", d2.id] });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results.map((r: { id: string; entry?: { status: string }; error?: { code: string } }) => [r.id, r.entry?.status ?? r.error?.code])).toEqual([
      [d1.id, "confirmed"], [done.id, "not_a_draft"], ["nope", "not_found"], [d2.id, "confirmed"],
    ]);
    expect((await (await avery.get("/api/balance")).json()).draftCount).toBe(0);
  });

  it.each([{}, { ids: [] }, { ids: [1] }, { ids: ["a"], all: true }])("refuses a confirm list of %j", async (body) => {
    const { avery } = await ledgerWorld();
    expect((await avery.post("/api/entries/confirm", body)).status).toBe(400);
  });

  it("discards a Draft; a confirmed Entry cannot be discarded", async () => {
    const { avery, draft, expense } = await ledgerWorld();
    const d = draft();
    expect((await (await avery.post(`/api/entries/${d.id}/discard`)).json()).deletedAt).toEqual(expect.any(String));
    const e = await expense();
    const res = await avery.post(`/api/entries/${e.id}/discard`);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("not_a_draft");
  });
});

describe("delete and restore", () => {
  it("soft-deletes a confirmed Entry and restores it", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    expect((await (await avery.delete(`/api/entries/${e.id}`)).json()).deletedAt).toEqual(expect.any(String));
    expect((await (await avery.post(`/api/entries/${e.id}/restore`)).json()).deletedAt).toBeNull();
  });

  it("deleting a Draft is 409 not_confirmed; restoring a live Entry is 409 not_deleted", async () => {
    const { avery, draft, expense } = await ledgerWorld();
    const d = draft();
    expect(await code(await avery.delete(`/api/entries/${d.id}`))).toBe("not_confirmed");
    const e = await expense();
    const res = await avery.post(`/api/entries/${e.id}/restore`);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("not_deleted");
  });
});

describe("YNAB duplicates", () => {
  it("refuses a restore whose YNAB id is held as 409 naming the holder, and accepts it with a duplicateReason", async () => {
    const { avery, draft } = await ledgerWorld();
    // The YNAB id comes from an agent's Draft: a Person typing an Entry in has no Source.
    const first = draft({ ynabTransactionId: "ynab-1", amountCents: 8437 });
    await avery.post(`/api/entries/${first.id}/confirm`);
    await avery.delete(`/api/entries/${first.id}`);
    const holder = draft({ ynabTransactionId: "ynab-1", amountCents: 8437 });
    const refused = await avery.post(`/api/entries/${first.id}/restore`);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "duplicate_ynab_transaction", details: { entry: { id: holder.id, amountCents: 8437 } } });
    const ok = await avery.post(`/api/entries/${first.id}/restore`, { duplicateReason: "Two real purchases" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ deletedAt: null, duplicateReason: "Two real purchases", ynabTransactionId: "ynab-1" });
  });

  it("refuses an unknown field on restore", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    expect((await avery.post(`/api/entries/${e.id}/restore`, { force: true })).status).toBe(400);
  });
});

describe("linking to a Schedule", () => {
  it("links by ids and unlinks", async () => {
    const { avery, expense, schedule } = await ledgerWorld();
    const s = schedule();
    const e = await expense();
    const linked = await (await avery.put(`/api/entries/${e.id}/schedule`, { scheduleId: s.id, dueDate: "2027-01-10" })).json();
    expect(linked).toMatchObject({ scheduleId: s.id, dueDate: "2027-01-10" });
    const unlinked = await (await avery.delete(`/api/entries/${e.id}/schedule`)).json();
    expect(unlinked).toMatchObject({ scheduleId: null, dueDate: null });
  });

  it("unlinking an unlinked Entry is 409 not_linked; an unknown Schedule is 404", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    expect(await code(await avery.delete(`/api/entries/${e.id}/schedule`))).toBe("not_linked");
    expect((await avery.put(`/api/entries/${e.id}/schedule`, { scheduleId: "nope" })).status).toBe(404);
  });

  it("refuses a body without a scheduleId", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    expect((await avery.put(`/api/entries/${e.id}/schedule`, { dueDate: "2027-01-10" })).status).toBe(400);
  });
});

describe("Notes", () => {
  it("adds, edits and deletes a Note, and the Entry shows it", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    const added = await avery.post(`/api/entries/${e.id}/notes`, { body: "Split with the neighbours" });
    expect(added.status).toBe(201);
    const note = await added.json();
    expect(note).toMatchObject({ entryId: e.id, body: "Split with the neighbours", channel: "ui" });
    expect((await (await avery.patch(`/api/notes/${note.id}`, { body: "Edited" })).json()).body).toBe("Edited");
    expect((await (await avery.get(`/api/entries/${e.id}`)).json()).notes[0].body).toBe("Edited");
    const deleted = await (await avery.delete(`/api/notes/${note.id}`)).json();
    expect(deleted).toMatchObject({ body: null, deletedAt: expect.any(String) });
  });

  it("only the author may edit or delete: 403 not_note_author", async () => {
    const { avery, casey, expense } = await ledgerWorld();
    const e = await expense();
    const note = await (await avery.post(`/api/entries/${e.id}/notes`, { body: "mine" })).json();
    const res = await casey.patch(`/api/notes/${note.id}`, { body: "hijack" });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe("not_note_author");
    expect((await casey.delete(`/api/notes/${note.id}`)).status).toBe(403);
  });

  it.each([{}, { body: 5 }, { body: "x", entryId: "y" }])("refuses a Note of %j", async (body) => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    expect((await avery.post(`/api/entries/${e.id}/notes`, body)).status).toBe(400);
  });
});

describe("Flags", () => {
  it("raises a Flag with its Note, and someone else resolves it with an optional Note", async () => {
    const { avery, casey, expense } = await ledgerWorld();
    const e = await expense();
    const raised = await avery.post(`/api/entries/${e.id}/flag`, { note: "Was this ours?" });
    expect(raised.status).toBe(201);
    const flag = await raised.json();
    expect(flag).toMatchObject({ entryId: e.id, resolvedAt: null });
    expect((await (await avery.get(`/api/entries/${e.id}`)).json()).openFlag.id).toBe(flag.id);
    const resolved = await casey.post(`/api/entries/${e.id}/flag/resolve`, { note: "Yes, ours" });
    expect(resolved.status).toBe(200);
    expect(await resolved.json()).toMatchObject({ id: flag.id, resolvedAt: expect.any(String), resolutionNoteId: expect.any(String) });
  });

  it("resolves without a Note", async () => {
    const { avery, casey, expense } = await ledgerWorld();
    const e = await expense();
    await avery.post(`/api/entries/${e.id}/flag`, { note: "?" });
    expect((await (await casey.post(`/api/entries/${e.id}/flag/resolve`)).json()).resolutionNoteId).toBeNull();
  });

  it("refuses the flagger resolving (403), a second Flag (409) and a Flag on a Draft (409)", async () => {
    const { avery, expense, draft } = await ledgerWorld();
    const e = await expense();
    await avery.post(`/api/entries/${e.id}/flag`, { note: "?" });
    const own = await avery.post(`/api/entries/${e.id}/flag/resolve`);
    expect(own.status).toBe(403);
    expect(await code(own)).toBe("cannot_resolve_own_flag");
    expect(await code(await avery.post(`/api/entries/${e.id}/flag`, { note: "again" }))).toBe("flag_already_open");
    expect(await code(await avery.post(`/api/entries/${draft().id}/flag`, { note: "x" }))).toBe("flag_on_draft");
  });

  it("needs a Note to raise one", async () => {
    const { avery, expense } = await ledgerWorld();
    const e = await expense();
    expect((await avery.post(`/api/entries/${e.id}/flag`, {})).status).toBe(400);
  });
});

describe("Balance and Needs a look", () => {
  it("reports the Balance with Draft and open-Flag counts", async () => {
    const { t, avery, expense, draft } = await ledgerWorld();
    const e = await expense(avery, { amountCents: 1000 });
    draft();
    await avery.post(`/api/entries/${e.id}/flag`, { note: "?" });
    const b = await (await avery.get("/api/balance")).json();
    expect(b).toMatchObject({ draftCount: 1, openFlagCount: 1 });
    expect(b.pairs).toEqual([expect.objectContaining({ cents: 500 })]);
    void t;
  });

  it("previews the Balance as if listed Drafts were confirmed, writing nothing", async () => {
    const { avery, draft } = await ledgerWorld();
    const d = draft({ amountCents: 4000 });
    const before = await (await avery.get("/api/balance")).json();
    const preview = await (await avery.get(`/api/balance?assumeConfirmed=${d.id}`)).json();
    expect(before.pairs).toEqual([]);
    expect(preview.pairs).toHaveLength(1);
    expect(preview.draftCount).toBe(1);
    expect((await (await avery.get(`/api/entries/${d.id}`)).json()).status).toBe("draft");
    expect((await avery.get("/api/balance?assumeConfirmed=nope")).status).toBe(404);
  });

  it("lists Drafts and Entries with an open Flag as Needs a look", async () => {
    const { avery, casey, expense, draft } = await ledgerWorld();
    const flagged = await expense();
    const quiet = await expense();
    const d = draft();
    await avery.post(`/api/entries/${flagged.id}/flag`, { note: "?" });
    const n = await (await casey.get("/api/needs-a-look")).json();
    expect(n.drafts.map((e: { id: string }) => e.id)).toEqual([d.id]);
    expect(n.flagged.map((e: { id: string }) => e.id)).toEqual([flagged.id]);
    expect(JSON.stringify(n)).not.toContain(quiet.id);
    void half;
  });
});

describe("a Person's Entries have no Source", () => {
  const SOURCE = [{ sourceChat: "chat" }, { ynabTransactionId: "y1" }, { duplicateReason: "why" }];
  it.each(SOURCE)("refuses %j on a new Expense, a new Settlement and an edit as 400", async (extra) => {
    const { t, avery, expense } = await ledgerWorld();
    const e = await expense();
    const expenseRes = await avery.post("/api/entries", { kind: "expense", date: "2026-12-01", amountCents: 100, payerPartyId: t.riverside, categoryId: e.categoryId, ...extra });
    const settlementRes = await avery.post("/api/entries", { kind: "settlement", date: "2026-12-01", amountCents: 100, payerPartyId: t.hilltop, payeePartyId: t.riverside, ...extra });
    const patchRes = await avery.patch(`/api/entries/${e.id}`, extra);
    for (const res of [expenseRes, settlementRes, patchRes]) {
      expect(res.status).toBe(400);
      expect(await code(res)).toBe("invalid_input");
    }
    expect((await (await avery.get("/api/entries")).json()).entries).toHaveLength(1);
  });
});
