import { BalanceQuery, ConfirmEntries, DueDateBody, EntryPatch, EntrySearchQuery, LinkSchedule, NewEntry, NewSchedule, NoteBody, RaiseFlag, ResolveFlag, RestoreEntry, SchedulePatch } from "@hl/shared";
import { Hono, type Context } from "hono";
import type { Env } from "../app";
import { parseBody, parseQuery } from "./input";

/** Entries, Notes, Flags, Schedules and the Balance: thin adapters over `householdDb`. Mounted behind the session check. */
export function ledgerRoutes() {
  const r = new Hono<Env>();
  const hdb = (c: Context<Env>) => c.get("hdb")!;
  const id = (c: Context<Env>) => c.req.param("id")!;

  r.get("/balance", (c) => c.json(hdb(c).getBalance(parseQuery(c, BalanceQuery))));
  r.get("/needs-a-look", (c) => c.json(hdb(c).needsALook()));

  r.get("/entries", (c) => c.json(hdb(c).search(parseQuery(c, EntrySearchQuery))));
  r.post("/entries", async (c) => {
    const body = await parseBody(c, NewEntry);
    if (body.kind === "expense") {
      const { kind: _expense, ...input } = body;
      return c.json(hdb(c).createExpense(input), 201);
    }
    const { kind: _settlement, ...input } = body;
    return c.json(hdb(c).createSettlement(input), 201);
  });
  r.post("/entries/confirm", async (c) => c.json({ results: hdb(c).confirmEntries((await parseBody(c, ConfirmEntries)).ids) }));
  r.get("/entries/:id", (c) => c.json(hdb(c).getEntry(id(c))));
  r.patch("/entries/:id", async (c) => c.json(hdb(c).editEntry(id(c), await parseBody(c, EntryPatch))));
  r.delete("/entries/:id", (c) => c.json(hdb(c).deleteEntry(id(c))));
  r.post("/entries/:id/confirm", (c) => c.json(hdb(c).confirmEntry(id(c))));
  r.post("/entries/:id/discard", (c) => c.json(hdb(c).discardEntry(id(c))));
  r.post("/entries/:id/restore", async (c) => c.json(hdb(c).restoreEntry(id(c), await parseBody(c, RestoreEntry))));
  r.put("/entries/:id/schedule", async (c) => {
    const { scheduleId, dueDate } = await parseBody(c, LinkSchedule);
    return c.json(hdb(c).linkSchedule(id(c), scheduleId, dueDate));
  });
  r.delete("/entries/:id/schedule", (c) => c.json(hdb(c).unlinkSchedule(id(c))));

  r.post("/entries/:id/notes", async (c) => c.json(hdb(c).addNote(id(c), (await parseBody(c, NoteBody)).body), 201));
  r.patch("/notes/:id", async (c) => c.json(hdb(c).editNote(id(c), (await parseBody(c, NoteBody)).body)));
  r.delete("/notes/:id", (c) => c.json(hdb(c).deleteNote(id(c))));

  r.post("/entries/:id/flag", async (c) => c.json(hdb(c).raiseFlag(id(c), (await parseBody(c, RaiseFlag)).note), 201));
  r.post("/entries/:id/flag/resolve", async (c) => c.json(hdb(c).resolveFlag(id(c), await parseBody(c, ResolveFlag))));

  r.get("/schedules", (c) => c.json(hdb(c).listSchedules()));
  r.post("/schedules", async (c) => c.json(hdb(c).createSchedule(await parseBody(c, NewSchedule)), 201));
  r.get("/schedules/:id", (c) => c.json(hdb(c).getSchedule(id(c))));
  r.patch("/schedules/:id", async (c) => c.json(hdb(c).editSchedule(id(c), await parseBody(c, SchedulePatch))));
  r.delete("/schedules/:id", (c) => c.json(hdb(c).deleteSchedule(id(c))));
  r.post("/schedules/:id/pause", (c) => c.json(hdb(c).pauseSchedule(id(c))));
  r.post("/schedules/:id/resume", (c) => c.json(hdb(c).resumeSchedule(id(c))));
  r.post("/schedules/:id/skip", async (c) => c.json(hdb(c).skipDueDate(id(c), (await parseBody(c, DueDateBody)).dueDate)));
  r.post("/schedules/:id/unskip", async (c) => c.json(hdb(c).unskipDueDate(id(c), (await parseBody(c, DueDateBody)).dueDate)));
  return r;
}
